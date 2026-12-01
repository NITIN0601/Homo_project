import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { useScheduling } from "@app/store";
import { useTenant } from "@core/tenancy";
import { USE_MOCK_DATA } from "../../../core/config";
import { apiFetch } from "../../../core/api/client/httpClient";
import { isDatePastHospitalTime } from "../../../core/timezone";
import { clearHolidayCache, fetchPublicHolidays, type DynamicHoliday } from "../api/holidayService";
import { CalendarHeader } from "./CalendarHeader";
import { CalendarGrid } from "./CalendarGrid";
import { CalendarLegend } from "./CalendarLegend";
import { CalendarHolidaysBanner } from "./CalendarHolidaysBanner";
import { CalendarDoctorOooBanner } from "./CalendarDoctorOooBanner";
import { CalendarActiveSelectionBanner } from "./CalendarActiveSelectionBanner";
import {
  toYMD,
  isClinicOpen,
  getDaysInMonth,
  getFirstDayOfWeek,
  type CalendarPickerProps,
} from "../model/calendarTypes";

// export type { CalendarPickerProps };

const EMPTY_HOLIDAYS: DynamicHoliday[] = [];

export const CalendarPicker: React.FC<CalendarPickerProps> = ({
  selectedDate = "",
  onSelectDate,
  error,
  bookedDates = [],
  adminMode = false,
  startDate = "",
  endDate = "",
  onSelectRange,
  onDateClick,
  doctorId,
}) => {
  const { blockedDates, hospitalTimeInfo, userTzInfo } = useScheduling();
  const { tenant } = useTenant();
  const blockedDatesList = useMemo(() => adminMode
    ? blockedDates.filter((b) => b.hospitalId === tenant.id && (!b.doctorId || b.doctorId === doctorId))
    : [], [blockedDates, tenant.id, adminMode, doctorId]);
  const effectiveTodayYMD = adminMode ? hospitalTimeInfo.todayYMD : (userTzInfo?.todayYMD || hospitalTimeInfo.todayYMD);
  const [effYear, effMonth] = effectiveTodayYMD.split("-").map(Number);

  // Start view at current month
  const [viewYear, setViewYear] = useState(effYear);
  const [viewMonth, setViewMonth] = useState(effMonth - 1);

  // Keep view aligned if user switches timezone
  useEffect(() => {
    if (!adminMode && userTzInfo?.todayYMD) {
      const [y, m] = userTzInfo.todayYMD.split("-").map(Number);
      setViewYear(y);
      setViewMonth(m - 1);
    }
  }, [adminMode, userTzInfo?.todayYMD]);

  const countryId = tenant.holidayCalendar?.countryId;
  const languageCode = tenant.holidayCalendar?.languageCode;
  const country = tenant.contact?.address?.country;
  const holidayKey = JSON.stringify([tenant.id, country, countryId, languageCode, viewYear]);
  const [holidayState, setHolidayState] = useState<{ key: string; holidays: DynamicHoliday[]; error: string | null } | null>(null);
  const dynamicHolidays = holidayState?.key === holidayKey ? holidayState.holidays : EMPTY_HOLIDAYS;
  const holidayError = holidayState?.key === holidayKey ? holidayState.error : null;
  const isLoadingHolidays = holidayState?.key !== holidayKey;

  const [isSyncingHolidays, setIsSyncingHolidays] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<{ key: string; message: string } | null>(null);
  const syncFeedbackMsg = syncFeedback?.key === holidayKey ? syncFeedback.message : null;
  const holidayRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    holidayRequest.current = controller;
    const selectedTenant = { id: tenant.id, country, holidayCalendar: languageCode ? { countryId: countryId ?? null, languageCode } : null };
    fetchPublicHolidays(selectedTenant, viewYear, controller.signal)
      .then((hols) => {
        if (!controller.signal.aborted) {
          setHolidayState({ key: holidayKey, holidays: hols, error: null });
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setHolidayState({ key: holidayKey, holidays: [], error: err instanceof Error ? err.message : "Unable to load public holidays." });
      });
    return () => {
      controller.abort();
      holidayRequest.current?.abort();
    };
  }, [tenant.id, country, countryId, languageCode, viewYear, holidayKey]);

  const handleSyncHolidays = async () => {
    if (USE_MOCK_DATA) {
      setSyncFeedback({ key: holidayKey, message: "Demo calendar uses sample holidays; no external sync is performed." });
      return;
    }
    holidayRequest.current?.abort();
    const controller = new AbortController();
    holidayRequest.current = controller;
    setIsSyncingHolidays(true);
    const selectedTenant = { id: tenant.id, country, holidayCalendar: tenant.holidayCalendar };
    try {
      await apiFetch(`/calendar/holidays/sync?year=${viewYear}`, {
        method: "POST", headers: { "X-Tenant-ID": tenant.id, "X-Hospital-ID": tenant.id },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      clearHolidayCache(selectedTenant, viewYear);
      const freshHols = await fetchPublicHolidays(selectedTenant, viewYear, controller.signal);
      if (controller.signal.aborted) return;
      setHolidayState({ key: holidayKey, holidays: freshHols, error: null });
      setSyncFeedback({ key: holidayKey, message: `Updated ${freshHols.length} holidays for ${viewYear}.` });
    } catch (err: unknown) {
      if (!controller.signal.aborted) {
        const message = err instanceof Error ? err.message : "Holiday sync failed.";
        setHolidayState((previous) => previous?.key === holidayKey ? previous : { key: holidayKey, holidays: [], error: message });
        setSyncFeedback({ key: holidayKey, message });
      }
    } finally {
      setIsSyncingHolidays(false);
    }
  };

  // Year range: current year ± 2
  const yearOptions = useMemo(() => {
    return Array.from({ length: 5 }, (_, i) => effYear - 1 + i);
  }, [effYear]);

  const daysInMonth = getDaysInMonth(viewYear, viewMonth);
  const firstDayOfWeek = getFirstDayOfWeek(viewYear, viewMonth);

  // Month-specific blocked dates for doctor OOO announcement
  const monthBlockedDates = useMemo(() => {
    const prefix = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}`;
    const map = new Map<string, typeof blockedDatesList[0]>();
    for (const b of blockedDatesList) {
      if (b && b.date && b.date.startsWith(prefix) && !map.has(b.date)) {
        map.set(b.date, b);
      }
    }
    return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
  }, [viewYear, viewMonth, blockedDatesList]);

  // Dynamic holidays map by date YYYY-MM-DD
  const holidaysMap = useMemo(() => {
    const map = new Map<string, DynamicHoliday>();
    for (const h of dynamicHolidays) {
      if (map.has(h.date)) {
        const existing = map.get(h.date)!;
        map.set(h.date, {
          ...existing,
          name: `${existing.name} / ${h.name}`,
        });
      } else {
        map.set(h.date, h);
      }
    }
    return map;
  }, [dynamicHolidays]);

  // Dynamic month-specific public holidays
  const monthHolidays = useMemo(() => {
    const prefix = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}`;
    return dynamicHolidays.filter((h) => h.date.startsWith(prefix));
  }, [viewYear, viewMonth, dynamicHolidays]);

  // Build the 6×7 calendar grid
  const calendarCells = useMemo<(number | null)[]>(() => {
    const cells: (number | null)[] = Array(firstDayOfWeek).fill(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(d);
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [firstDayOfWeek, daysInMonth]);

  // Month navigation
  const prevMonth = useCallback(() => {
    setViewMonth((m) => {
      if (m === 0) { setViewYear((y: number) => y - 1); return 11; }
      return m - 1;
    });
  }, []);

  const nextMonth = useCallback(() => {
    setViewMonth((m) => {
      if (m === 11) { setViewYear((y: number) => y + 1); return 0; }
      return m + 1;
    });
  }, []);

  const handleDayClick = (day: number | null) => {
    if (!day) return;
    const date = new Date(viewYear, viewMonth, day);
    const ymd = toYMD(date);
    const blockedEntry = blockedDatesList.find((b) => b.date === ymd);
    const isBlocked = !!blockedEntry;

    if (adminMode) {
      if (onDateClick) {
        onDateClick(ymd, isBlocked, blockedEntry);
      }
      if (onSelectRange) {
        if (!startDate || (startDate && endDate)) {
          onSelectRange(ymd, "");
        } else if (startDate && !endDate) {
          if (ymd > startDate) {
            onSelectRange(startDate, ymd);
          } else if (ymd < startDate) {
            onSelectRange(ymd, "");
          } else {
            onSelectRange(startDate, "");
          }
        }
      } else if (onSelectDate) {
        onSelectDate(ymd);
      }
      return;
    }

    const past = adminMode ? isDatePastHospitalTime(ymd) : (ymd < effectiveTodayYMD);
    if (past || !isClinicOpen(date) || isBlocked || bookedDates.includes(ymd)) return;
    if (onSelectDate) {
      onSelectDate(ymd);
    }
  };

  return (
    <fieldset
      className="bg-white rounded-2xl card-shadow overflow-hidden"
      aria-label="Appointment calendar"
    >
      <legend className="sr-only">Select appointment date</legend>

      <CalendarHeader
        viewYear={viewYear}
        viewMonth={viewMonth}
        yearOptions={yearOptions}
        onPrevMonth={prevMonth}
        onNextMonth={nextMonth}
        onSelectMonth={(m: number) => setViewMonth(m)}
        onSelectYear={(y: number) => setViewYear(y)}
      />

      <CalendarGrid
        calendarCells={calendarCells}
        viewYear={viewYear}
        viewMonth={viewMonth}
        effectiveTodayYMD={effectiveTodayYMD}
        selectedDate={selectedDate}
        bookedDates={bookedDates}
        adminMode={adminMode}
        startDate={startDate}
        endDate={endDate}
        blockedDatesList={blockedDatesList}
        holidaysMap={holidaysMap}
        tenantDoctorName={tenant.doctor?.name || "Doctor"}
        onDayClick={handleDayClick}
      />

      <CalendarLegend adminMode={adminMode} />

      {adminMode && (
        <>
          <CalendarHolidaysBanner
            monthHolidays={monthHolidays}
            viewMonth={viewMonth}
            viewYear={viewYear}
            isSyncingHolidays={isSyncingHolidays}
            syncFeedbackMsg={syncFeedbackMsg}
            isLoadingHolidays={isLoadingHolidays}
            holidayError={holidayError}
            onSyncHolidays={handleSyncHolidays}
          />

          <CalendarDoctorOooBanner monthBlockedDates={monthBlockedDates} />
        </>
      )}
      {!adminMode && holidayError && <p className="px-5 pb-4 text-amber-700 text-xs" role="status">{holidayError}</p>}

      <CalendarActiveSelectionBanner
        adminMode={adminMode}
        selectedDate={selectedDate}
        startDate={startDate}
        endDate={endDate}
        holidaysMap={holidaysMap}
        onClearDate={() => onSelectDate?.("")}
        onClearRange={onSelectRange ? () => onSelectRange("", "") : undefined}
      />

      {error && (
        <p className="px-5 pb-4 text-red-500 text-xs font-medium" role="alert">{error}</p>
      )}
    </fieldset>
  );
};

export default CalendarPicker;
