import type {
  Page,
  AdminTab,
  AppState,
  AuthUser,
  BlockedCalendarDate,
  BookedAppointment,
  ConsultationInvoice,
  PatientMedicalFile,
} from "@core/types";
import {
  STORAGE_KEYS,
  USE_MOCK_DATA,
} from "../../core/config";
import {
  MOCK_INVENTORY,
  MOCK_VISIT_SUMMARIES as DEMO_VISIT_SUMMARIES,
  MOCK_INITIAL_ORDERS as DEMO_ORDERS,
  MOCK_INITIAL_APPOINTMENTS as DEFAULT_APPOINTMENTS,
  MOCK_INITIAL_INVOICES as DEFAULT_CONSULTATION_INVOICES,
  MOCK_BLOCKED_DATES as DEFAULT_BLOCKED_DATES,
} from "../../mocks";
import { getUserTimezone } from "../../core/timezone";
import { parseRouteFromLocation } from "../router/routeParser";

export const getInitialAuthUser = (): AuthUser => {
  if (!USE_MOCK_DATA) return null;
  if (typeof sessionStorage !== "undefined" && sessionStorage.getItem(STORAGE_KEYS.EXPLICIT_LOGOUT) === "true") {
    return null;
  }

  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(STORAGE_KEYS.AUTH_PROFILE);
      if (raw) return JSON.parse(raw);
    }
  } catch {
    // ignore
  }

  // Security Hardening: Never derive roles from port numbers (e.g. 5174) or ?role= URL queries.
  // Auth state must strictly come from validated user session or server JWT.
  return null;
};

export const getInitialPage = (user: AuthUser): Page => {
  if (typeof window !== "undefined") {
    const parsed = parseRouteFromLocation();
    if (parsed && parsed.page !== "home") {
      return parsed.page;
    }
    if (window.location.pathname === "/" || window.location.pathname === "/home") {
      if (user?.role === "super_admin") {
        return "super-admin-dashboard";
      }
      if (user?.role === "admin" || user?.role === "staff") {
        return "admin-dashboard";
      }
      return "home";
    }

    const params = new URLSearchParams(window.location.search);
    const pageParam = params.get("page") as Page | null;
    if (pageParam) return pageParam;

    if (user?.role === "super_admin") {
      return "super-admin-dashboard";
    }
    if (user?.role === "admin" || user?.role === "staff") {
      return "admin-dashboard";
    }
  }
  return "home";
};

export const getInitialAdminTab = (): AdminTab => {
  if (typeof window !== "undefined") {
    const parsed = parseRouteFromLocation();
    if (parsed.adminTab) return parsed.adminTab;
  }
  return "dashboard";
};

export function getInitialBlockedDates(): BlockedCalendarDate[] {
  if (!USE_MOCK_DATA) return [];
  if (typeof window === "undefined") return DEFAULT_BLOCKED_DATES;
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.BLOCKED_DATES);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const uniqueMap = new Map<string, BlockedCalendarDate>();
        for (const item of parsed) {
          if (item && item.date) {
            const key = item.id || (item.allDay === false ? `${item.date}_${item.startTime || ""}_${item.endTime || ""}` : item.date);
            uniqueMap.set(key, item);
          }
        }
        return Array.from(uniqueMap.values()).sort((a, b) => a.date.localeCompare(b.date));
      }
    }
  } catch {}
  return DEFAULT_BLOCKED_DATES;
}

function getInitialStoredArray<T>(storageKey: string, defaultData: T[]): T[] {
  if (!USE_MOCK_DATA) return [];
  if (typeof window === "undefined") return defaultData;
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) return JSON.parse(raw);
  } catch {}
  return defaultData;
}

export function getInitialAppointments(): BookedAppointment[] {
  return getInitialStoredArray(STORAGE_KEYS.APPOINTMENTS, DEFAULT_APPOINTMENTS);
}

export function getInitialUserTimezone(): string {
  if (typeof window !== "undefined") {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.USER_TIMEZONE);
      if (saved) return saved;
    } catch {}
  }
  return getUserTimezone().timeZone;
}

export function getInitialConsultationInvoices(): ConsultationInvoice[] {
  return getInitialStoredArray(STORAGE_KEYS.CONSULTATION_INVOICES, DEFAULT_CONSULTATION_INVOICES);
}

export function getInitialVisitSummaries(): Record<string, PatientMedicalFile> {
  if (!USE_MOCK_DATA) return {};
  if (typeof window === "undefined") return DEMO_VISIT_SUMMARIES;
  try {
    const raw = localStorage.getItem("ehr_visit_summaries") || localStorage.getItem("agastya_visit_summaries");
    if (raw) {
      const parsed = JSON.parse(raw);
      return { ...DEMO_VISIT_SUMMARIES, ...parsed };
    }
  } catch {}
  return DEMO_VISIT_SUMMARIES;
}

const initialAuthUser = getInitialAuthUser();

export const INITIAL_STATE: AppState = {
  authUser:           initialAuthUser,
  activePage:         getInitialPage(initialAuthUser),
  cart:               [],
  isCartOpen:         false,
  isAuthModalOpen:    false,
  orders:             USE_MOCK_DATA ? DEMO_ORDERS : [],
  trackingModalOrder: null,
  ordersModalOpen:    false,
  visitSummaries:     getInitialVisitSummaries(),
  inventory:          USE_MOCK_DATA ? MOCK_INVENTORY : [],
  adminTab:           getInitialAdminTab(),
  blockedDates:       getInitialBlockedDates(),
  appointments:       getInitialAppointments(),
  userTimezone:       getInitialUserTimezone(),
  consultationInvoices: getInitialConsultationInvoices(),
};

