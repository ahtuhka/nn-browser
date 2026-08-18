import {
  STAGE1_BUY_TAGS,
  STAGE1_DIAGNOSTICS,
  STAGE1_LOAD_TAGS,
  STAGE1_PERK_TAGS,
  STAGE1_REASON_TAGS,
  STAGE1_STRING_TAGS,
  type RouteOutcome,
  type Stage1Diagnostic,
  type Stage1FactsBlock,
  type Stage1FitDetailBlock,
  type Stage1PayBlock,
} from "./RouteOutcome";

export function sanitizeStage1PayBlock(value: unknown): Stage1PayBlock | undefined {
  const input = record(value);
  if (!input) return undefined;
  const buy = closedTags(input.buy, STAGE1_BUY_TAGS, 1, 2);
  const strings = closedTags(input.strings, STAGE1_STRING_TAGS, 0, 3);
  const perks = Array.isArray(input.perks) ? input.perks.flatMap((value) => {
    const perk = record(value);
    const tag = perk && typeof perk.tag === "string" && STAGE1_PERK_TAGS.includes(perk.tag as (typeof STAGE1_PERK_TAGS)[number])
      ? perk.tag as (typeof STAGE1_PERK_TAGS)[number] : undefined;
    const text = perk ? boundedText(perk.text, 240) : undefined;
    return tag && text ? [{ tag, text }] : [];
  }) : [];
  const floor = nullableNonnegativeInteger(input.floor);
  const typical = nullableNonnegativeInteger(input.typical);
  const dream = nullableNonnegativeInteger(input.dream);
  const currency = nullableText(input.currency, 3);
  const net = input.net === null || typeof input.net === "boolean" ? input.net : undefined;
  const trust = enumString(input.trust, ["OPEN", "VAGUE", "HYPE"] as const);
  const evidence = nullableTruncatedText(input.evidence, 120);
  if (!buy || !strings || !Array.isArray(input.perks) || perks.length !== input.perks.length || perks.length > 6
    || floor === undefined || typical === undefined || dream === undefined
    || currency === undefined || (currency !== null && !/^[A-Z]{3}$/u.test(currency))
    || net === undefined || !trust || evidence === undefined) return undefined;
  return { buy, floor, typical, dream, currency, net, trust, strings, perks, evidence };
}

export function sanitizeStage1FactsBlock(value: unknown): Stage1FactsBlock | undefined {
  const input = record(value);
  if (!input) return undefined;
  const format = enumString(input.format, ["REMOTE", "HYBRID", "ONSITE", "FIELD", "CHOICE", "UNSTATED"] as const);
  const business = enumString(input.business, ["B2B", "B2C", "B2B2C", "GOV", "MIXED", "UNSTATED"] as const);
  const seller = enumString(input.seller, ["PRODUCT", "SERVICE", "AGENCY", "LOCAL_SMB", "PLATFORM", "UNSTATED"] as const);
  const load = closedTags(input.load, STAGE1_LOAD_TAGS, 0, 3);
  const sector = nullableTruncatedText(input.sector, 50);
  const job = nullableTruncatedText(input.job, 60);
  const evidence = nullableTruncatedText(input.evidence, 120);
  return format && business && seller && load && sector !== undefined && job !== undefined && evidence !== undefined
    ? { format, business, sector, job, seller, load, evidence } : undefined;
}

export function sanitizeStage1FitDetailBlock(value: unknown): Stage1FitDetailBlock | undefined {
  const input = record(value);
  if (!input) return undefined;
  const remote = enumString(input.remote, ["PASS", "FAIL", "UNKNOWN", "NA"] as const);
  const basePay = enumString(input.basePay, ["PASS", "LOW", "FAIL", "UNKNOWN"] as const);
  const noPureCommission = enumString(input.noPureCommission, ["PASS", "FAIL", "UNKNOWN"] as const);
  const halal = enumString(input.halal, ["PASS", "FAIL"] as const);
  const leverage = enumString(input.leverage, ["PASS", "WEAK", "FAIL"] as const);
  const roleFeasible = enumString(input.roleFeasible, ["PASS", "FAIL"] as const);
  const workload = enumString(input.workload, ["PASS", "FAIL", "UNKNOWN"] as const);
  const odds = enumString(input.odds, ["HIGH", "MID", "LOW", "UNKNOWN"] as const);
  const reasons = closedTags(input.reasons, STAGE1_REASON_TAGS, 1, 4);
  const why = truncatedText(input.why, 120);
  return remote && basePay && noPureCommission && halal && leverage && roleFeasible && workload && odds && reasons && why
    ? { remote, basePay, noPureCommission, halal, leverage, roleFeasible, workload, odds, reasons, why } : undefined;
}

export function sanitizeStage1Diagnostics(value: unknown): Stage1Diagnostic[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const diagnostics = value.filter((item): item is Stage1Diagnostic =>
    typeof item === "string" && STAGE1_DIAGNOSTICS.includes(item as Stage1Diagnostic));
  return diagnostics.length === value.length ? [...new Set(diagnostics)] : undefined;
}

export function sanitizeStage1Route(value: unknown): RouteOutcome | undefined {
  return value === "ROUTE_GOOD" || value === "ROUTE_MEH" || value === "ROUTE_BAD" ? value : undefined;
}

function closedTags<T extends string>(value: unknown, allowed: readonly T[], minimum: number, maximum: number): T[] | undefined {
  if (!Array.isArray(value) || value.length < minimum || value.length > maximum) return undefined;
  const tags = value.filter((item): item is T => typeof item === "string" && allowed.includes(item as T));
  return tags.length === value.length && new Set(tags).size === tags.length ? tags : undefined;
}

function enumString<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === "string" && allowed.includes(value as T) ? value as T : undefined;
}

function nullableNonnegativeInteger(value: unknown): number | null | undefined {
  return value === null ? null : Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : undefined;
}

function nullableText(value: unknown, maximum: number): string | null | undefined {
  return value === null ? null : boundedText(value, maximum);
}

function nullableTruncatedText(value: unknown, maximum: number): string | null | undefined {
  return value === null ? null : truncatedText(value, maximum);
}

function boundedText(value: unknown, maximum: number): string | undefined {
  return typeof value === "string" && value.trim() && value.length <= maximum ? value.trim() : undefined;
}

function truncatedText(value: unknown, maximum: number): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, maximum) : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
