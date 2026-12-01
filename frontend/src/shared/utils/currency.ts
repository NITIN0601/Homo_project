export interface CurrencyInfo {
  code: string;
  symbol: string;
  name: string;
  locale: string;
  fractionDigits: number;
}

export function currencyAmountFitsPrecision(amount: number, fractionDigits: number): boolean {
  if (!Number.isFinite(amount)) return false;
  const [coefficient, exponent] = amount.toString().split("e");
  const decimalPlaces = Math.max(0, (coefficient.split(".")[1] || "").length - Number(exponent || 0));
  return decimalPlaces <= fractionDigits;
}

export function formatCurrency(
  amount: number,
  currencyCode = "INR",
  currencySymbol = "₹",
): string {
  if (!Number.isFinite(amount)) {
    return `${currencySymbol}0`;
  }
  const formatter = new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: currencyCode,
    minimumFractionDigits: 0,
  });
  return formatter.format(amount);
}
