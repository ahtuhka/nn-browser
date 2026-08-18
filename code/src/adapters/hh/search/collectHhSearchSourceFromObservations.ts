import type { SourceInput } from "../../../domain/source/SourceInput";
import type { HhDiagnosticCode } from "../contracts/HhDiagnosticCode";
import { emptyHhSearchPaginationState } from "./HhSearchPaginationState";
import type { HhSearchPreviewRecord } from "./HhSearchPreviewRecord";
import { advanceHhSearchPaginationState } from "./advanceHhSearchPaginationState";
import type { HhSearchSourceOutcome } from "./HhSearchSourceOutcome";
import { terminalityForHhSearchSourceOutcome } from "./HhSearchSourceOutcome";
import type { HhSearchSourcePageObservation, HhSearchSourceState, HhSourceCollectionState } from "./HhSearchSourceState";

export function collectHhSearchSourceFromObservations(input: {
  sourceInput: SourceInput;
  startedAt: string;
  completedAt: string;
  pageObservations: HhSearchSourcePageObservation[];
  knownVacancyIdsBeforeSource?: readonly string[];
  forcedOutcome?: HhSearchSourceOutcome;
}): HhSearchSourceState {
  const diagnostics = new Set<HhDiagnosticCode>();
  let paginationState = emptyHhSearchPaginationState();
  const previewRecords: HhSearchPreviewRecord[] = [];

  for (const page of input.pageObservations) {
    page.diagnostics.forEach((code) => diagnostics.add(code));
    previewRecords.push(...page.previewRecords);
    paginationState = advanceHhSearchPaginationState({ current: paginationState, page });
    paginationState.diagnostics.forEach((code) => diagnostics.add(code));
  }

  const outcome = input.forcedOutcome ?? classifyHhSearchSourceOutcome({
    pages: input.pageObservations,
    previewRecords,
    knownVacancyIdsBeforeSource: input.knownVacancyIdsBeforeSource ?? [],
    diagnostics: [...diagnostics],
  });
  if (!paginationState.terminal && !input.forcedOutcome) diagnostics.add("pagination_incomplete");
  const effectiveOutcome = !paginationState.terminal && !input.forcedOutcome ? "parser_drift_or_hydration_timeout" : outcome;

  const terminalDiagnostics = new Set<HhDiagnosticCode>(diagnostics);
  diagnosticForOutcome(effectiveOutcome)?.forEach((code) => terminalDiagnostics.add(code));

  return {
    sourceInput: input.sourceInput,
    lifecycleState: "terminal",
    startedAt: input.startedAt,
    pageObservations: input.pageObservations,
    previewRecords,
    visitedNormalizedPageUrls: paginationState.visitedNormalizedPageUrls,
    terminalObservation: {
      outcome: effectiveOutcome,
      terminality: terminalityForHhSearchSourceOutcome(effectiveOutcome),
      diagnostics: [...terminalDiagnostics],
      completedAt: input.completedAt,
    },
    diagnostics: [...terminalDiagnostics],
  };
}

export function buildHhSourceCollectionState(sources: HhSearchSourceState[]): HhSourceCollectionState {
  const allSourcesTerminal = sources.every((source) => source.lifecycleState === "terminal" && source.terminalObservation !== null);
  const sessionParkingRequired = sources.some((source) => source.terminalObservation?.outcome === "global_blocker");
  const queueFreezeAllowed = allSourcesTerminal && !sessionParkingRequired &&
    sources.every((source) => source.terminalObservation?.outcome !== "parser_drift_or_hydration_timeout") &&
    sources.some((source) => source.terminalObservation?.outcome !== "local_source_unavailable");
  const diagnostics = [...new Set(sources.flatMap((source) => source.diagnostics))];
  return { sources, allSourcesTerminal, queueFreezeAllowed, sessionParkingRequired, diagnostics };
}

function classifyHhSearchSourceOutcome(input: {
  pages: HhSearchSourcePageObservation[];
  previewRecords: HhSearchPreviewRecord[];
  knownVacancyIdsBeforeSource: readonly string[];
  diagnostics: HhDiagnosticCode[];
}): HhSearchSourceOutcome {
  if (input.diagnostics.includes("global_blocker_candidate") || input.diagnostics.includes("captcha_candidate") || input.diagnostics.includes("global_login_candidate")) {
    return "global_blocker";
  }
  if (input.diagnostics.includes("local_source_unavailable")) return "local_source_unavailable";
  if (input.diagnostics.includes("hydration_timeout") || input.diagnostics.includes("pagination_loop_guard")) return "parser_drift_or_hydration_timeout";
  if (input.pages.length > 0 && input.pages.every((page) => page.reliableEmpty)) return "completed_empty_results";
  if (input.previewRecords.length === 0) return "completed_pagination_end";
  if (input.previewRecords.some((record) => record.queueAdmission === "ai_eligible")) {
    const known = new Set(input.knownVacancyIdsBeforeSource);
    const actionableRecords = input.previewRecords.filter((record) => record.queueAdmission === "ai_eligible");
    return actionableRecords.every((record) => known.has(record.vacancyId)) ? "completed_no_new_after_dedupe" : "completed_with_actionable";
  }
  return "completed_zero_actionable_non_apply_states";
}

function diagnosticForOutcome(outcome: HhSearchSourceOutcome): HhDiagnosticCode[] | null {
  if (outcome === "completed_empty_results") return ["search_empty_reliable"];
  if (outcome === "completed_zero_actionable_non_apply_states") return ["zero_actionable_non_apply_states"];
  if (outcome === "completed_no_new_after_dedupe") return ["completed_no_new_after_dedupe"];
  if (outcome === "parser_drift_or_hydration_timeout") return ["hydration_timeout"];
  return null;
}
