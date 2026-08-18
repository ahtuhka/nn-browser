export const ROUTE_OUTCOMES = ["ROUTE_GOOD", "ROUTE_MEH", "ROUTE_BAD"] as const;
export type RouteOutcome = (typeof ROUTE_OUTCOMES)[number];
export type RouteOutcomeLabel = "вакансия хорошая" | "вакансия средненькая" | "вакансия плохая";

export type FitCapsule = {
  routeLabel?: RouteOutcomeLabel;
  role?: string;
  match?: string;
  mismatch?: string;
  salary?: string;
  directCompanyRepresentativeContacts?: string;
  diagnostic?: string;
};

export const STAGE1_BUY_TAGS = ["TIME", "ROLE", "STANDBY", "UNITS", "WINS"] as const;
export const STAGE1_STRING_TAGS = ["BOSS", "TEAM", "CROWD", "TRAP", "FUTURE"] as const;
export const STAGE1_PERK_TAGS = ["SUB", "PORT", "TOOL", "PUSH"] as const;
export const STAGE1_LOAD_TAGS = ["TRACKING", "OVERTIME", "CALL_GRIND"] as const;
export const STAGE1_REASON_TAGS = [
  "NOT_REMOTE", "NO_BASE", "PAY_LOW", "HARAM", "LOW_LEVERAGE", "ALIEN_ROLE", "GRIND",
  "REMOTE_OK", "PAY_OK", "LEVERAGE_FIT", "SYSTEM_ROLE", "UPSIDE", "AI_FIT",
  "PAY_UNKNOWN", "FORMAT_UNKNOWN", "THIN_POSTING",
] as const;

export type Stage1PayBlock = {
  buy: Array<(typeof STAGE1_BUY_TAGS)[number]>;
  floor: number | null;
  typical: number | null;
  dream: number | null;
  currency: string | null;
  net: boolean | null;
  trust: "OPEN" | "VAGUE" | "HYPE";
  strings: Array<(typeof STAGE1_STRING_TAGS)[number]>;
  perks: Array<{ tag: (typeof STAGE1_PERK_TAGS)[number]; text: string }>;
  evidence: string | null;
};

export type Stage1FactsBlock = {
  format: "REMOTE" | "HYBRID" | "ONSITE" | "FIELD" | "CHOICE" | "UNSTATED";
  business: "B2B" | "B2C" | "B2B2C" | "GOV" | "MIXED" | "UNSTATED";
  sector: string | null;
  job: string | null;
  seller: "PRODUCT" | "SERVICE" | "AGENCY" | "LOCAL_SMB" | "PLATFORM" | "UNSTATED";
  load: Array<(typeof STAGE1_LOAD_TAGS)[number]>;
  evidence: string | null;
};

export type Stage1FitDetailBlock = {
  remote: "PASS" | "FAIL" | "UNKNOWN" | "NA";
  basePay: "PASS" | "LOW" | "FAIL" | "UNKNOWN";
  noPureCommission: "PASS" | "FAIL" | "UNKNOWN";
  halal: "PASS" | "FAIL";
  leverage: "PASS" | "WEAK" | "FAIL";
  roleFeasible: "PASS" | "FAIL";
  workload: "PASS" | "FAIL" | "UNKNOWN";
  odds: "HIGH" | "MID" | "LOW" | "UNKNOWN";
  reasons: Array<(typeof STAGE1_REASON_TAGS)[number]>;
  why: string;
};

export const STAGE1_DIAGNOSTICS = [
  "pay_block_missing", "pay_block_malformed", "pay_block_invalid",
  "facts_block_missing", "facts_block_malformed", "facts_block_invalid",
  "fit_detail_block_missing", "fit_detail_block_malformed", "fit_detail_block_invalid",
  "stage1_blocks_out_of_order",
  "pay_ev_not_in_vacancy_text", "facts_ev_not_in_vacancy_text",
  "route_checks_conflict",
] as const;
export type Stage1Diagnostic = (typeof STAGE1_DIAGNOSTICS)[number];

export type Stage1RouteFitCapsule = {
  route: RouteOutcome;
  fitCapsule?: FitCapsule;
  pay?: Stage1PayBlock;
  facts?: Stage1FactsBlock;
  fitDetail?: Stage1FitDetailBlock;
  fitContractDetail?: FitContractStage1Detail;
  derivedRoute?: RouteOutcome;
  diagnostics?: Stage1Diagnostic[];
  vacancyTextHash?: string;
};

export function routeOutcomeLabel(route: RouteOutcome): RouteOutcomeLabel {
  if (route === "ROUTE_GOOD") return "вакансия хорошая";
  if (route === "ROUTE_MEH") return "вакансия средненькая";
  return "вакансия плохая";
}
import type { FitContractStage1Detail } from "../fit-contract/FitContract";
