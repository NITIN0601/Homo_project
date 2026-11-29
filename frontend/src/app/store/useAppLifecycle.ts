import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { Dispatch } from "react";
import type { AppAction, AppState, BookedAppointment } from "@core/types";
import { STORAGE_KEYS, USE_MOCK_DATA } from "../../core/config";
import { api } from "@app/api/apiServiceFacade";
import { getSelectedTenantId } from "../../core/tenancy/identity/tenantResolver";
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

    window.addEventListener("storage", onStorage);

    if (USE_MOCK_DATA) {
      return () => window.removeEventListener("storage", onStorage);
    }

    let active = true;
    let pollTimer: number | null = null;

    const syncFromServer = async () => {
      if (document.hidden) return;

      try {
        const currentUser = getCurrentState().authUser;
        const hospitalId = currentUser?.role === "admin"
          ? currentUser.hospital_id
          : getSelectedTenantId();
        const dates = await api.calendar.getBlockedDates(hospitalId);
        if (active && Array.isArray(dates)) {
          const current = JSON.stringify(getCurrentState().blockedDates);
          if (current !== JSON.stringify(dates)) {
            dispatch({ type: "SET_BLOCKED_DATES", payload: dates });
          }
        }
      } catch (error) {
        console.error("Calendar synchronization failed.", error);
      }

      try {
        const appointments = await api.appointments.getAll();
        if (active && Array.isArray(appointments)) {
          const signature = (items: BookedAppointment[]) => items
            .map((appointment) => `${appointment.id}_${appointment.status}_${appointment.doctorId}_${appointment.date}_${appointment.time}`)
            .sort()
            .join("|");
          if (signature(getCurrentState().appointments) !== signature(appointments)) {
            dispatch({ type: "SET_APPOINTMENTS", payload: appointments });
          }
        }
      } catch (error) {
        console.error("Appointment synchronization failed.", error);
      }

      try {
        const response = await fetch("/api/consultation-invoices");
        if (response.ok && active) {
          const invoices = await response.json();
          if (Array.isArray(invoices) && JSON.stringify(getCurrentState().consultationInvoices) !== JSON.stringify(invoices)) {
            dispatch({ type: "SET_CONSULTATION_INVOICES", payload: invoices });
          }
        }
      } catch {}

      try {
        const response = await fetch("/api/visit-summaries");
        if (response.ok && active) {
          const summaries = await response.json();
          if (
            summaries &&
            typeof summaries === "object" &&
            JSON.stringify(getCurrentState().visitSummaries) !== JSON.stringify(summaries)
          ) {
            dispatch({ type: "SET_VISIT_SUMMARIES", payload: summaries });
          }
        }
      } catch {}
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
    document.addEventListener("visibilitychange", onVisibilityChange);

    let eventSource: EventSource | null = null;
    if ("EventSource" in window) {
      try {
        eventSource = new EventSource("/api/events/stream");
        eventSource.onmessage = (event) => {
          try {
            const payload = JSON.parse(event.data);
            if (payload?.type === "APPOINTMENT_UPDATED") {
              void syncFromServer();
            }
          } catch {}
        };
      } catch (error) {
        console.error("Could not start appointment event synchronization.", error);
      }
    }

    return () => {
      active = false;
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (pollTimer !== null) window.clearTimeout(pollTimer);
      eventSource?.close();
    };
  }, [dispatch, enabled]);
}

export function useAppSessionSync(dispatch: Dispatch<AppAction>): void {
  useEffect(() => {
    const resetClinicalState = () => dispatch({ type: "RESET_CLINICAL_STATE" });
    window.addEventListener("hospital_tenant_switched", resetClinicalState);

    const unsubscribe = subscribeToSessionEvents((message: SessionSyncMessage) => {
      if (message.type === "AUTH_LOGOUT") {
        void api.auth.logout().catch(() => {
          console.error("Could not revoke the server session; local session was cleared.");
        });
        dispatch({ type: "LOGOUT" });
      } else if (message.type === "AUTH_LOGIN") {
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
      window.removeEventListener("hospital_tenant_switched", resetClinicalState);
      unsubscribe();
    };
  }, [dispatch]);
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
