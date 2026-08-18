export type ParsedVacancySalary = {
  raw: string;
  minimum: number | null;
  maximum: number | null;
  currency: "RUB" | "USD" | "EUR" | "KZT" | "BYN" | "UNKNOWN";
  period: "month" | "year" | "hour" | "shift" | "unknown";
  gross: boolean | null;
  monthlyMinimum: number | null;
  monthlyMaximum: number | null;
  monthlyMidpoint: number | null;
  parserVersion: 1;
};

export function parseVacancySalary(value: string | null | undefined): ParsedVacancySalary | null {
  const raw = value?.trim();
  if (!raw || /^(?:не\s+указан[ао]?|нет|unknown)$/iu.test(raw)) return null;
  const numbers = [...raw.matchAll(/\d(?:[\d\s\u00a0.,]*\d)?/gu)]
    .map((match) => Number(match[0].replace(/[\s\u00a0]/gu, "").replace(/,(?=\d{3}\b)/gu, "")))
    .filter((number) => Number.isFinite(number) && number > 0)
    .slice(0, 2);
  if (!numbers.length) return null;
  const hasFrom = /(?:^|\s)(?:от|from)\s*\d/iu.test(raw);
  const hasTo = /(?:^|\s)(?:до|to|up\s+to)\s*\d/iu.test(raw);
  const minimum = numbers.length > 1 ? Math.min(...numbers) : hasTo && !hasFrom ? null : numbers[0];
  const maximum = numbers.length > 1 ? Math.max(...numbers) : hasFrom && !hasTo ? null : numbers[0];
  const currency = /(?:₽|руб|rur|rub)/iu.test(raw) ? "RUB"
    : /(?:\$|usd|долл)/iu.test(raw) ? "USD"
      : /(?:€|eur|евро)/iu.test(raw) ? "EUR"
        : /(?:₸|kzt|тенге)/iu.test(raw) ? "KZT"
          : /(?:byn|бел(?:орусск)?\.?\s*руб)/iu.test(raw) ? "BYN" : "UNKNOWN";
  const period = /(?:год|year|annum)/iu.test(raw) ? "year"
    : /(?:час|hour)/iu.test(raw) ? "hour"
      : /(?:смен|shift)/iu.test(raw) ? "shift"
        : /(?:месяц|month|мес\.?)/iu.test(raw) ? "month" : "unknown";
  const gross = /(?:до\s+вычета|gross|before\s+tax)/iu.test(raw) ? true
    : /(?:на\s+руки|net|after\s+tax)/iu.test(raw) ? false : null;
  const divisor = period === "year" ? 12 : period === "month" || period === "unknown" ? 1 : null;
  const monthlyMinimum = divisor && minimum !== null ? Math.round(minimum / divisor) : null;
  const monthlyMaximum = divisor && maximum !== null ? Math.round(maximum / divisor) : null;
  const monthlyMidpoint = monthlyMinimum !== null && monthlyMaximum !== null
    ? Math.round((monthlyMinimum + monthlyMaximum) / 2)
    : monthlyMinimum ?? monthlyMaximum;
  return { raw, minimum, maximum, currency, period, gross, monthlyMinimum, monthlyMaximum, monthlyMidpoint, parserVersion: 1 };
}
