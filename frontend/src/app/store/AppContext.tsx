import React, {
  createContext,
  useContext,
  useEffect,
  useReducer,
  useState,
  useCallback,
  useMemo,
  type ReactNode,
} from "react";
import type {
  AppState,
  AppAction,
  Medicine,
  Page,
  UserProfile,
  AuthUser,
  PlacedOrder,
  SavedCard,
  PatientMedicalFile,
  VisitSummaryRecord,
  InventoryItem,
  AdminTab,
  BlockedCalendarDate,
  BookedAppointment,
  ConsultationInvoice,
  ConsultationInvoiceStatus,
} from "@core/types";
import { USE_MOCK_DATA } from "../../core/config";
import { useTenant } from "../../core/tenancy/branding/ThemeProvider";
import {
  MEDICINE_CATALOGUE,
  MOCK_ACCOUNTS,
  MOCK_INVENTORY,
  MOCK_INITIAL_APPOINTMENTS as DEFAULT_APPOINTMENTS,
  MOCK_INITIAL_INVOICES as DEFAULT_CONSULTATION_INVOICES,
} from "../../mocks";
import { api } from "@app/api/apiServiceFacade";

export {
  MEDICINE_CATALOGUE,
  MOCK_ACCOUNTS,
  MOCK_INVENTORY,
  DEFAULT_APPOINTMENTS,
  DEFAULT_CONSULTATION_INVOICES,
};
import {
  normalizeTimeToSlot,
  normalizeDateAlias,
  type UserTimezoneInfo,
  type HospitalTimeInfo,
  type MappedSessionHours,
} from "../../core/timezone";
import { getSelectedTenantId } from "../../core/tenancy/identity/tenantResolver";
import type { BlockDateTimeConfig } from "../../domains/scheduling/modals/BlockDateModal";
import {
  useAppDataSync,
  useAppRouteSync,
  useAppSessionSync,
  useAppTimezone,
} from "./useAppLifecycle";

// ─── Re-exports from modular router and reducer subsystems ───────────────────
export * from "../router/routeParser";
export * from "./appInitialState";
export * from "./appReducer";
export * from "../../domains/iam-auth/model/AuthContext";
export * from "../../domains/dispensary-pharmacy/model/cartStore";
export * from "../../domains/clinical-ehr/model/clinicalStore";
export * from "../router/NavigationContext";
export * from "../../domains/scheduling/model/schedulingStore";

import { INITIAL_STATE } from "./appInitialState";
import { appReducer } from "./appReducer";
import { broadcastSessionEvent } from "../../core/security/sessionSync";

// Domain Slice Contexts
import { AuthContext, type AuthContextValue } from "../../domains/iam-auth/model/AuthContext";
import { CartContext, type CartContextValue } from "../../domains/dispensary-pharmacy/model/cartStore";
import { NavigationContext, type NavigationContextValue } from "../router/NavigationContext";
import { SchedulingContext, type SchedulingContextValue } from "../../domains/scheduling/model/schedulingStore";
import { ClinicalContext, type ClinicalContextValue } from "../../domains/clinical-ehr/model/clinicalStore";

// ─── Consolidated Context Value Shape (Backwards Compatible Facade) ─────────
export interface AppContextValue {
  state: AppState;
  dispatch: React.Dispatch<AppAction>;
  cartTotalItems:     number;
  cartSubtotalINR:    number;
  navigateTo:         (page: Page) => void;
  openCart:           () => void;
  closeCart:          () => void;
  toggleCart:         () => void;
  addToCart:          (medicine: Medicine) => void;
  removeFromCart:     (medicineId: string) => void;
  updateQty:          (medicineId: string, quantity: number) => void;
  clearCart:          () => void;
  login:              (profile: UserProfile) => void;
  logout:             () => void;
  openAuthModal:      () => void;
  closeAuthModal:     () => void;
  placeOrder:         (order: PlacedOrder) => void;
  openTrackingModal:  (order: PlacedOrder) => void;
  closeTrackingModal: () => void;
  toggleOrdersModal:  (open?: boolean) => void;
  addSavedCard:       (card: SavedCard) => void;
  addVisitSummary:    (patientId: string, visit: VisitSummaryRecord) => void;
  updatePatientMedicalFile: (patientId: string, updates: Partial<PatientMedicalFile>) => void;
  updateInventory:    (item: InventoryItem) => void;
  replaceInventory:   (inventory: InventoryItem[]) => void;
  setAdminTab:        (tab: AdminTab) => void;
  blockDate:          (
    date: string,
    reason: string,
    type?: "ooo" | "holiday" | "leave",
    timeConfig?: BlockDateTimeConfig
  ) => Promise<void>;
  blockDateRange:     (
    startDate: string,
    endDate: string,
    reason: string,
    type?: "ooo" | "holiday" | "leave",
    timeConfig?: BlockDateTimeConfig
  ) => Promise<void>;
  unblockDate:        (idOrDate?: string, date?: string) => Promise<void>;
  updateBlockedDate:  (target: { id?: string; date?: string }, updates: Partial<BlockedCalendarDate>) => Promise<void>;
  isDateBlocked:      (date: string) => BlockedCalendarDate | undefined;
  isSlotBlocked:      (date: string, slot24: string) => BlockedCalendarDate | undefined;
  getBlockedEntriesForDate: (date: string) => BlockedCalendarDate[];
  bookAppointment:    (apt: BookedAppointment) => Promise<BookedAppointment>;
  recordAppointment:  (apt: BookedAppointment) => void;
  cancelAppointment:  (id: string) => Promise<void>;
  updateAppointmentStatus: (id: string, status: BookedAppointment["status"]) => Promise<void>;
  getBookedSlotsForDate: (dateYMD: string) => string[];
  isSlotBooked:       (dateYMD: string, slot24: string) => boolean;
  userTimezone:       string;
  setUserTimezone:    (tz: string) => void;
  userTzInfo:         UserTimezoneInfo;
  hospitalTimeInfo:   HospitalTimeInfo;
  sessionHours:       MappedSessionHours;
  postConsultationInvoice: (invoice: ConsultationInvoice) => void;
  submitConsultationPayment: (
    invoiceId: string,
    paymentMethod: ConsultationInvoice["paymentMethod"],
    transactionRef: string,
    submittedAt: string,
    patientUpiId?: string,
    selectedBank?: string
  ) => void;
  confirmConsultationPayment: (invoiceId: string, paidAt: string, transactionRef?: string) => void;
  updateInvoiceTransactionRef: (invoiceId: string, transactionRef: string) => void;
  payConsultationInvoice: (invoiceId: string, paymentMethod: ConsultationInvoice["paymentMethod"], transactionRef: string, paidAt: string) => void;
  updateInvoiceStatus: (invoiceId: string, status: ConsultationInvoiceStatus) => void;
}

// ─── Context ──────────────────────────────────────────────────────────────────
export const AppContext = createContext<AppContextValue | null>(null);

// ─── Provider ─────────────────────────────────────────────────────────────────
export const AppProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { hasSelectedTenant, setTenantId } = useTenant();
  const [state, dispatch] = useReducer(appReducer, INITIAL_STATE);
  const [logoutFailed, setLogoutFailed] = useState(false);
  const onRevocationFailure = useCallback(() => {
    console.error("Could not revoke the server session; local session was cleared.");
    setLogoutFailed(true);
  }, []);

  useEffect(() => {
    const assignedId = state.authUser?.hospital_id;
    if (USE_MOCK_DATA && assignedId && assignedId.toLowerCase() !== getSelectedTenantId()?.toLowerCase()) {
      setTenantId(assignedId);
    }
  }, [state.authUser?.id, state.authUser?.hospital_id, setTenantId]);

  const cartTotalItems  = useMemo(() => state.cart.reduce((s, c) => s + c.quantity, 0), [state.cart]);
  const cartSubtotalINR = useMemo(() => state.cart.reduce((s, c) => s + c.medicine.priceINR * c.quantity, 0), [state.cart]);

  const navigateTo = useCallback((page: Page) => {
    dispatch({ type: "SET_PAGE", payload: page });
    try {
      window.scrollTo({ top: 0, left: 0, behavior: "smooth" });
    } catch {
      window.scrollTo(0, 0);
    }
  }, []);
  const setAdminTab        = useCallback((tab: AdminTab)      => dispatch({ type: "SET_ADMIN_TAB",    payload: tab }), []);
  const openCart           = useCallback(()                   => dispatch({ type: "OPEN_CART"                         }), []);
  const closeCart          = useCallback(()                   => dispatch({ type: "CLOSE_CART"                        }), []);
  const toggleCart         = useCallback(()                   => dispatch({ type: "TOGGLE_CART"                       }), []);
  const addToCart          = useCallback((m: Medicine)        => dispatch({ type: "ADD_TO_CART",       payload: m      }), []);
  const removeFromCart     = useCallback((id: string)         => dispatch({ type: "REMOVE_FROM_CART",  payload: id     }), []);
  const updateQty          = useCallback((id: string, q: number) => dispatch({ type: "UPDATE_QUANTITY", payload: { id, quantity: q } }), []);
  const clearCart          = useCallback(()                   => dispatch({ type: "CLEAR_CART"                        }), []);
  const login = useCallback((p: UserProfile) => {
    if (USE_MOCK_DATA && p.hospital_id && p.hospital_id.toLowerCase() !== getSelectedTenantId()?.toLowerCase()) {
      setTenantId(p.hospital_id);
    }
    dispatch({ type: "LOGIN", payload: p });
    broadcastSessionEvent({ type: "AUTH_LOGIN", role: p.role });
  }, [setTenantId]);
  const logout = useCallback(() => {
    void api.auth.logout().catch(onRevocationFailure);
    dispatch({ type: "LOGOUT" });
    broadcastSessionEvent({ type: "AUTH_LOGOUT" });
  }, [onRevocationFailure]);
  const openAuthModal      = useCallback(()                   => dispatch({ type: "OPEN_AUTH_MODAL"                   }), []);
  const closeAuthModal     = useCallback(()                   => dispatch({ type: "CLOSE_AUTH_MODAL"                  }), []);
  const placeOrder         = useCallback((o: PlacedOrder)     => dispatch({ type: "PLACE_ORDER",       payload: o      }), []);
  const openTrackingModal  = useCallback((o: PlacedOrder)     => dispatch({ type: "OPEN_TRACKING_MODAL", payload: o     }), []);
  const closeTrackingModal = useCallback(()                   => dispatch({ type: "CLOSE_TRACKING_MODAL"              }), []);
  const toggleOrdersModal  = useCallback((open?: boolean)     => dispatch({ type: "TOGGLE_ORDERS_MODAL", payload: open   }), []);
  const addSavedCard       = useCallback((card: SavedCard)    => dispatch({ type: "ADD_SAVED_CARD",     payload: card  }), []);

  const addVisitSummary = useCallback((patientId: string, visit: VisitSummaryRecord) => {
    if (!USE_MOCK_DATA) {
      throw new Error("Recording clinical visits is unavailable until patient and hospital access is configured.");
    }
    dispatch({ type: "ADD_VISIT_SUMMARY", payload: { patientId, visit } });
    fetch("/api/visit-summaries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ patientId, visit }),
    }).catch(() => {});
  }, []);

  const updatePatientMedicalFile = useCallback((patientId: string, updates: Partial<PatientMedicalFile>) => {
    dispatch({ type: "UPDATE_PATIENT_MEDICAL_FILE", payload: { patientId, updates } });
    if (updates.patientName && state.authUser?.id === patientId) {
      dispatch({ type: "UPDATE_USER_PROFILE", payload: { name: updates.patientName } });
    }
  }, [state.authUser?.id]);

  const updateInventory    = useCallback((item: InventoryItem) => dispatch({ type: "UPDATE_INVENTORY", payload: item }), []);
  const replaceInventory   = useCallback((inventory: InventoryItem[]) => dispatch({ type: "SET_INVENTORY", payload: inventory }), []);

  const blockDateRange = useCallback(async (
    startDate: string,
    endDate: string,
    reason: string,
    type: "ooo" | "holiday" | "leave" = "ooo",
    timeConfig?: BlockDateTimeConfig
  ) => {
    const cur = new Date(`${startDate}T00:00:00Z`);
    const endStr = endDate || startDate;
    const end = new Date(`${endStr}T00:00:00Z`);
    if (!Number.isFinite(cur.getTime()) || !Number.isFinite(end.getTime())
      || cur.toISOString().slice(0, 10) !== startDate || end.toISOString().slice(0, 10) !== endStr || end < cur) {
      throw new Error("Choose a valid start date and an end date on or after it.");
    }
    const hospitalId = timeConfig?.hospitalId || getSelectedTenantId();
    if (!hospitalId) throw new Error("Select a hospital or clinic before blocking a calendar.");

    const datesToBlock: string[] = [];
    while (cur <= end) {
      datesToBlock.push(cur.toISOString().slice(0, 10));
      cur.setUTCDate(cur.getUTCDate() + 1);
    }

    const isAllDay = timeConfig?.allDay !== false;
    const newItems: BlockedCalendarDate[] = datesToBlock.map((date) => ({
      id: `blk-${crypto.randomUUID()}`,
      hospitalId,
      doctorId: timeConfig?.doctorId || undefined,
      date,
      reason,
      type,
      createdAt: new Date().toISOString(),
      allDay: isAllDay,
      startTime: !isAllDay ? timeConfig?.startTime : undefined,
      endTime: !isAllDay ? timeConfig?.endTime : undefined,
      slots: !isAllDay ? timeConfig?.slots : undefined,
    }));

    const saved = await api.calendar.saveBlockedDates(newItems);
    dispatch({ type: "SET_BLOCKED_DATES", payload: saved });
  }, []);

  const blockDate = useCallback((
    date: string, reason: string, type: "ooo" | "holiday" | "leave" = "ooo", timeConfig?: BlockDateTimeConfig
  ) => blockDateRange(date, date, reason, type, timeConfig), [blockDateRange]);

  const unblockDate = useCallback(async (idOrDate?: string, date?: string) => {
    const isIdDateString = typeof idOrDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(idOrDate);
    const targetId = isIdDateString ? undefined : idOrDate;
    const targetDate = date || (isIdDateString ? idOrDate : undefined);

    const matches = state.blockedDates.filter((b) => targetId ? b.id === targetId : b.date === targetDate);
    if (matches.length !== 1) throw new Error("Select a specific calendar block to remove.");
    const saved = await api.calendar.deleteBlockedDate(matches[0].id);
    dispatch({ type: "SET_BLOCKED_DATES", payload: saved });
  }, [state.blockedDates]);

  const updateBlockedDate = useCallback(async (
    target: { id?: string; date?: string },
    updates: Partial<BlockedCalendarDate>
  ) => {
    const matches = state.blockedDates.filter((b) => target.id ? b.id === target.id : b.date === target.date);
    if (matches.length !== 1) throw new Error("Select a specific calendar notice to edit.");
    const block = matches[0];
    const saved = await api.calendar.updateBlockedDate(block.id, {
      reason: updates.reason ?? block.reason, type: updates.type ?? block.type,
    });
    dispatch({ type: "SET_BLOCKED_DATES", payload: saved });
  }, [state.blockedDates]);

  const isDateBlocked = useCallback((date: string): BlockedCalendarDate | undefined => {
    return state.blockedDates.find((b) => b.date === date && b.allDay !== false);
  }, [state.blockedDates]);

  const getBlockedEntriesForDate = useCallback((date: string): BlockedCalendarDate[] => {
    return state.blockedDates.filter((b) => b.date === date);
  }, [state.blockedDates]);

  const isSlotBlocked = useCallback((date: string, slot24: string): BlockedCalendarDate | undefined => {
    if (!date || !slot24) return undefined;
    const entries = state.blockedDates.filter((b) => b.date === date);
    for (const entry of entries) {
      if (entry.allDay !== false) return entry;
      if (entry.slots && entry.slots.includes(slot24)) return entry;
      if (entry.startTime && entry.endTime) {
        if (slot24 >= entry.startTime && slot24 <= entry.endTime) {
          return entry;
        }
      }
    }
    return undefined;
  }, [state.blockedDates]);

  const bookAppointment = useCallback(async (apt: BookedAppointment) => {
    const saved = await api.appointments.save(apt);
    dispatch({ type: "BOOK_APPOINTMENT", payload: saved });
    return saved;
  }, []);
  const recordAppointment = useCallback((apt: BookedAppointment) => {
    dispatch({ type: "BOOK_APPOINTMENT", payload: apt });
  }, []);

  const cancelAppointment = useCallback(async (id: string) => {
    if (!USE_MOCK_DATA) {
      await api.appointments.updateStatus(id, "Cancelled");
    }
    dispatch({ type: "CANCEL_APPOINTMENT", payload: id });
  }, []);

  const updateAppointmentStatus = useCallback(async (id: string, status: BookedAppointment["status"]) => {
    await api.appointments.updateStatus(id, status);
    dispatch({ type: "UPDATE_APPOINTMENT_STATUS", payload: { id, status } });
  }, []);

  const getBookedSlotsForDate = useCallback((dateYMD: string): string[] => {
    if (!dateYMD) return [];
    const normalizedTarget = normalizeDateAlias(dateYMD);

    return state.appointments
      .filter((a) => {
        if (a.status === "Cancelled") return false;
        const aptDateNormalized = normalizeDateAlias(a.date);
        return aptDateNormalized === normalizedTarget;
      })
      .map((a) => a.slot || normalizeTimeToSlot(a.time));
  }, [state.appointments]);

  const isSlotBooked = useCallback((dateYMD: string, slot24: string): boolean => {
    const booked = getBookedSlotsForDate(dateYMD);
    return booked.includes(slot24);
  }, [getBookedSlotsForDate]);

  const postConsultationInvoice = useCallback((invoice: ConsultationInvoice) => {
    dispatch({ type: "POST_CONSULTATION_INVOICE", payload: invoice });
  }, []);

  const submitConsultationPayment = useCallback((
    invoiceId: string,
    paymentMethod: ConsultationInvoice["paymentMethod"],
    transactionRef: string,
    submittedAt: string,
    patientUpiId?: string,
    selectedBank?: string
  ) => {
    dispatch({
      type: "SUBMIT_CONSULTATION_PAYMENT",
      payload: { invoiceId, paymentMethod, transactionRef, submittedAt, patientUpiId, selectedBank },
    });
    fetch(`/api/consultation-invoices/${invoiceId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "processing", paymentMethod, transactionRef, submittedAt, patientUpiId, selectedBank }),
    }).catch(() => {});
  }, []);

  const confirmConsultationPayment = useCallback((invoiceId: string, paidAt: string, transactionRef?: string) => {
    dispatch({
      type: "CONFIRM_CONSULTATION_PAYMENT",
      payload: { invoiceId, paidAt, transactionRef },
    });
    fetch(`/api/consultation-invoices/${invoiceId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "paid", paidAt, ...(transactionRef ? { transactionRef } : {}) }),
    }).catch(() => {});
  }, []);

  const updateInvoiceTransactionRef = useCallback((invoiceId: string, transactionRef: string) => {
    dispatch({
      type: "UPDATE_INVOICE_TRANSACTION_REF",
      payload: { invoiceId, transactionRef },
    });
    fetch(`/api/consultation-invoices/${invoiceId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transactionRef }),
    }).catch(() => {});
  }, []);

  const payConsultationInvoice = useCallback((
    invoiceId: string,
    paymentMethod: ConsultationInvoice["paymentMethod"],
    transactionRef: string,
    paidAt: string
  ) => {
    dispatch({
      type: "PAY_CONSULTATION_INVOICE",
      payload: { invoiceId, paymentMethod, transactionRef, paidAt },
    });
    fetch(`/api/consultation-invoices/${invoiceId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "paid", paymentMethod, transactionRef, paidAt }),
    }).catch(() => {});
  }, []);

  const updateInvoiceStatus = useCallback((invoiceId: string, status: ConsultationInvoiceStatus) => {
    dispatch({ type: "UPDATE_INVOICE_STATUS", payload: { invoiceId, status } });
    fetch(`/api/consultation-invoices/${invoiceId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    }).catch(() => {});
  }, []);

  const restoringSession = useAppSessionSync(dispatch, onRevocationFailure);
  useAppDataSync(state, dispatch, !restoringSession && (USE_MOCK_DATA || hasSelectedTenant));
  useAppRouteSync(state, dispatch);
  const { userTzInfo, hospitalTimeInfo, sessionHours, setUserTimezone } = useAppTimezone(
    state.userTimezone,
    dispatch,
  );

  // ── Domain Slice Memoized Values ─────────────────────────────────────────────
  const navigationValue = useMemo<NavigationContextValue>(() => ({
    activePage: state.activePage,
    adminTab: state.adminTab,
    navigateTo,
    setAdminTab,
  }), [state.activePage, state.adminTab, navigateTo, setAdminTab]);

  const authValue = useMemo<AuthContextValue>(() => ({
    authUser: state.authUser,
    isAuthModalOpen: state.isAuthModalOpen,
    savedCards: state.authUser?.savedCards || [],
    login,
    logout,
    openAuthModal,
    closeAuthModal,
    addSavedCard,
  }), [state.authUser, state.isAuthModalOpen, login, logout, openAuthModal, closeAuthModal, addSavedCard]);

  const cartValue = useMemo<CartContextValue>(() => ({
    cart: state.cart,
    isCartOpen: state.isCartOpen,
    cartTotalItems,
    cartSubtotalINR,
    orders: state.orders,
    trackingModalOrder: state.trackingModalOrder,
    ordersModalOpen: state.ordersModalOpen,
    openCart,
    closeCart,
    toggleCart,
    addToCart,
    removeFromCart,
    updateQty,
    clearCart,
    placeOrder,
    openTrackingModal,
    closeTrackingModal,
    toggleOrdersModal,
  }), [
    state.cart, state.isCartOpen, cartTotalItems, cartSubtotalINR, state.orders,
    state.trackingModalOrder, state.ordersModalOpen, openCart, closeCart, toggleCart,
    addToCart, removeFromCart, updateQty, clearCart, placeOrder, openTrackingModal,
    closeTrackingModal, toggleOrdersModal,
  ]);

  const schedulingValue = useMemo<SchedulingContextValue>(() => ({
    blockedDates: state.blockedDates,
    appointments: state.appointments,
    userTimezone: state.userTimezone,
    setUserTimezone,
    userTzInfo,
    hospitalTimeInfo,
    sessionHours,
    blockDate,
    blockDateRange,
    unblockDate,
    updateBlockedDate,
    isDateBlocked,
    isSlotBlocked,
    getBlockedEntriesForDate,
    bookAppointment,
    recordAppointment,
    cancelAppointment,
    updateAppointmentStatus,
    getBookedSlotsForDate,
    isSlotBooked,
  }), [
    state.blockedDates, state.appointments, state.userTimezone, setUserTimezone,
    userTzInfo, hospitalTimeInfo, sessionHours, blockDate, blockDateRange,
    unblockDate, updateBlockedDate, isDateBlocked, isSlotBlocked,
    getBlockedEntriesForDate, bookAppointment, cancelAppointment,
    updateAppointmentStatus, recordAppointment, getBookedSlotsForDate, isSlotBooked,
  ]);

  const clinicalValue = useMemo<ClinicalContextValue>(() => ({
    visitSummaries: state.visitSummaries,
    inventory: state.inventory,
    consultationInvoices: state.consultationInvoices,
    addVisitSummary,
    updatePatientMedicalFile,
    updateInventory,
    replaceInventory,
    postConsultationInvoice,
    submitConsultationPayment,
    confirmConsultationPayment,
    updateInvoiceTransactionRef,
    payConsultationInvoice,
    updateInvoiceStatus,
  }), [
    state.visitSummaries, state.inventory, state.consultationInvoices,
    addVisitSummary, updatePatientMedicalFile, updateInventory, replaceInventory,
    postConsultationInvoice, submitConsultationPayment,
    confirmConsultationPayment, updateInvoiceTransactionRef,
    payConsultationInvoice, updateInvoiceStatus,
  ]);

  const compositeValue = useMemo<AppContextValue>(() => ({
    state,
    dispatch,
    cartTotalItems,
    cartSubtotalINR,
    navigateTo,
    openCart,
    closeCart,
    toggleCart,
    addToCart,
    removeFromCart,
    updateQty,
    clearCart,
    login,
    logout,
    openAuthModal,
    closeAuthModal,
    placeOrder,
    openTrackingModal,
    closeTrackingModal,
    toggleOrdersModal,
    addSavedCard,
    addVisitSummary,
    updatePatientMedicalFile,
    updateInventory,
    replaceInventory,
    setAdminTab,
    blockDate,
    blockDateRange,
    unblockDate,
    updateBlockedDate,
    isDateBlocked,
    isSlotBlocked,
    getBlockedEntriesForDate,
    bookAppointment,
    recordAppointment,
    cancelAppointment,
    updateAppointmentStatus,
    getBookedSlotsForDate,
    isSlotBooked,
    userTimezone: state.userTimezone,
    setUserTimezone,
    userTzInfo,
    hospitalTimeInfo,
    sessionHours,
    postConsultationInvoice,
    submitConsultationPayment,
    confirmConsultationPayment,
    updateInvoiceTransactionRef,
    payConsultationInvoice,
    updateInvoiceStatus,
  }), [
    state, cartTotalItems, cartSubtotalINR,
    navigateTo, openCart, closeCart, toggleCart,
    addToCart, removeFromCart, updateQty, clearCart,
    login, logout, openAuthModal, closeAuthModal,
    placeOrder, openTrackingModal, closeTrackingModal, toggleOrdersModal, addSavedCard,
    addVisitSummary, updatePatientMedicalFile, updateInventory, replaceInventory, setAdminTab,
    blockDate, blockDateRange, unblockDate, updateBlockedDate, isDateBlocked,
    isSlotBlocked, getBlockedEntriesForDate, bookAppointment, cancelAppointment,
    updateAppointmentStatus, recordAppointment, getBookedSlotsForDate, isSlotBooked,
    setUserTimezone, userTzInfo, hospitalTimeInfo, sessionHours,
    postConsultationInvoice, submitConsultationPayment, confirmConsultationPayment,
    updateInvoiceTransactionRef, payConsultationInvoice, updateInvoiceStatus,
  ]);

  return (
    <NavigationContext.Provider value={navigationValue}>
      <AuthContext.Provider value={authValue}>
        <CartContext.Provider value={cartValue}>
          <SchedulingContext.Provider value={schedulingValue}>
            <ClinicalContext.Provider value={clinicalValue}>
              <AppContext.Provider value={compositeValue}>
                {logoutFailed && (
                  <div role="alert" className="bg-red-50 border border-red-200 text-red-800 px-4 py-3 text-sm">
                    Local sign-out completed, but the server session may still be active. Contact an administrator.
                    <button type="button" className="ml-3 underline" onClick={() => setLogoutFailed(false)}>
                      Dismiss
                    </button>
                  </div>
                )}
                {restoringSession ? <div role="status">Verifying session…</div> : children}
              </AppContext.Provider>
            </ClinicalContext.Provider>
          </SchedulingContext.Provider>
        </CartContext.Provider>
      </AuthContext.Provider>
    </NavigationContext.Provider>
  );
};

// ─── Hook ─────────────────────────────────────────────────────────────────────
export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside <AppProvider>");
  return ctx;
}

export type { AuthUser };
