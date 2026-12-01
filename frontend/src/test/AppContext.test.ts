/**
 * Frontend State Machine & Reducer Automated Regression Tests
 * Covers AppContext reducer actions:
 *   - BOOK_APPOINTMENT
 *   - POST_INVOICE / POST_CONSULTATION_INVOICE
 *   - LOGIN
 *   - LOGOUT
 *   - CANCEL_APPOINTMENT & UPDATE_APPOINTMENT_STATUS
 *   - SUBMIT_CONSULTATION_PAYMENT
 *   - Cart state machine (ADD_TO_CART, UPDATE_QUANTITY, REMOVE_FROM_CART, CLEAR_CART)
 *   - Calendar blocking (BLOCK_DATE, UNBLOCK_DATE)
 */

import { describe, it, expect, beforeEach } from "vitest";
import { appReducer, INITIAL_STATE, MEDICINE_CATALOGUE } from "../app/store";
import type { AppState, BookedAppointment, ConsultationInvoice, AuthUser } from "@core/types";

describe("AppContext State Machine & Reducer Regression Suite", () => {
  let baseState: AppState;

  beforeEach(() => {
    // Reset state and mock storage before each test
    baseState = {
      ...INITIAL_STATE,
      appointments: [],
      consultationInvoices: [],
      cart: [],
      blockedDates: [],
      authUser: null,
      activePage: "home",
      isCartOpen: false,
      isAuthModalOpen: false,
    };
    try {
      localStorage.clear();
      sessionStorage.clear();
    } catch {}
  });

  describe("BOOK_APPOINTMENT action", () => {
    it("successfully adds a new appointment to the top of state", () => {
      const newApt: BookedAppointment = {
        id: "apt-test-001",
        patientId: "usr-001",
        patientName: "John Doe",
        patientPhone: "+91 98123 45678",
        patientEmail: "john@agastyahomoeo.com",
        date: "2026-10-15",
        time: "10:30 AM",
        slot: "10:30",
        type: "In-Person Hospital Visit",
        chiefReason: "Chronic headache review",
        status: "Confirmed",
      };

      const nextState = appReducer(baseState, {
        type: "BOOK_APPOINTMENT",
        payload: newApt,
      });

      expect(nextState.appointments).toHaveLength(1);
      expect(nextState.appointments[0]).toEqual(newApt);
    });

    it("deduplicates and replaces when booking with an existing appointment ID", () => {
      const initialApt: BookedAppointment = {
        id: "apt-test-001",
        patientId: "usr-001",
        patientName: "John Doe",
        patientPhone: "+91 98123 45678",
        date: "2026-10-15",
        time: "10:30 AM",
        slot: "10:30",
        type: "In-Person Hospital Visit",
        chiefReason: "Initial visit",
        status: "Confirmed",
      };

      const stateWithApt = appReducer(baseState, {
        type: "BOOK_APPOINTMENT",
        payload: initialApt,
      });

      const updatedApt: BookedAppointment = {
        ...initialApt,
        chiefReason: "Updated consultation reason",
        time: "11:00 AM",
      };

      const nextState = appReducer(stateWithApt, {
        type: "BOOK_APPOINTMENT",
        payload: updatedApt,
      });

      expect(nextState.appointments).toHaveLength(1);
      expect(nextState.appointments[0].chiefReason).toBe("Updated consultation reason");
      expect(nextState.appointments[0].time).toBe("11:00 AM");
    });
  });

  describe("POST_INVOICE & POST_CONSULTATION_INVOICE actions", () => {
    it("successfully creates a new consultation invoice", () => {
      const invoice: ConsultationInvoice = {
        id: "INV-2026-TEST",
        patientId: "usr-001",
        patientName: "John Doe",
        doctorName: "Dr. Bramarambha K, MD",
        visitDate: "2026-10-02",
        amount: 750,
        consultationType: "In-Person Hospital Visit",
        notes: "Acute constitutional consultation",
        status: "pending",
        issuedAt: "2026-10-02 11:00 AM",
      };

      const nextState = appReducer(baseState, {
        type: "POST_INVOICE",
        payload: invoice,
      });

      expect(nextState.consultationInvoices).toHaveLength(1);
      expect(nextState.consultationInvoices[0].id).toBe("INV-2026-TEST");
      expect(nextState.consultationInvoices[0].status).toBe("pending");
    });

    it("updates existing invoice record when ID matches", () => {
      const invoice: ConsultationInvoice = {
        id: "INV-2026-TEST",
        patientId: "usr-001",
        patientName: "John Doe",
        doctorName: "Dr. Bramarambha K, MD",
        visitDate: "2026-10-02",
        amount: 750,
        consultationType: "In-Person Hospital Visit",
        notes: "Initial consultation",
        status: "pending",
        issuedAt: "2026-10-02 11:00 AM",
      };

      const s1 = appReducer(baseState, {
        type: "POST_CONSULTATION_INVOICE",
        payload: invoice,
      });

      const updated = { ...invoice, amount: 950, notes: "Extended constitutional consultation" };
      const s2 = appReducer(s1, {
        type: "POST_CONSULTATION_INVOICE",
        payload: updated,
      });

      expect(s2.consultationInvoices).toHaveLength(1);
      expect(s2.consultationInvoices[0].amount).toBe(950);
      expect(s2.consultationInvoices[0].notes).toBe("Extended constitutional consultation");
    });
  });

  describe("LOGIN action", () => {
    it("routes super administrators to their dashboard", () => {
      const user: AuthUser = {
        id: "super-1",
        name: "Platform Admin",
        email: "platform@example.com",
        role: "super_admin",
      };

      expect(appReducer(baseState, { type: "LOGIN", payload: user }).activePage)
        .toBe("super-admin-dashboard");
    });

    it("authenticates admin user and directs to admin-dashboard", () => {
      const adminUser: AuthUser = {
        id: "usr-admin-001",
        name: "Dr. Bramarambha K",
        initials: "BK",
        email: "admin@agastyahomoeo.com",
        role: "admin",
        phone: "+91 98450 12345",
      };

      const nextState = appReducer(
        { ...baseState, isAuthModalOpen: true, activePage: "home" },
        { type: "LOGIN", payload: adminUser }
      );

      expect(nextState.authUser).toEqual(adminUser);
      expect(nextState.activePage).toBe("admin-dashboard");
      expect(nextState.isAuthModalOpen).toBe(false);
    });

    it("opens a staff workspace without retaining the previous admin tab", () => {
      const user: AuthUser = {
        id: "staff-a", name: "Synthetic Staff", initials: "SS", email: "staff@example.test",
        role: "staff", hospital_id: "clinic-a", permissions: ["inventory.read"],
      };
      const nextState = appReducer({ ...baseState, adminTab: "patients" }, { type: "LOGIN", payload: user });
      expect(nextState.activePage).toBe("admin-dashboard");
      expect(nextState.adminTab).toBe("dashboard");
    });

    it("authenticates patient user and retains patient-safe page", () => {
      const patientUser: AuthUser = {
        id: "usr-001",
        name: "John Doe",
        initials: "JD",
        email: "john@agastyahomoeo.com",
        role: "patient",
        phone: "+91 98123 45678",
      };

      const nextState = appReducer(
        { ...baseState, isAuthModalOpen: true, activePage: "order-medicine" },
        { type: "LOGIN", payload: patientUser }
      );

      expect(nextState.authUser).toEqual(patientUser);
      expect(nextState.activePage).toBe("order-medicine");
      expect(nextState.isAuthModalOpen).toBe(false);
    });

    it("prevents patient from remaining on admin-dashboard upon login", () => {
      const patientUser: AuthUser = {
        id: "usr-001",
        name: "John Doe",
        initials: "JD",
        email: "john@agastyahomoeo.com",
        role: "patient",
        phone: "+91 98123 45678",
      };

      const nextState = appReducer(
        { ...baseState, activePage: "admin-dashboard" },
        { type: "LOGIN", payload: patientUser }
      );

      expect(nextState.activePage).toBe("home");
    });

    it("prevents a patient from remaining on the super administrator dashboard", () => {
      const user: AuthUser = {
        id: "patient-1",
        name: "Patient",
        email: "patient@example.com",
        role: "patient",
      };

      expect(appReducer(
        { ...baseState, activePage: "super-admin-dashboard" },
        { type: "LOGIN", payload: user },
      ).activePage).toBe("home");
    });
  });

  describe("LOGOUT action", () => {
    it("clears authUser, clears cart, closes cart, and routes to home", () => {
      const loggedInState: AppState = {
        ...baseState,
        authUser: {
          id: "usr-admin-001",
          name: "Dr. Bramarambha K",
          initials: "BK",
          email: "admin@agastyahomoeo.com",
          role: "admin",
          phone: "+91 98450 12345",
        },
        activePage: "admin-dashboard",
        cart: [{ medicine: MEDICINE_CATALOGUE[0], quantity: 2 }],
        isCartOpen: true,
      };

      const nextState = appReducer(loggedInState, { type: "LOGOUT" });

      expect(nextState.authUser).toBeNull();
      expect(nextState.activePage).toBe("home");
      expect(nextState.cart).toEqual([]);
      expect(nextState.isCartOpen).toBe(false);
    });
  });

  describe("Invoice payment transitions", () => {
    it("transitions pending invoice to processing upon payment submission", () => {
      const initialInvoice: ConsultationInvoice = {
        id: "INV-PAY-01",
        patientId: "usr-001",
        patientName: "John Doe",
        doctorName: "Dr. Bramarambha K",
        visitDate: "2026-10-02",
        amount: 750,
        consultationType: "In-Person Hospital Visit",
        notes: "Consultation notes",
        status: "pending",
        issuedAt: "2026-10-02 10:00 AM",
      };

      const stateWithInvoice: AppState = {
        ...baseState,
        consultationInvoices: [initialInvoice],
      };

      const nextState = appReducer(stateWithInvoice, {
        type: "SUBMIT_CONSULTATION_PAYMENT",
        payload: {
          invoiceId: "INV-PAY-01",
          paymentMethod: "upi",
          transactionRef: "UPI-UTR-998877665544",
          submittedAt: "2026-10-02 10:35 AM",
          patientUpiId: "john@okicici",
        },
      });

      const updated = nextState.consultationInvoices[0];
      expect(updated.status).toBe("processing");
      expect(updated.paymentMethod).toBe("upi");
      expect(updated.transactionRef).toBe("UPI-UTR-998877665544");
      expect(updated.patientUpiId).toBe("john@okicici");
    });
  });

  describe("Cart state machine operations", () => {
    const med = MEDICINE_CATALOGUE[0];

    it("adds item to cart with quantity 1, and increments if already present", () => {
      const s1 = appReducer(baseState, { type: "ADD_TO_CART", payload: med });
      expect(s1.cart).toHaveLength(1);
      expect(s1.cart[0].quantity).toBe(1);

      const s2 = appReducer(s1, { type: "ADD_TO_CART", payload: med });
      expect(s2.cart).toHaveLength(1);
      expect(s2.cart[0].quantity).toBe(2);
    });

    it("updates quantity and removes item when quantity reaches 0", () => {
      const s1 = appReducer(baseState, { type: "ADD_TO_CART", payload: med });
      const s2 = appReducer(s1, { type: "UPDATE_QUANTITY", payload: { id: med.id, quantity: 5 } });
      expect(s2.cart[0].quantity).toBe(5);

      const s3 = appReducer(s2, { type: "UPDATE_QUANTITY", payload: { id: med.id, quantity: 0 } });
      expect(s3.cart).toHaveLength(0);
    });

    it("clears entire cart upon CLEAR_CART", () => {
      const s1 = appReducer(baseState, { type: "ADD_TO_CART", payload: med });
      const s2 = appReducer(s1, { type: "CLEAR_CART" });
      expect(s2.cart).toEqual([]);
    });
  });

  describe("Calendar & Doctor Availability Blocking operations", () => {
    it("handles full-day blocking and unblocking by ID, date, or object payload", () => {
      const blockItem = {
        id: "blk-test-01",
        date: "2026-11-15",
        reason: "CME Conference",
        type: "ooo" as const,
        createdAt: "2026-11-04",
        allDay: true,
      };

      const s1 = appReducer(baseState, { type: "BLOCK_DATE", payload: blockItem });
      expect(s1.blockedDates).toHaveLength(1);
      expect(s1.blockedDates[0].allDay).toBe(true);

      // Unblock by payload object
      const s2 = appReducer(s1, { type: "UNBLOCK_DATE", payload: { id: "blk-test-01", date: "2026-11-15" } });
      expect(s2.blockedDates).toHaveLength(0);

      // Unblock by direct date string
      const s3 = appReducer(s1, { type: "UNBLOCK_DATE", payload: "2026-11-15" });
      expect(s3.blockedDates).toHaveLength(0);

      // Unblock by direct ID string
      const s4 = appReducer(s1, { type: "UNBLOCK_DATE", payload: "blk-test-01" });
      expect(s4.blockedDates).toHaveLength(0);
    });

    it("selectively unblocks specific time slots on same date while keeping other slots", () => {
      const morningBlock = {
        id: "blk-morning",
        date: "2026-11-18",
        reason: "Hospital Rounds",
        type: "ooo" as const,
        createdAt: "2026-11-04",
        allDay: false,
        startTime: "10:00",
        endTime: "12:30",
        slots: ["10:00", "10:30"],
      };

      const eveningBlock = {
        id: "blk-evening",
        date: "2026-11-18",
        reason: "Evening Seminar",
        type: "ooo" as const,
        createdAt: "2026-11-04",
        allDay: false,
        startTime: "17:30",
        endTime: "19:30",
        slots: ["17:30", "18:00"],
      };

      let s = appReducer(baseState, { type: "BLOCK_DATE", payload: morningBlock });
      s = appReducer(s, { type: "BLOCK_DATE", payload: eveningBlock });
      expect(s.blockedDates).toHaveLength(2);

      // Unblock only morning block
      const sAfter = appReducer(s, { type: "UNBLOCK_DATE", payload: { id: "blk-morning", date: "2026-11-18" } });
      expect(sAfter.blockedDates).toHaveLength(1);
      expect(sAfter.blockedDates[0].id).toBe("blk-evening");
      expect(sAfter.blockedDates[0].startTime).toBe("17:30");
    });

    it("handles time-based hours and slot blocking", () => {
      const timeBlockItem = {
        id: "blk-time-01",
        date: "2026-11-16",
        reason: "Hospital Rounds",
        type: "ooo" as const,
        createdAt: "2026-11-04",
        allDay: false,
        startTime: "10:00",
        endTime: "12:30",
        slots: ["10:00", "10:30", "11:00", "11:30", "12:00", "12:30"],
      };

      const s1 = appReducer(baseState, { type: "BLOCK_DATE", payload: timeBlockItem });
      expect(s1.blockedDates).toHaveLength(1);
      expect(s1.blockedDates[0].allDay).toBe(false);
      expect(s1.blockedDates[0].slots).toEqual(["10:00", "10:30", "11:00", "11:30", "12:00", "12:30"]);
      expect(s1.blockedDates[0].startTime).toBe("10:00");
      expect(s1.blockedDates[0].endTime).toBe("12:30");
    });

    it("handles date range blocking with time-based slots across consecutive days", () => {
      const rangeItems = [
        {
          id: "blk-range-1",
          date: "2026-11-20",
          reason: "Morning Surgery",
          type: "ooo" as const,
          createdAt: "2026-11-04",
          allDay: false,
          startTime: "10:00",
          endTime: "11:30",
          slots: ["10:00", "10:30", "11:00", "11:30"],
        },
        {
          id: "blk-range-2",
          date: "2026-11-21",
          reason: "Morning Surgery",
          type: "ooo" as const,
          createdAt: "2026-11-04",
          allDay: false,
          startTime: "10:00",
          endTime: "11:30",
          slots: ["10:00", "10:30", "11:00", "11:30"],
        },
      ];

      const s1 = appReducer(baseState, { type: "BLOCK_DATE_RANGE", payload: rangeItems });
      expect(s1.blockedDates).toHaveLength(2);
      expect(s1.blockedDates[0].date).toBe("2026-11-20");
      expect(s1.blockedDates[1].date).toBe("2026-11-21");
      expect(s1.blockedDates[0].allDay).toBe(false);
      expect(s1.blockedDates[1].allDay).toBe(false);
    });
  });
});
