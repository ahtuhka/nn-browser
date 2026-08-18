import {
  ROUTE_OUTCOMES,
  STAGE1_BUY_TAGS,
  STAGE1_LOAD_TAGS,
  STAGE1_PERK_TAGS,
  STAGE1_REASON_TAGS,
  STAGE1_STRING_TAGS,
  routeOutcomeLabel,
  type FitCapsule,
  type Stage1Diagnostic,
  type Stage1FactsBlock,
  type Stage1FitDetailBlock,
  type Stage1PayBlock,
  type Stage1RouteFitCapsule,
} from "../../domain/ai/RouteOutcome";
import {
  FIT_CONTRACT_MAX_TAG_LENGTH,
  FIT_CONTRACT_VERDICTS,
  fitContractMeasurementOf,
  type FitContractCheckResult,
  type FitContractStage1Detail,
  type SessionFitContract,
} from "../../domain/fit-contract/FitContract";

export type Stage1ParseResult =
  | { accepted: true; value: Stage1RouteFitCapsule }
  | { accepted: false; reason: string };

type BlockResult<T> = { value?: T; diagnostic?: Stage1Diagnostic };

const PAY_KEYS = ["BUY", "FLOOR", "TYPICAL", "DREAM", "CUR", "NET", "TRUST", "STRINGS", "PERKS", "EV"] as const;
const FACTS_KEYS = ["FORMAT", "BIZ", "SECTOR", "JOB", "SELLER", "LOAD", "EV"] as const;
const FIT_DETAIL_KEYS = ["REMOTE", "BASE_PAY", "NO_PURE_COMMISSION", "HALAL", "LEVERAGE", "ROLE_FEASIBLE", "WORKLOAD", "ODDS", "REASONS", "WHY"] as const;
const FIT_CAPSULE_KEYS = ["ROUTE", "ROLE", "MATCH", "MISMATCH", "SALARY", "CONTACTS"] as const;

export function parseStage1RouteFitCapsule(text: string, fitContract?: SessionFitContract): Stage1ParseResult {
  const normalizedText = normalizeStage1Text(text);
  const routePattern = new RegExp(`(?<![A-Z0-9_])(${ROUTE_OUTCOMES.join("|")})(?![A-Z0-9_])`, "g");
  const routeMatches = [...normalizedText.matchAll(routePattern)];
  if (routeMatches.length !== 1) return { accepted: false, reason: "expected_exactly_one_route_phrase" };
  const route = routeMatches[0][1] as Stage1RouteFitCapsule["route"];
  const pay = parsePayBlock(normalizedText);
  const facts = parseFactsBlock(normalizedText);
  const fitDetail = fitContract
    ? parseContractFitDetailBlock(normalizedText, fitContract)
    : parseFitDetailBlock(normalizedText);
  const diagnostics = [pay.diagnostic, facts.diagnostic, fitDetail.diagnostic].filter((value): value is Stage1Diagnostic => Boolean(value));
  if (blocksOutOfOrder(normalizedText, routeMatches[0].index ?? -1)) diagnostics.push("stage1_blocks_out_of_order");
  return {
    accepted: true,
    value: {
      route,
      fitCapsule: parseFitCapsule(normalizedText, route),
      ...(pay.value ? { pay: pay.value } : {}),
      ...(facts.value ? { facts: facts.value } : {}),
      ...(fitDetail.value
        ? fitContract
          ? { fitContractDetail: fitDetail.value as FitContractStage1Detail }
          : { fitDetail: fitDetail.value as Stage1FitDetailBlock }
        : {}),
      ...(diagnostics.length ? { diagnostics } : {}),
    },
  };
}

/*
  Наблюдение необязательно и никогда не отменяет вердикт: непрочитанное или
  испорченное просто отсутствует. Иначе кривое число стоило бы нам маршрута по
  вакансии — цена несоразмерна, наблюдение нужно только статистике.
*/
function observationFor(check: SessionFitContract["checks"][number], fields: Map<string, string>): Partial<FitContractCheckResult> {
  const slug = check.slug.toUpperCase();
  const measurement = fitContractMeasurementOf(check);
  if (measurement === "scale") {
    const band = check.bands?.find((candidate) => candidate.toLowerCase() === (fields.get(`${slug}_BAND`) ?? "").trim().toLowerCase());
    return band ? { band } : {};
  }
  if (measurement === "threshold") {
    const raw = (fields.get(`${slug}_VALUE`) ?? "").replace(/[\s_]/gu, "").replace(",", ".");
    const value = Number(raw);
    return raw && Number.isFinite(value) ? { value } : {};
  }
  if (measurement === "category") {
    const tag = (fields.get(`${slug}_TAG`) ?? "").trim();
    return tag && tag.toUpperCase() !== "UNKNOWN" && tag.length <= FIT_CONTRACT_MAX_TAG_LENGTH ? { tag } : {};
  }
  return {};
}

function parseContractFitDetailBlock(text: string, contract: SessionFitContract): BlockResult<FitContractStage1Detail> {
  const expectedKeys = [
    ...contract.checks.flatMap((check) => {
      const slug = check.slug.toUpperCase();
      const measurement = fitContractMeasurementOf(check);
      if (measurement === "scale") return [slug, `${slug}_BAND`];
      if (measurement === "threshold") return [slug, `${slug}_VALUE`];
      if (measurement === "category") return [slug, `${slug}_TAG`];
      return [slug];
    }),
    "ODDS",
    "WHY",
  ];
  return parseMachineBlock(text, "FIT_DETAIL", expectedKeys, (fields) => {
    const checks = contract.checks.flatMap((check) => {
      const verdict = enumValue(fields.get(check.slug.toUpperCase()), FIT_CONTRACT_VERDICTS);
      return verdict ? [{ slug: check.slug, kind: check.kind, verdict, ...observationFor(check, fields) }] : [];
    });
    const odds = enumValue(fields.get("ODDS"), ["HIGH", "MID", "LOW", "UNKNOWN"] as const);
    const why = truncatedText(fields.get("WHY"), 120);
    return checks.length === contract.checks.length && odds && why ? { checks, odds, why } : undefined;
  });
}

function parsePayBlock(text: string): BlockResult<Stage1PayBlock> {
  return parseMachineBlock(text, "PAY", PAY_KEYS, (fields) => {
    const buy = parseTags(fields.get("BUY"), STAGE1_BUY_TAGS, 1, 2, false);
    const floor = parseMoney(fields.get("FLOOR"));
    const typical = parseMoney(fields.get("TYPICAL"));
    const dream = parseMoney(fields.get("DREAM"));
    const currency = nullableText(fields.get("CUR"), 3);
    const net = parseNullableBoolean(fields.get("NET"));
    const trust = enumValue(fields.get("TRUST"), ["OPEN", "VAGUE", "HYPE"] as const);
    const strings = parseTags(fields.get("STRINGS"), STAGE1_STRING_TAGS, 0, 3, true);
    const perks = parsePerks(fields.get("PERKS"));
    const evidence = nullableTruncatedText(fields.get("EV"), 120);
    if (!buy || floor === undefined || typical === undefined || dream === undefined
      || currency === undefined || (currency !== null && !/^[A-Z]{3}$/.test(currency))
      || net === undefined || !trust || !strings || !perks || evidence === undefined) return undefined;
    return { buy, floor, typical, dream, currency, net, trust, strings, perks, evidence };
  });
}

function parseFactsBlock(text: string): BlockResult<Stage1FactsBlock> {
  return parseMachineBlock(text, "FACTS", FACTS_KEYS, (fields) => {
    const format = enumValue(fields.get("FORMAT"), ["REMOTE", "HYBRID", "ONSITE", "FIELD", "CHOICE", "UNSTATED"] as const);
    const business = enumValue(fields.get("BIZ"), ["B2B", "B2C", "B2B2C", "GOV", "MIXED", "UNSTATED"] as const);
    const sector = nullableTruncatedText(fields.get("SECTOR"), 50);
    const job = nullableTruncatedText(fields.get("JOB"), 60);
    const seller = enumValue(fields.get("SELLER"), ["PRODUCT", "SERVICE", "AGENCY", "LOCAL_SMB", "PLATFORM", "UNSTATED"] as const);
    const load = parseTags(fields.get("LOAD"), STAGE1_LOAD_TAGS, 0, 3, true);
    const evidence = nullableTruncatedText(fields.get("EV"), 120);
    if (!format || !business || sector === undefined || job === undefined || !seller || !load || evidence === undefined) return undefined;
    return { format, business, sector, job, seller, load, evidence };
  });
}

function parseFitDetailBlock(text: string): BlockResult<Stage1FitDetailBlock> {
  return parseMachineBlock(text, "FIT_DETAIL", FIT_DETAIL_KEYS, (fields) => {
    const remote = enumValue(fields.get("REMOTE"), ["PASS", "FAIL", "UNKNOWN", "NA"] as const);
    const basePay = enumValue(fields.get("BASE_PAY"), ["PASS", "LOW", "FAIL", "UNKNOWN"] as const);
    const noPureCommission = enumValue(fields.get("NO_PURE_COMMISSION"), ["PASS", "FAIL", "UNKNOWN"] as const);
    const halal = enumValue(fields.get("HALAL"), ["PASS", "FAIL"] as const);
    const leverage = enumValue(fields.get("LEVERAGE"), ["PASS", "WEAK", "FAIL"] as const);
    const roleFeasible = enumValue(fields.get("ROLE_FEASIBLE"), ["PASS", "FAIL"] as const);
    const workload = enumValue(fields.get("WORKLOAD"), ["PASS", "FAIL", "UNKNOWN"] as const);
    const odds = enumValue(fields.get("ODDS"), ["HIGH", "MID", "LOW", "UNKNOWN"] as const);
    const reasons = parseTags(fields.get("REASONS"), STAGE1_REASON_TAGS, 1, 4, false);
    const why = truncatedText(fields.get("WHY"), 120);
    if (!remote || !basePay || !noPureCommission || !halal || !leverage || !roleFeasible || !workload || !odds || !reasons || !why) return undefined;
    return { remote, basePay, noPureCommission, halal, leverage, roleFeasible, workload, odds, reasons, why };
  });
}

function parseMachineBlock<T>(
  text: string,
  name: "PAY" | "FACTS" | "FIT_DETAIL",
  expectedKeys: readonly string[],
  parse: (fields: Map<string, string>) => T | undefined,
): BlockResult<T> {
  const startMarker = `${name}_START`;
  const endMarker = `${name}_END`;
  const starts = indexesOf(text, startMarker);
  const ends = indexesOf(text, endMarker);
  const prefix = name.toLowerCase();
  if (starts.length === 0 && ends.length === 0) return { diagnostic: `${prefix}_block_missing` as Stage1Diagnostic };
  if (starts.length !== 1 || ends.length !== 1 || ends[0] <= starts[0]) return { diagnostic: `${prefix}_block_malformed` as Stage1Diagnostic };
  const fields = parseStrictFields(text.slice(starts[0] + startMarker.length, ends[0]), expectedKeys);
  if (!fields) return { diagnostic: `${prefix}_block_malformed` as Stage1Diagnostic };
  const value = parse(fields);
  return value ? { value } : { diagnostic: `${prefix}_block_invalid` as Stage1Diagnostic };
}

function parseStrictFields(block: string, expectedKeys: readonly string[]): Map<string, string> | undefined {
  const fields = new Map<string, string>();
  for (const rawLine of block.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^([A-Z0-9_]+):\s*(.*)$/.exec(line);
    if (!match || !expectedKeys.includes(match[1]) || fields.has(match[1])) return undefined;
    fields.set(match[1], match[2].trim());
  }
  return fields.size === expectedKeys.length ? fields : undefined;
}

function parseMoney(value: string | undefined): number | null | undefined {
  if (value === "null") return null;
  if (!value || value.includes("-")) return undefined;
  const normalized = value.replace(/[\s\u00a0\u202f.,'’_₽$€£¥₴₸₹]/g, "");
  if (!/^\d+$/.test(normalized)) return undefined;
  const parsed = Number(normalized);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

function parseNullableBoolean(value: string | undefined): boolean | null | undefined {
  if (value === "null") return null;
  if (value === "true") return true;
  if (value === "false") return false;
  return undefined;
}

function parseTags<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  minimum: number,
  maximum: number,
  allowEmpty: boolean,
): T[] | undefined {
  if (value === "-") return allowEmpty ? [] : undefined;
  if (!value) return undefined;
  const tags = value.split(",").map((tag) => tag.trim());
  if (tags.length < minimum || tags.length > maximum || new Set(tags).size !== tags.length) return undefined;
  return tags.every((tag): tag is T => allowed.includes(tag as T)) ? tags : undefined;
}

function parsePerks(value: string | undefined): Stage1PayBlock["perks"] | undefined {
  if (value === "-") return [];
  if (!value) return undefined;
  const items = value.split(";").map((item) => item.trim());
  if (items.length > 6) return undefined;
  const perks: Stage1PayBlock["perks"] = [];
  for (const item of items) {
    const separator = item.indexOf("=");
    if (separator <= 0) return undefined;
    const tag = item.slice(0, separator).trim();
    const text = item.slice(separator + 1).trim();
    if (!STAGE1_PERK_TAGS.includes(tag as Stage1PayBlock["perks"][number]["tag"]) || !text) return undefined;
    perks.push({ tag: tag as Stage1PayBlock["perks"][number]["tag"], text: text.slice(0, 240) });
  }
  return perks;
}

function enumValue<T extends string>(value: string | undefined, allowed: readonly T[]): T | undefined {
  return value && allowed.includes(value as T) ? value as T : undefined;
}

function nullableText(value: string | undefined, maximum: number): string | null | undefined {
  if (value === "null") return null;
  return boundedText(value, maximum);
}

function nullableTruncatedText(value: string | undefined, maximum: number): string | null | undefined {
  return value === "null" ? null : truncatedText(value, maximum);
}

function boundedText(value: string | undefined, maximum: number): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length <= maximum ? trimmed : undefined;
}

function truncatedText(value: string | undefined, maximum: number): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, maximum) : undefined;
}

function indexesOf(text: string, marker: string): number[] {
  return [...text.matchAll(new RegExp(`(?<![A-Z0-9_])${marker}(?![A-Z0-9_])`, "g"))].map((match) => match.index ?? -1);
}

function blocksOutOfOrder(text: string, routeIndex: number): boolean {
  const markers = ["PAY_START", "PAY_END", "FACTS_START", "FACTS_END", "FIT_DETAIL_START", "FIT_DETAIL_END"];
  const positions = markers.map((marker) => indexesOf(text, marker));
  if (positions.some((matches) => matches.length !== 1)) return false;
  const ordered = positions.map(([position]) => position);
  const capsuleStart = text.indexOf("FIT_CAPSULE_START");
  return ordered.some((position, index) => index > 0 && position <= ordered[index - 1])
    || routeIndex <= ordered.at(-1)!
    || (capsuleStart >= 0 && capsuleStart <= routeIndex);
}

function parseFitCapsule(text: string, route: Stage1RouteFitCapsule["route"]): FitCapsule | undefined {
  const starts = indexesOf(text, "FIT_CAPSULE_START");
  const ends = indexesOf(text, "FIT_CAPSULE_END");
  const canonicalRouteLabel = routeOutcomeLabel(route);
  if (starts.length === 0 && ends.length === 0) return { routeLabel: canonicalRouteLabel, diagnostic: "fit_capsule_missing" };
  if (starts.length !== 1 || ends.length !== 1 || ends[0] <= starts[0]) return { routeLabel: canonicalRouteLabel, diagnostic: "fit_capsule_malformed" };

  const fields = parseFitCapsuleFields(normalizeFitCapsuleBlock(text.slice(starts[0] + "FIT_CAPSULE_START".length, ends[0])));
  const capsule: FitCapsule = {
    routeLabel: canonicalRouteLabel,
    role: fields.get("ROLE"),
    match: fields.get("MATCH"),
    mismatch: fields.get("MISMATCH"),
    salary: fields.get("SALARY"),
    directCompanyRepresentativeContacts: fields.get("CONTACTS"),
  };
  return isCompleteFitCapsule(capsule) ? capsule : { ...capsule, diagnostic: "fit_capsule_malformed" };
}

function normalizeStage1Text(text: string): string {
  return text.replace(/\r\n?/g, "\n")
    .replace(/^\s*```[^\n]*$/gm, "")
    .replace(/(ROUTE_(?:GOOD|MEH|BAD))(?=FIT_CAPSULE_START)/g, "$1\n")
    .replace(/(FIT_CAPSULE_START)(?=[A-Z_]+:)/g, "$1\n")
    .replace(/\s*(FIT_CAPSULE_END)/g, "\n$1");
}

function normalizeFitCapsuleBlock(block: string): string {
  return FIT_CAPSULE_KEYS.reduce((value, key) => value.replace(new RegExp(`(^|\\s+)(${key}:)`, "g"), "\n$2"), block);
}

function parseFitCapsuleFields(block: string): Map<string, string> {
  const fields = new Map<string, string>();
  let currentKey: string | null = null;
  for (const rawLine of block.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const header = /^([A-Z_]+):\s*(.*)$/.exec(line);
    if (header && FIT_CAPSULE_KEYS.includes(header[1] as (typeof FIT_CAPSULE_KEYS)[number])) {
      currentKey = header[1];
      fields.set(currentKey, [fields.get(currentKey), header[2].trim()].filter(Boolean).join("\n").trim());
    } else if (currentKey) {
      fields.set(currentKey, [fields.get(currentKey), line].filter(Boolean).join("\n").trim());
    }
  }
  return fields;
}

function isCompleteFitCapsule(capsule: FitCapsule): boolean {
  return Boolean(capsule.role && capsule.match && capsule.mismatch && capsule.salary);
}
