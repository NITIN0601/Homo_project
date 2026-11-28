import React, { useMemo, useRef, useEffect, useState } from "react";
import { api } from "@app/api/apiServiceFacade";
import { useScheduling } from "@app/store";
import { useTenant } from "@core/tenancy";
import {
  THEME_COLORS,
} from "../../../core/config";
import { formatDateFull } from "../../../shared/utils/format";
import {
  getHospitalDateOperatingStatus,
} from "../model/schedulingEngine";
import type { LocalizedUserSlot } from "../../../core/timezone";
import type { HospitalDoctor } from "@core/types/tenant";
import type { DoctorSummary, SchedulingAvailabilityResponse } from "@core/types";

interface AppointmentSlotPickerProps {
  selectedDate: string;
  selectedSlot: string;
  onSelectSlot: (s: string, localizedSlot?: LocalizedUserSlot) => void;
  onSelectDate?: (d: string) => void;
  selectedLocalizedSlotKey?: string;
  selectedDoctor?: HospitalDoctor | DoctorSummary | null;
  error?: string;
}

export const AppointmentSlotPicker: React.FC<AppointmentSlotPickerProps> = ({
  selectedDate,
  selectedSlot,
  onSelectSlot,
  onSelectDate,
  selectedLocalizedSlotKey,
  selectedDoctor,
  error,
}) => {
  const { userTzInfo, hospitalTimeInfo } = useScheduling();
  const { tenant } = useTenant();

  const [availability, setAvailability] = useState<SchedulingAvailabilityResponse | null>(null);
  const [availabilityError, setAvailabilityError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const activeDoc = selectedDoctor === undefined ? tenant.doctor : selectedDoctor;
  useEffect(() => {
    if (!selectedDate) return;
    const controller = new AbortController();
    const start = new Date(`${selectedDate}T12:00:00Z`);
    start.setUTCDate(start.getUTCDate() - 1);
    setAvailability(null);
    setAvailabilityError(null);
    const refresh = async () => {
      setChecking(true);
      try {
        const result = await api.appointments.getAvailability(
          tenant.id, start.toISOString().slice(0, 10), activeDoc?.id, controller.signal,
        );
        if (!controller.signal.aborted) {
          setAvailability(result);
          setAvailabilityError(null);
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setAvailabilityError(error instanceof Error ? error.message : "Availability could not be checked.");
          setAvailability(null);
        }
      } finally {
        if (!controller.signal.aborted) setChecking(false);
      }
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 30_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [selectedDate, tenant.id, activeDoc?.id]);
  const bookedSlots = useMemo(() => availability?.slots
    .filter((slot) => slot.available_capacity === 0)
    .map((slot) => `${slot.date}_${slot.slot}`) || [], [availability]);
  const operationalSlotsByDate = useMemo(() => {
    if (!selectedDate) return {};
    const result: Record<string, string[]> = {};
    const date = new Date(`${selectedDate}T12:00:00Z`);
    for (const offset of [-1, 0, 1]) {
      const day = new Date(date);
      day.setUTCDate(day.getUTCDate() + offset);
      result[day.toISOString().slice(0, 10)] = [];
    }
    for (const slot of availability?.slots || []) result[slot.date]?.push(slot.slot);
    return result;
  }, [selectedDate, availability]);
  const slotStartTimes = useMemo(() => Object.fromEntries((availability?.slots || [])
    .map((slot) => [`${slot.date}_${slot.slot}`, slot.start_time])), [availability]);

  // Modular Scheduling Engine: compute date availability, elapsed status, and localized slots
  const operatingStatus = useMemo(
    () =>
      getHospitalDateOperatingStatus(
        selectedDate,
        userTzInfo.timeZone,
        bookedSlots,
        [],
        tenant.hours,
        activeDoc,
        operationalSlotsByDate,
        slotStartTimes,
      ),
    [selectedDate, userTzInfo.timeZone, bookedSlots, tenant.hours, activeDoc, operationalSlotsByDate, slotStartTimes]
  );

  const onSelectSlotRef = useRef(onSelectSlot);
  useEffect(() => {
    onSelectSlotRef.current = onSelectSlot;
  }, [onSelectSlot]);

  // Selected slot object
  const selectedSlotObj = useMemo(() => {
    if (!selectedSlot || operatingStatus.slots.length === 0) return null;
    return operatingStatus.slots.find(
      (s) =>
        (selectedLocalizedSlotKey ? s.slotKey === selectedLocalizedSlotKey : s.hospitalSlot24 === selectedSlot)
    ) || null;
  }, [selectedSlot, selectedLocalizedSlotKey, operatingStatus.slots]);

  // Auto-deselect if the chosen slot elapses or gets blocked while viewing in real time
  useEffect(() => {
    if (selectedSlotObj && selectedSlotObj.disabled) {
      onSelectSlotRef.current("");
    }
  }, [hospitalTimeInfo.formattedTime, selectedSlotObj]);

  if (!selectedDate) {
    return (
      <div className="bg-stone-50 rounded-2xl border border-stone-200 px-6 py-8 text-center">
        <span className="text-3xl block mb-2" aria-hidden="true">📅</span>
        <p className="text-stone-400 text-sm font-medium">Select a date above to see available consultation slots</p>
      </div>
    );
  }
  if (!availability) {
    return <div role={availabilityError ? "alert" : "status"} className="p-4 rounded-xl border border-stone-200 text-sm">
      {availabilityError || "Checking available doctors and consultation capacity..."}
    </div>;
  }

  const isSunday = new Date(selectedDate + "T00:00:00").getDay() === 0;

  return (
    <fieldset
      disabled={checking}
      className="bg-white rounded-2xl card-shadow p-5 space-y-4"
      aria-label="Select appointment time"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
        <legend className="text-xs font-bold uppercase tracking-widest text-stone-400 block">
          🕐 Available Consultation Times
          <span className="ml-2 text-stone-700 font-bold normal-case tracking-normal">
            — {formatDateFull(selectedDate + "T00:00:00")}
          </span>
        </legend>
        <span className="text-xs text-stone-500 font-medium">
          Times shown in <strong className="text-stone-800 font-mono">{userTzInfo.label || userTzInfo.timeZone}</strong>
        </span>
      </div>

      {/* Notice if all slots on the date have passed or are unavailable */}
      {operatingStatus.allSlotsUnavailable && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-950 space-y-1.5 animate-fadeIn shadow-2xs">
          <div className="flex items-center gap-2 font-black text-amber-950 text-sm">
            <span className="text-xl">⚠️</span>
            <span>
              {operatingStatus.isHospitalDayEnded && operatingStatus.isTodayInUserTz
                ? "No Available Appointments for Today"
                : "No Available Slots for this Date"}
            </span>
          </div>
          <p className="text-amber-800 text-xs font-medium">
            Please choose an upcoming date on the calendar above to view open consultation slots.
          </p>
          {operatingStatus.suggestedNextDate && onSelectDate && (
            <button
              type="button"
              onClick={() => onSelectDate(operatingStatus.suggestedNextDate!)}
              className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded-lg text-xs font-semibold cursor-pointer transition-colors"
            >
              📅 Jump to Next Available Date ({operatingStatus.suggestedNextDate})
            </button>
          )}
        </div>
      )}

      {(isSunday || operatingStatus.hasSundaySlots) && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 flex items-start gap-2">
          <span className="text-base">🗓️</span>
          <div>
            <strong className="font-bold">Sunday Consultations:</strong> Consultations on Sunday are scheduled <em>by prior appointment only</em>. Please select your preferred slot and hospital reception will confirm your consultation.
          </div>
        </div>
      )}

      {/* Slots grouped by diurnal period */}
      {operatingStatus.periodGroups.map((group) => (
        <div key={group.period} className="space-y-2 pt-1">
          <div className="flex items-center justify-between text-xs border-b border-stone-100 pb-1">
            <span className="font-extrabold text-stone-700 flex items-center gap-1.5">
              <span>{group.emoji}</span> {group.period}
            </span>
          </div>

          <div
            className="grid grid-cols-3 sm:grid-cols-6 gap-2"
            role="listbox"
            aria-label={`${group.period} time slots`}
          >
            {group.slots.map((slot) => {
              const selected =
                selectedLocalizedSlotKey
                  ? slot.slotKey === selectedLocalizedSlotKey
                  : slot.hospitalSlot24 === selectedSlot;

              return (
                <button
                  key={slot.slotKey}
                  type="button"
                  id={`slot-${slot.hospitalSlot24.replace(":", "")}`}
                  role="option"
                  aria-selected={selected}
                  aria-disabled={slot.disabled}
                  disabled={slot.disabled}
                  onClick={() =>
                    !slot.disabled &&
                    onSelectSlot(slot.hospitalSlot24, {
                      slotKey: slot.slotKey,
                      userDateYMD: slot.userDateYMD,
                      userTime12: slot.userTime12,
                      userShortLabel: slot.userShortLabel,
                      userTime24: `${String(slot.userHour24).padStart(2, "0")}:${String(slot.userMinute).padStart(2, "0")}`,
                      userHour24: slot.userHour24,
                      userMinute: slot.userMinute,
                      hospitalDateYMD: slot.hospitalDateYMD,
                      hospitalSlot24: slot.hospitalSlot24,
                      hospitalTime12: slot.hospitalTime12,
                      isoTimestamp: slot.isoTimestamp,
                      epochMs: slot.epochMs,
                      period: slot.period,
                      periodEmoji: slot.periodEmoji,
                    })
                  }
                  title={
                    slot.blockedReason
                      ? `Doctor Unavailable: ${slot.blockedReason}`
                      : slot.hasPassed
                      ? `Slot (${slot.userTime12}) has already elapsed for this date`
                      : slot.isBooked
                      ? "Slot is already reserved by another patient"
                      : `Select ${slot.userTime12}`
                  }
                  className="group relative flex flex-col items-center py-2.5 px-2 rounded-xl text-xs font-bold
                    text-center transition-all duration-150
                    focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:outline-none cursor-pointer"
                  style={{
                    background: slot.blockedReason
                      ? "#fff1f2"
                      : slot.disabled
                      ? THEME_COLORS.STONE_100
                      : selected
                      ? THEME_COLORS.SAGE_900
                      : THEME_COLORS.GRAY_50,
                    color: slot.blockedReason
                      ? "#9f1239"
                      : slot.disabled
                      ? THEME_COLORS.STONE_400
                      : selected
                      ? THEME_COLORS.WHITE
                      : THEME_COLORS.STONE_800,
                    border: selected
                      ? `2px solid ${THEME_COLORS.SAGE_900}`
                      : slot.blockedReason
                      ? "1.5px dashed #f43f5e"
                      : slot.disabled
                      ? `1.5px dashed ${THEME_COLORS.STONE_300}`
                      : `1.5px solid ${THEME_COLORS.STONE_200}`,
                    cursor: slot.disabled ? "not-allowed" : "pointer",
                    boxShadow: selected ? `0 4px 12px ${THEME_COLORS.SAGE_ALPHA_25}` : "none",
                  }}
                  aria-label={`${slot.userTime12}${
                    slot.blockedReason
                      ? ` — blocked: ${slot.blockedReason}`
                      : slot.isBooked
                      ? " — reserved by another patient"
                      : slot.hasPassed
                      ? " — time elapsed"
                      : ""
                  }`}
                >
                  <span
                    className={`font-mono text-[13px] font-bold ${
                      slot.disabled ? "line-through opacity-70" : ""
                    }`}
                  >
                    {slot.userTime12}
                  </span>

                  {slot.blockedReason ? (
                    <span className="text-[8.5px] font-black uppercase tracking-tight text-rose-800 bg-rose-100/90 px-1 py-0.5 rounded mt-0.5 leading-none">
                      Blocked
                    </span>
                  ) : slot.hasPassed ? (
                    <span className="text-[9px] font-black uppercase tracking-tight text-amber-700 bg-amber-100/90 px-1 py-0.5 rounded mt-0.5 leading-none">
                      Passed
                    </span>
                  ) : slot.isBooked ? (
                    <span className="text-[9px] font-black uppercase tracking-tight text-rose-700 bg-rose-100/90 px-1 py-0.5 rounded mt-0.5 leading-none">
                      Booked
                    </span>
                  ) : slot.isSundayPriorAppt ? (
                    <span className={`text-[8.5px] font-bold uppercase tracking-tight px-1 py-0.5 rounded mt-0.5 leading-none ${
                      selected ? "bg-emerald-800 text-emerald-100" : "bg-amber-100 text-amber-900"
                    }`}>
                      Prior Appt
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ))}

      {/* Selected Slot Confirmation Bar */}
      {selectedSlotObj && (
        <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-xl text-xs flex flex-wrap items-center justify-between gap-2 animate-fadeIn shadow-2xs">
          <div className="flex items-center gap-2">
            <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center text-xs font-black">
              ✓
            </span>
            <span className="text-stone-700 font-medium">Selected Consultation Time:</span>
            <strong className="text-emerald-950 font-bold font-mono text-sm">
              {selectedSlotObj.userTime12}
            </strong>
          </div>
          <span className="text-[11px] font-bold text-emerald-800 bg-emerald-100/80 px-2.5 py-0.5 rounded-full border border-emerald-200">
            {userTzInfo.label || userTzInfo.timeZone}
          </span>
        </div>
      )}

      {error && (
        <p className="mt-2 text-red-500 text-xs font-medium" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
};

export default AppointmentSlotPicker;
