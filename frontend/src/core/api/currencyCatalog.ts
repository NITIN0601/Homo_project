import { apiFetch } from "./client/httpClient";
import { USE_MOCK_DATA } from "../config";
import type { CurrencyInfo } from "../../shared/utils/currency";

export interface CurrencyCatalog {
  countries: { code: string; name: string; currencies: string[] }[];
  currencies: CurrencyInfo[];
  aliases: Record<string, string>;
}

export async function loadCurrencyCatalog(signal?: AbortSignal): Promise<CurrencyCatalog> {
  if (USE_MOCK_DATA) {
    const catalog = await import("../config/currencyCatalog.generated.json");
    return catalog.default;
  }
  return apiFetch<CurrencyCatalog>("/currency-options", { signal });
}

export function countryCurrency(catalog: CurrencyCatalog, country: string): CurrencyInfo | null {
  const value = country.trim().toLowerCase();
  const isoCode = catalog.aliases[value] || value.toUpperCase();
  const match = catalog.countries.find((item) =>
    item.code === isoCode);
  if (!match || match.currencies.length !== 1) return null;
  return catalog.currencies.find((item) => item.code === match.currencies[0]) ?? null;
}
