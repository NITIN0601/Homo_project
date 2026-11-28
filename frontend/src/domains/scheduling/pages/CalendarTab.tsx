import React, { useState, useMemo } from "react";
import { useTenant } from "@core/tenancy";
import { useToast } from "@shared/ui";
import { resolveSessionSlots } from "../engine/schedulingEngine";
import { formatDateISO } from "../../../shared/utils/format";
import { useScheduling } from "@app/store";
import type { BlockedDateEntry } from "../model/schedulingTypes";
import { BLOCKING_REASON_TEMPLATES } from "../model/calendarConstants";
import { CalendarHeaderBanner } from "../components/CalendarHeaderBanner";
import { CalendarMonthGrid } from "../components/CalendarMonthGrid";
import { BlockDateForm } from "../modals/BlockDateModal";
import { BlockedDateList } from "../components/BlockedDateList";
import { InspectBlockedDateModal } from "../modals/InspectBlockedDateModal";
import type { BlockDateTimeConfig } from "../modals/BlockDateModal";

export { BLOCKING_REASON_TEMPLATES };

interface CalendarTabProps {
  blockedDates: BlockedDateEntry[];
  onBlockDate: (
    date: string,
    reason: string,
    type: "ooo" | "holiday" | "leave",
    timeConfig?: BlockDateTimeConfig
  ) => void | Promise<void>;
  onBlockDateRange: (
    start: string,
    end: string,
    reason: string,
    type: "ooo" | "holiday" | "leave",
    timeConfig?: BlockDateTimeConfig
  ) => void | Promise<void>;
  onUnblockDate: (id?: string, date?: string) => void | Promise<void>;
  onUpdateBlockedDate?: (
    id: string | undefined,
    date: string | undefined,
    updates: { reason?: string; type?: "ooo" | "holiday" | "leave" }
  ) => void | Promise<void>;
}

export const CalendarTab: React.FC<CalendarTabProps> = ({
  blockedDates,
  onBlockDate,
  onBlockDateRange,
  onUnblockDate,
  onUpdateBlockedDate,
}) => {
  const { updateBlockedDate: updateBlockedDateFallback } = useScheduling();
  const { tenant } = useTenant();
  const toast = useToast();
  const doctors = useMemo(() => (tenant.doctors || []).filter((doctor) => doctor.isActive !== false), [tenant.doctors]);
  const [calendarChoice, setCalendarChoice] = useState<{ hospitalId: string; doctorId: string } | null>(null);
  const doctorId = calendarChoice?.hospitalId === tenant.id ? calendarChoice.doctorId : doctors[0]?.id ?? "";
  const selectedDoctor = doctors.find((doctor) => doctor.id === doctorId);
  const visibleBlocks = blockedDates.filter((b) => b.hospitalId === tenant.id && (!b.doctorId || b.doctorId === doctorId));
  const { morningSlots, eveningSlots } = resolveSessionSlots(tenant.hours, selectedDoctor?.availability);

  const [newOooDate, setNewOooDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return formatDateISO(d);
  });
  const [newOooEndDate, setNewOooEndDate] = useState("");
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [inspectedBlockedDate, setInspectedBlockedDate] = useState<BlockedDateEntry | null>(null);

  const handleSaveInspectNotice = async (
    id: string | undefined,
    date: string | undefined,
    updates: { reason?: string; type?: "ooo" | "holiday" | "leave" }
  ) => {
    if (onUpdateBlockedDate) {
      await onUpdateBlockedDate(id, date, updates);
    } else {
      await updateBlockedDateFallback({ id, date }, updates);
    }
    setInspectedBlockedDate((prev) => (prev ? { ...prev, ...updates } : null));
    setSuccessMsg(`Updated notice for ${date} successfully.`);
    setTimeout(() => {
      setSuccessMsg(null);
    }, 3500);
  };

  const handleUnblock = async (entry: BlockedDateEntry) => {
    await onUnblockDate(entry.id, entry.date);
    const scopeDesc =
      entry.allDay !== false
        ? "Full Day"
        : `${entry.startTime || "Custom"}–${entry.endTime || "Custom"}${entry.slots ? ` (${entry.slots.length} slots)` : ""}`;
    setSuccessMsg(`Unblocked ${entry.date} (${scopeDesc}) from doctor schedule.`);
    setTimeout(() => setSuccessMsg(null), 4000);
  };

  const handleBlockSubmitted = async (
    startDate: string,
    endDate: string,
    reason: string,
    type: "ooo" | "holiday" | "leave",
    timeConfig: BlockDateTimeConfig
  ) => {
    const isRange = endDate && endDate > startDate;
    const timeSummary =
      timeConfig.allDay === false
        ? ` [${timeConfig.startTime} – ${timeConfig.endTime}${timeConfig.slots ? ` (${timeConfig.slots.length} slots)` : ""}]`
        : " [Full Day]";
    const calendarName = selectedDoctor?.name || "the entire hospital / clinic";

    if (isRange) {
      await onBlockDateRange(startDate, endDate, reason, type, { ...timeConfig, hospitalId: tenant.id, doctorId: doctorId || null });
      setSuccessMsg(`Blocked ${calendarName}: ${startDate} to ${endDate}${timeSummary}.`);
    } else {
      await onBlockDate(startDate, reason, type, { ...timeConfig, hospitalId: tenant.id, doctorId: doctorId || null });
      setSuccessMsg(`Blocked ${calendarName}: ${startDate}${timeSummary} as ${type.toUpperCase()}.`);
    }

    setTimeout(() => setSuccessMsg(null), 5000);
  };

  const fullDayCount = visibleBlocks.filter((b) => b.allDay !== false).length;
  const timeBlockedCount = visibleBlocks.filter((b) => b.allDay === false).length;

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Calendar Header Banner */}
      <CalendarHeaderBanner
        fullDayCount={fullDayCount}
        timeBlockedCount={timeBlockedCount}
      />
      <label className="block space-y-2 text-sm font-bold">
        Calendar to block
        <select aria-label="Calendar to block" value={doctorId} onChange={(event) => {
          setCalendarChoice({ hospitalId: tenant.id, doctorId: event.target.value });
          setInspectedBlockedDate(null);
          setSuccessMsg(null);
        }} className="block w-full rounded-xl border border-stone-300 p-3">
          <option value="">Entire hospital / clinic</option>
          {doctors.map((doctor) => <option key={doctor.id} value={doctor.id}>{doctor.name}</option>)}
        </select>
        <span className="block text-xs font-normal text-stone-600">
          {selectedDoctor ? "Only this doctor's slots will close. Other doctors remain available." : "Facility-wide blocks close every doctor's slots."}
        </span>
        {tenant.hours?.timezone && <span className="block text-xs font-normal text-stone-600">
          Dates and times use the facility timezone: {tenant.hours.timezone}.
        </span>}
      </label>

      {successMsg && (
        <div className="bg-rose-50 border border-rose-300 text-rose-950 p-3.5 rounded-2xl text-xs font-bold flex items-center gap-2 animate-fadeIn shadow-xs">
          <span>🏖️</span> {successMsg}
        </div>
      )}

      {/* Main Grid: Form & List on Left (7 cols), Visual Calendar Grid on Right (5 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Form and Blocked List (7 cols) */}
        <div className="lg:col-span-7 space-y-5">
          <BlockDateForm
            key={`${tenant.id}:${doctorId}`}
            morningSlots={morningSlots}
            eveningSlots={eveningSlots}
            startDate={newOooDate}
            endDate={newOooEndDate}
            onStartDateChange={setNewOooDate}
            onEndDateChange={setNewOooEndDate}
            onSubmitBlock={handleBlockSubmitted}
          />

          <BlockedDateList
            blockedDates={visibleBlocks}
            onInspect={setInspectedBlockedDate}
            onUnblock={(entry) => {
              void handleUnblock(entry).catch((error) => toast.error(
                error instanceof Error ? error.message : "Calendar block could not be removed.",
              ));
            }}
          />
        </div>

        {/* Visual Calendar Month Grid Preview (5 cols) */}
        <div className="lg:col-span-5 space-y-4">
          <CalendarMonthGrid
            doctorId={doctorId || undefined}
            selectedDate={newOooDate}
            startDate={newOooDate}
            endDate={newOooEndDate}
            onSelectDate={(d: string) => setNewOooDate(d)}
            onSelectRange={(start: string, end: string) => {
              setNewOooDate(start);
              setNewOooEndDate(end);
            }}
            onInspectDateEntry={(entry) => setInspectedBlockedDate(entry)}
          />
        </div>
      </div>

      {/* Inspect Blocked Date Modal */}
      <InspectBlockedDateModal
        entry={inspectedBlockedDate}
        isOpen={!!inspectedBlockedDate}
        onClose={() => setInspectedBlockedDate(null)}
        onUnblock={handleUnblock}
        onSaveNotice={handleSaveInspectNotice}
      />
    </div>
  );
};

export default CalendarTab;
