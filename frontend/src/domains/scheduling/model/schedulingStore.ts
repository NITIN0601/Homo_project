import { createContext, useContext } from "react";
import type { BlockedCalendarDate, BookedAppointment } from "@core/types";
import type { BlockDateTimeConfig } from "../modals/BlockDateModal";
import type {
  UserTimezoneInfo,
  HospitalTimeInfo,
  MappedSessionHours,
} from "../../../core/timezone";

export interface SchedulingContextValue {
  blockedDates: BlockedCalendarDate[];
  appointments: BookedAppointment[];
  userTimezone: string;
  setUserTimezone: (tz: string) => void;
  userTzInfo: UserTimezoneInfo;
  hospitalTimeInfo: HospitalTimeInfo;
  sessionHours: MappedSessionHours;
  blockDate: (
    date: string,
    reason: string,
    type?: "ooo" | "holiday" | "leave",
    timeConfig?: BlockDateTimeConfig
  ) => Promise<void>;
  blockDateRange: (
    startDate: string,
    endDate: string,
    reason: string,
    type?: "ooo" | "holiday" | "leave",
    timeConfig?: BlockDateTimeConfig
  ) => Promise<void>;
  unblockDate: (idOrDate?: string, date?: string) => Promise<void>;
  updateBlockedDate: (
    target: { id?: string; date?: string },
    updates: Partial<BlockedCalendarDate>
  ) => Promise<void>;
  isDateBlocked: (date: string) => BlockedCalendarDate | undefined;
  isSlotBlocked: (date: string, slot24: string) => BlockedCalendarDate | undefined;
  getBlockedEntriesForDate: (date: string) => BlockedCalendarDate[];
  bookAppointment: (apt: BookedAppointment) => Promise<BookedAppointment>;
  recordAppointment: (apt: BookedAppointment) => void;
  cancelAppointment: (id: string) => Promise<void>;
  updateAppointmentStatus: (id: string, status: BookedAppointment["status"]) => Promise<void>;
  getBookedSlotsForDate: (dateYMD: string) => string[];
  isSlotBooked: (dateYMD: string, slot24: string) => boolean;
}

export const SchedulingContext = createContext<SchedulingContextValue | null>(null);

export function useScheduling(): SchedulingContextValue {
  const ctx = useContext(SchedulingContext);
  if (!ctx) {
    throw new Error("useScheduling must be used within an AppProvider or SchedulingProvider");
  }
  return ctx;
}

