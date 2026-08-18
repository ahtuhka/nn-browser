import { routeOutcomeLabel } from "../../domain/ai/RouteOutcome";
import type { FitCapsulesList } from "../../domain/market/FitCapsulesList";
import { renderAuthorApprovedPrompt, type PromptRenderResult } from "../../prompts/renderPrompt";
import type { RuntimeState } from "../state/RuntimeState";
import { buildFitCapsulesList } from "./buildFitCapsulesList";

const SEARCH_DIAGNOSTICS_RELEVANT_SHARE_THRESHOLD_PERCENT = 10;

export async function renderMarketFinalAnalysisPrompt(state: RuntimeState): Promise<PromptRenderResult> {
  const list = state.marketIntelligenceState.fitCapsulesList ?? buildFitCapsulesList(state);
  return renderAuthorApprovedPrompt("market.final_market_analysis", {
    fit_capsules_list: formatFitCapsulesListForPrompt(list),
  });
}

export function renderMarketProfileVsMarketPrompt(state: RuntimeState): Promise<PromptRenderResult> {
  const list = state.marketIntelligenceState.fitCapsulesList ?? buildFitCapsulesList(state);
  return renderAuthorApprovedPrompt("market.profile_vs_market", {
    candidate_profile_snippet: formatCandidateProfileForMarketPrompt(state),
    fit_capsules_route_summary: formatFitCapsuleRouteSummary(list),
  });
}

export function formatFitCapsulesListForPrompt(list: FitCapsulesList): string {
  if (!list.items.length) return `${formatFitCapsuleRouteSummary(list)}\n\nNo Fit Capsules were accepted in this session.`;
  const items = list.items.map((item, index) => [
    `FIT_CAPSULE_ITEM ${index + 1}`,
    `VACANCY_ID: ${item.vacancyId}`,
    `SOURCE_REF: ${item.sourceRef ?? "unknown"}`,
    `ROUTE: ${item.fitCapsule.routeLabel ?? (item.route ? routeOutcomeLabel(item.route) : "unknown")}`,
    `ROLE: ${item.fitCapsule.role ?? "unknown"}`,
    `MATCH: ${item.fitCapsule.match ?? "unknown"}`,
    `MISMATCH: ${item.fitCapsule.mismatch ?? "unknown"}`,
    `SALARY: ${item.fitCapsule.salary ?? "не указана"}`,
    item.fitCapsule.diagnostic ? `DIAGNOSTIC: ${item.fitCapsule.diagnostic}` : "",
    "FIT_CAPSULE_ITEM_END",
  ].filter(Boolean).join("\n")).join("\n\n");
  return `${formatFitCapsuleRouteSummary(list)}\n\n${items}`;
}

function formatFitCapsuleRouteSummary(list: FitCapsulesList): string {
  const good = list.items.filter((item) => item.route === "ROUTE_GOOD" || item.fitCapsule.routeLabel === "вакансия хорошая").length;
  const meh = list.items.filter((item) => item.route === "ROUTE_MEH" || item.fitCapsule.routeLabel === "вакансия средненькая").length;
  const bad = list.items.filter((item) => item.route === "ROUTE_BAD" || item.fitCapsule.routeLabel === "вакансия плохая").length;
  const relevant = good + meh;
  const relevantPercent = list.items.length > 0 ? relevant / list.items.length * 100 : 0;
  const searchRelevanceMode = list.items.length === 0
    ? "no_data"
    : relevantPercent < SEARCH_DIAGNOSTICS_RELEVANT_SHARE_THRESHOLD_PERCENT
      ? "search_diagnostics_first"
      : "market_analysis_first";
  return [
    "FIT_CAPSULE_ROUTE_SUMMARY",
    `TOTAL: ${list.items.length}`,
    `GOOD: ${good}`,
    `MEH: ${meh}`,
    `BAD: ${bad}`,
    `GOOD_OR_MEH: ${relevant}`,
    `GOOD_OR_MEH_PERCENT: ${formatPercent(relevantPercent)}`,
    `SEARCH_RELEVANCE_MODE: ${searchRelevanceMode}`,
    "FIT_CAPSULE_ROUTE_SUMMARY_END",
  ].join("\n");
}

function formatPercent(value: number): string {
  return `${Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1)}%`;
}

function formatCandidateProfileForMarketPrompt({ sessionSnapshot }: RuntimeState): string {
  const p = sessionSnapshot?.candidateProfile;
  return p
    ? [
      `searchStrategy: ${p.searchStrategy}`,
      `marketOffer: ${p.marketOffer}`,
      `desiredPrice: ${p.desiredPrice}`,
      `stopFactors: ${p.stopFactors}`,
      `contacts: ${p.contacts}`,
    ].filter((line) => line.split(": ")[1]?.trim()).join("\n")
    : "unknown";
}
