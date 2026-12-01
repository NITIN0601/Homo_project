import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { Dispatch } from "react";
import type { AppAction, AppState } from "@core/types";
import { STORAGE_KEYS, USE_MOCK_DATA } from "../../core/config";
import { api } from "@app/api/apiServiceFacade";
import { ApiError, apiFetch } from "../../core/api/client/httpClient";
import { getSelectedTenantId } from "../../core/tenancy/identity/tenantResolver";
import { tokenStorage } from "../../core/security/tokenStorage";
import {
  parseRouteFromLocation,
  syncUrlWithState,
} from "../router/routeParser";
import {
  subscribeToSessionEvents,
  type SessionSyncMessage,
} from "../../core/security/sessionSync";
import {
  getHospitalTimeInfo,
  getMappedSessionHours,
  getUserTimezone,
  type HospitalTimeInfo,
  type MappedSessionHours,
  type UserTimezoneInfo,
} from "../../core/timezone";

export function useAppDataSync(
  state: AppState,
  dispatch: Dispatch<AppAction>,
  enabled = true,
): void {
  const getCurrentState = useEffectEvent(() => state);

  useEffect(() => {
    if (!enabled) return;

    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEYS.BLOCKED_DATES && event.newValue) {
        try {
          dispatch({ type: "SET_BLOCKED_DATES", payload: JSON.parse(event.newValue) });
        } catch {}
      }
      if (event.key === STORAGE_KEYS.APPOINTMENTS && event.newValue) {
        try {
          const parsed = JSON.parse(event.newValue);
          if (Array.isArray(parsed)) {
            dispatch({ type: "SET_APPOINTMENTS", payload: parsed });
          }
        } catch {}
      }
      if (event.key === STORAGE_KEYS.CONSULTATION_INVOICES && event.newValue) {
        try {
          const parsed = JSON.parse(event.newValue);
          if (Array.isArray(parsed)) {
            dispatch({ type: "SET_CONSULTATION_INVOICES", payload: parsed });
          }
        } catch {}
      }
      if ((event.key === "ehr_visit_summaries" || event.key === "agastya_visit_summaries") && event.newValue) {
        try {
          dispatch({ type: "SET_VISIT_SUMMARIES", payload: JSON.parse(event.newValue) });
        } catch {}
      }
    };

    if (USE_MOCK_DATA) {
      window.addEventListener("storage", onStorage);
      return () => window.removeEventListener("storage", onStorage);
    }

    let active = true;
    let pollTimer: number | null = null;
    let generation = 0;
    let controller: AbortController | null = null;

    const syncFromServer = async () => {
      if (document.hidden) return;
      if (getCurrentState().authUser?.role === "staff") return;
      controller?.abort();
      controller = new AbortController();
      const signal = controller.signal;
      const requestGeneration = ++generation;
      const tenantId = getSelectedTenantId();
      const token = tokenStorage.getToken();
      const isCurrent = () => active && generation === requestGeneration &&
        tenantId === getSelectedTenantId() && token === tokenStorage.getToken();

      try {
        const currentUser = getCurrentState().authUser;
        const hospitalId = currentUser?.role === "admin"
          ? currentUser.hospital_id
          : tenantId;
        const dates = await api.calendar.getBlockedDates(hospitalId, signal);
        if (isCurrent() && Array.isArray(dates)) {
          const current = JSON.stringify(getCurrentState().blockedDates);
          if (current !== JSON.stringify(dates)) {
            dispatch({ type: "SET_BLOCKED_DATES", payload: dates });
          }
        }
      } catch (error) {
        if (isCurrent()) console.error("Calendar synchronization failed.", error);
      }

      if (!isCurrent()) return;
      try {
        const appointments = await api.appointments.getAll(signal);
        if (isCurrent() && Array.isArray(appointments)) {
          if (JSON.stringify(getCurrentState().appointments) !== JSON.stringify(appointments)) {
            dispatch({ type: "SET_APPOINTMENTS", payload: appointments });
          }
        }
      } catch (error) {
        if (isCurrent()) console.error("Appointment synchronization failed.", error);
      }

      if (!isCurrent()) return;
      try {
        const invoices = await apiFetch<AppState["consultationInvoices"]>("/consultation-invoices", { signal });
        if (isCurrent() && Array.isArray(invoices) && JSON.stringify(getCurrentState().consultationInvoices) !== JSON.stringify(invoices)) {
          dispatch({ type: "SET_CONSULTATION_INVOICES", payload: invoices });
        }
      } catch (error) {
        if (isCurrent()) console.error("Invoice synchronization failed.", error);
      }

      if (!isCurrent()) return;
      try {
        const summaries = await apiFetch<AppState["visitSummaries"]>("/visit-summaries", { signal });
        if (
          isCurrent() &&
          summaries &&
          typeof summaries === "object" &&
          JSON.stringify(getCurrentState().visitSummaries) !== JSON.stringify(summaries)
        ) {
          dispatch({ type: "SET_VISIT_SUMMARIES", payload: summaries });
        }
      } catch (error) {
        if (isCurrent()) console.error("Visit summary synchronization failed.", error);
      }
    };

    void syncFromServer();

    const scheduleNextPoll = () => {
      if (!active) return;
      const delay = 15000 + Math.floor(Math.random() * 5000);
      pollTimer = window.setTimeout(async () => {
        await syncFromServer();
        scheduleNextPoll();
      }, delay);
    };
    scheduleNextPoll();

    const onFocus = () => void syncFromServer();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void syncFromServer();
      }
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("hospital_tenant_switched", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      active = false;
      controller?.abort();
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("hospital_tenant_switched", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (pollTimer !== null) window.clearTimeout(pollTimer);
    };
  }, [dispatch, enabled, state.authUser]);
}

export function useAppSessionSync(dispatch: Dispatch<AppAction>, onRevocationFailure: () => void): boolean {
  const [restoringSession, setRestoringSession] = useState(
    () => !USE_MOCK_DATA && Boolean(tokenStorage.getToken()),
  );
  useEffect(() => {
    let active = true;
    const requests = new Set<AbortController>();
    const restoreSession = async (initial = false) => {
      const token = tokenStorage.getToken();
      let controller: AbortController | undefined;
      let timeout: number | undefined;
      try {
        if (!token) return;
        if (sessionStorage.getItem(STORAGE_KEYS.EXPLICIT_LOGOUT) === "true") return;
        controller = new AbortController();
        requests.add(controller);
        timeout = window.setTimeout(() => controller?.abort(), 10000);
        const profile = await api.auth.getSession(controller.signal);
        if (active && tokenStorage.getToken() === token) {
          dispatch({ type: "RESTORE_SESSION", payload: profile });
        }
      } catch (error) {
        if (!active || tokenStorage.getToken() !== token) return;
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          tokenStorage.clearToken();
          dispatch({ type: "LOGOUT" });
        } else {
          console.error("Could not verify the current session.", error);
        }
      } finally {
        if (timeout !== undefined) window.clearTimeout(timeout);
        if (controller) requests.delete(controller);
        if (active && initial) setRestoringSession(false);
      }
    };

    if (!USE_MOCK_DATA) {
      try {
        localStorage.removeItem(STORAGE_KEYS.AUTH_PROFILE);
      } catch (error) {
        console.error("Could not remove the legacy stored profile.", error);
      }
      void restoreSession(true);
    }

    const resetClinicalState = () => dispatch({ type: "RESET_CLINICAL_STATE" });
    window.addEventListener("hospital_tenant_switched", resetClinicalState);

    const unsubscribe = subscribeToSessionEvents((message: SessionSyncMessage) => {
      if (message.type === "AUTH_LOGOUT") {
        void api.auth.logout().catch(onRevocationFailure);
        dispatch({ type: "LOGOUT" });
      } else if (message.type === "AUTH_LOGIN") {
        if (!USE_MOCK_DATA) {
          void restoreSession();
          return;
        }
        try {
          const storedProfile = localStorage.getItem(STORAGE_KEYS.AUTH_PROFILE);
          if (storedProfile) {
            dispatch({ type: "LOGIN", payload: JSON.parse(storedProfile) });
          }
        } catch {}
      } else if (message.type === "TENANT_SWITCH") {
        resetClinicalState();
      }
    });

    return () => {
      active = false;
      requests.forEach((request) => request.abort());
      window.removeEventListener("hospital_tenant_switched", resetClinicalState);
      unsubscribe();
    };
  }, [dispatch, onRevocationFailure]);
  return restoringSession;
}

export function useAppRouteSync(state: AppState, dispatch: Dispatch<AppAction>): void {
  const initialRoute = useRef({ activePage: state.activePage, adminTab: state.adminTab });

  useEffect(() => {
    syncUrlWithState(state.activePage, state.adminTab, false);
  }, [state.activePage, state.adminTab]);

  useEffect(() => {
    syncUrlWithState(initialRoute.current.activePage, initialRoute.current.adminTab, true);

    const onPopState = () => {
      const route = parseRouteFromLocation();
      if (route?.page === "admin-dashboard" && route.adminTab) {
        dispatch({ type: "SET_ADMIN_TAB", payload: route.adminTab });
      } else if (route) {
        dispatch({ type: "SET_PAGE", payload: route.page });
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [dispatch]);
}

export interface AppTimezoneState {
  userTzInfo: UserTimezoneInfo;
  hospitalTimeInfo: HospitalTimeInfo;
  sessionHours: MappedSessionHours;
  setUserTimezone: (timezone: string) => void;
}

export function useAppTimezone(
  userTimezone: string,
  dispatch: Dispatch<AppAction>,
): AppTimezoneState {
  const [clockTick, setClockTick] = useState(0);

  useEffect(() => {
    if (USE_MOCK_DATA) return;
    let active = true;
    void api.geo.detect().then((geo) => {
      if (active && geo?.timezone && geo.timezone !== userTimezone) {
        dispatch({ type: "SET_USER_TIMEZONE", payload: geo.timezone });
      }
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [dispatch, userTimezone]);

  useEffect(() => {
    const timer = window.setInterval(() => setClockTick((tick) => tick + 1), 60000);
    return () => window.clearInterval(timer);
  }, []);

  const hospitalTimeInfo = useMemo(() => {
    void clockTick;
    return getHospitalTimeInfo();
  }, [clockTick]);
  const userTzInfo = useMemo(() => {
    void clockTick;
    return getUserTimezone(userTimezone);
  }, [userTimezone, clockTick]);
  const sessionHours = useMemo(
    () => getMappedSessionHours(undefined, userTimezone),
    [userTimezone],
  );
  const setUserTimezone = useCallback((timezone: string) => {
    dispatch({ type: "SET_USER_TIMEZONE", payload: timezone });
  }, [dispatch]);

  return { userTzInfo, hospitalTimeInfo, sessionHours, setUserTimezone };
}
