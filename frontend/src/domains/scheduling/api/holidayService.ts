/**
 * ─── Public Holiday & Google Calendar Feed Service ───────────────────────────
 *
 * Queries each clinic's configured public holiday feed with 24h client-side caching.
 */

import { USE_MOCK_DATA } from "../../../core/config";
import { apiFetch } from "../../../core/api/client/httpClient";
import type { HospitalTenantConfig } from "../../../core/types/tenant";

export interface DynamicHoliday {
  date: string; // "YYYY-MM-DD"
  name: string;
  type: "national" | "festival" | "state" | "public";
  emoji?: string;
  description?: string;
  source: string;
  calendarId?: string;
}

const CACHE_PREFIX = "ehr_dynamic_holidays_v7";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

// In-memory cache
const memoryCache = new Map<string, { timestamp: number; holidays: DynamicHoliday[] }>();
const cacheGenerations = new Map<string, number>();

type HolidayTenant = Pick<HospitalTenantConfig, "id" | "holidayCalendar"> & { country?: string };

function getHolidayCacheKey(tenant: HolidayTenant, year: number): string {
  return JSON.stringify([CACHE_PREFIX, tenant.id, tenant.country, tenant.holidayCalendar?.countryId, tenant.holidayCalendar?.languageCode, year]);
}

/** Built-in Indian holidays remain available as an offline fallback for India deployments. */
function getStaticIndianHolidays(year: number): DynamicHoliday[] {
  return [
    { date: `${year}-01-13`, name: "Bhogi / Lohri", type: "festival", emoji: "🔥", source: "static_seed" },
    { date: `${year}-01-14`, name: "Makar Sankranti / Pongal", type: "festival", emoji: "🪁", source: "static_seed" },
    { date: `${year}-01-23`, name: "Vasant Panchami", type: "festival", emoji: "🛐", source: "static_seed" },
    { date: `${year}-01-26`, name: "Republic Day", type: "national", emoji: "🇮🇳", source: "static_seed" },
    { date: `${year}-02-15`, name: "Maha Shivaratri", type: "festival", emoji: "🥛", source: "static_seed" },
    { date: `${year}-03-03`, name: "Chhoti Holi (Holika Dahan)", type: "festival", emoji: "🔥", source: "static_seed" },
    { date: `${year}-03-04`, name: "Holi", type: "festival", emoji: "🎨", source: "static_seed" },
    { date: `${year}-03-19`, name: "Ugadi / Gudi Padwa", type: "festival", emoji: "🌿", source: "static_seed" },
    { date: `${year}-03-20`, name: "Eid al-Fitr (Ramadan Eid)", type: "festival", emoji: "🌙", source: "static_seed" },
    { date: `${year}-03-26`, name: "Rama Navami", type: "festival", emoji: "👑", source: "static_seed" },
    { date: `${year}-04-03`, name: "Good Friday", type: "festival", emoji: "✝️", source: "static_seed" },
    { date: `${year}-04-05`, name: "Easter Sunday", type: "festival", emoji: "🥚", source: "static_seed" },
    { date: `${year}-04-14`, name: "Dr. B.R. Ambedkar Jayanti", type: "national", emoji: "📜", source: "static_seed" },
    { date: `${year}-05-01`, name: "Buddha Purnima", type: "festival", emoji: "🪷", source: "static_seed" },
    { date: `${year}-05-27`, name: "Eid al-Adha (Bakrid)", type: "festival", emoji: "🐑", source: "static_seed" },
    { date: `${year}-07-16`, name: "Jagannath Ratha Yatra", type: "festival", emoji: "🛕", source: "static_seed" },
    { date: `${year}-07-26`, name: "Muharram (Ashura)", type: "festival", emoji: "🛐", source: "static_seed" },
    { date: `${year}-08-15`, name: "Independence Day", type: "national", emoji: "🇮🇳", source: "static_seed" },
    { date: `${year}-08-25`, name: "Milad un-Nabi (Id-E-Milad)", type: "festival", emoji: "🕌", source: "static_seed" },
    { date: `${year}-08-28`, name: "Raksha Bandhan", type: "festival", emoji: "👫", source: "static_seed" },
    { date: `${year}-09-04`, name: "Krishna Janmashtami", type: "festival", emoji: "👑", source: "static_seed" },
    { date: `${year}-09-14`, name: "Ganesh Chaturthi", type: "festival", emoji: "🐘", source: "static_seed" },
    { date: `${year}-10-02`, name: "Mahatma Gandhi Jayanti", type: "national", emoji: "🕊️", source: "static_seed" },
    { date: `${year}-10-19`, name: "Maha Navami", type: "festival", emoji: "🔱", source: "static_seed" },
    { date: `${year}-10-20`, name: "Dussehra (Vijayadashami)", type: "festival", emoji: "🏹", source: "static_seed" },
    { date: `${year}-10-29`, name: "Karwa Chauth", type: "festival", emoji: "🌕", source: "static_seed" },
    { date: `${year}-11-01`, name: "Kannada Rajyotsava", type: "state", emoji: "💛", source: "static_seed" },
    { date: `${year}-11-07`, name: "Naraka Chaturdashi", type: "festival", emoji: "🪔", source: "static_seed" },
    { date: `${year}-11-08`, name: "Diwali (Deepavali)", type: "festival", emoji: "🪔", source: "static_seed" },
    { date: `${year}-11-09`, name: "Govardhan Puja / Bhai Dooj", type: "festival", emoji: "👫", source: "static_seed" },
    { date: `${year}-11-15`, name: "Chhath Puja", type: "festival", emoji: "☀️", source: "static_seed" },
    { date: `${year}-11-24`, name: "Guru Nanak Jayanti", type: "festival", emoji: "🪯", source: "static_seed" },
    { date: `${year}-12-25`, name: "Christmas Day", type: "festival", emoji: "🎄", source: "static_seed" },
  ];
}

/**
 * Fetch configured public holidays dynamically for a given year.
 */
export async function fetchPublicHolidays(tenant: HolidayTenant, year: number, signal?: AbortSignal): Promise<DynamicHoliday[]> {
  const calendar = tenant.holidayCalendar;
  if (USE_MOCK_DATA) {
    const countryId = calendar?.countryId;
    const isIndianAddress = ["india", "bharat", "in"].includes((tenant.country || "").trim().toLowerCase());
    if ((countryId === "indian" || (!countryId && isIndianAddress)) && (calendar?.languageCode || "en") === "en" && year === 2026) {
      return getStaticIndianHolidays(year);
    }
    throw new Error("Demo holiday data is only available for the Indian 2026 calendar.");
  }
  const cacheKey = getHolidayCacheKey(tenant, year);
  const generation = cacheGenerations.get(cacheKey) ?? 0;
  signal?.throwIfAborted();

  // 1. Check in-memory cache
  const memory = memoryCache.get(cacheKey);
  if (memory && Date.now() - memory.timestamp < CACHE_TTL_MS) {
    return memory.holidays;
  }

  // 2. Check localStorage cache
  try {
    const cachedItem = typeof window !== "undefined" ? localStorage.getItem(cacheKey) : null;
    if (cachedItem) {
      const parsed = JSON.parse(cachedItem);
      if (Date.now() - parsed.timestamp < CACHE_TTL_MS && Array.isArray(parsed.holidays)) {
        memoryCache.set(cacheKey, { timestamp: parsed.timestamp, holidays: parsed.holidays });
        return parsed.holidays;
      }
    }
  } catch {
    // Ignore localStorage errors
  }

  const data = await apiFetch<{ holidays: DynamicHoliday[] }>(`/calendar/holidays?year=${year}`, {
    headers: { "X-Tenant-ID": tenant.id, "X-Hospital-ID": tenant.id },
    ...(signal ? { signal } : {}),
  });
  signal?.throwIfAborted();
  if (!Array.isArray(data.holidays)) throw new Error("Invalid holiday data received from the server.");
  if ((cacheGenerations.get(cacheKey) ?? 0) === generation) saveCache(tenant, year, data.holidays);
  return data.holidays;
}

function saveCache(tenant: HolidayTenant, year: number, holidays: DynamicHoliday[]) {
  const cacheKey = getHolidayCacheKey(tenant, year);
  memoryCache.set(cacheKey, { timestamp: Date.now(), holidays });
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(
        cacheKey,
        JSON.stringify({
          timestamp: Date.now(),
          holidays,
        })
      );
    } catch {
      // Ignore storage quota
    }
  }

}

export function clearHolidayCache(tenant: HolidayTenant, year: number): void {
  const cacheKey = getHolidayCacheKey(tenant, year);
  cacheGenerations.set(cacheKey, (cacheGenerations.get(cacheKey) ?? 0) + 1);
  memoryCache.delete(cacheKey);
  if (typeof window !== "undefined") {
    try {
      localStorage.removeItem(cacheKey);
    } catch {
      // Ignore unavailable browser storage
    }
  }
}
