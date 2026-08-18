import type { RuntimeState } from "../state/RuntimeState";
import type { ResponseLedgerRecord } from "../ledgers/ResponseLedger";
import { buildHhResponseSubmissionHistory, checkHhResponseDailyLimit } from "../hh-response-pacing";
import type { RuntimeTruthAnalytics, RuntimeTruthLedgers, RuntimeTruthResponseSafety, RuntimeTruthResponses } from "./RuntimeTruthProjectionSections";
import { selectActiveTurboLaneRuntimes } from "../state/selectActiveTurboLanes";

export function sentResponseLedgerRecords(state: RuntimeState): ResponseLedgerRecord[] {
  return state.responseLedger.records.filter(
    (record) => (record.outcome === "sent_confirmed" || record.outcome === "sent_confirmed_without_letter") && hasPassedSubmitEvidenceGate(state, record),
  );
}

export function authoritativeRolling24hResponseCount(state: RuntimeState, projectionGeneratedAt: string): number {
  return checkHhResponseDailyLimit(buildHhResponseSubmissionHistory(state), projectionGeneratedAt, Number.MAX_SAFE_INTEGER).used;
}

function hasPassedSubmitEvidenceGate(state: RuntimeState, record: ResponseLedgerRecord): boolean {
  return state.responseSafetyLedger.responseGateRecords.some((gate) =>
    gate.responseGateRecordId === record.responseGateRecordId &&
    gate.vacancyId === record.vacancyId &&
    gate.submitEvidenceGateRecord?.passed === true,
  );
}

export function buildRuntimeTruthAnalytics(state: RuntimeState): RuntimeTruthAnalytics {
  const turboLanes = selectActiveTurboLaneRuntimes(state);
  const activeStates = turboLanes.length ? turboLanes : state.currentVacancy ? [state] : [];
  const fitCapsuleAvailability = state.marketIntelligenceState.fitCapsulesList?.items.length
    ?? state.hhVacancyTerminals.filter((record) => record.fitCapsule).length + activeStates.filter((runtime) => runtime.currentVacancy && runtime.stage1?.fitCapsule).length;
  const terminalRouteGoodCount = state.hhVacancyTerminals.filter((record) => record.route === "ROUTE_GOOD").length;
  const terminalRouteMehCount = state.hhVacancyTerminals.filter((record) => record.route === "ROUTE_MEH").length;
  const terminalRouteBadCount = state.hhVacancyTerminals.filter((record) => record.route === "ROUTE_BAD").length;
  const activeNonTerminal = activeStates.filter((runtime) => runtime.currentVacancy && !state.hhVacancyTerminals.some((record) => record.vacancyId === runtime.currentVacancy?.vacancyId));
  return {
    aiEligibleTotal: state.queue.length,
    currentAiEligibleIndex: activeNonTerminal.length ? Math.min(state.queue.length, state.hhVacancyTerminals.length + activeNonTerminal.length) : 0,
    completedAiProcessingCount: state.hhVacancyTerminals.length + activeNonTerminal.filter((runtime) => runtime.stage1).length,
    remainingAiEligibleCount: Math.max(0, state.queue.length - state.hhVacancyTerminals.length - activeNonTerminal.length),
    routeGoodCount: terminalRouteGoodCount + activeNonTerminal.filter((runtime) => runtime.stage1?.route === "ROUTE_GOOD").length,
    routeMehCount: terminalRouteMehCount + activeNonTerminal.filter((runtime) => runtime.stage1?.route === "ROUTE_MEH").length,
    routeBadCount: terminalRouteBadCount + activeNonTerminal.filter((runtime) => runtime.stage1?.route === "ROUTE_BAD").length,
    routeErrorCount: state.events.filter((event) => event.type === "RUNTIME_BLOCKED" && String(event.payload?.reason ?? "").includes("stage")).length,
    fitCapsuleAvailability,
    lettersReady: countSessionReadyLetters(state),
  };
}

function countSessionReadyLetters(state: RuntimeState): number {
  const vacancyIds = new Set<string>();
  for (const record of state.hhVacancyTerminals) {
    if (record.coverLetterText?.trim()) vacancyIds.add(record.vacancyId);
  }
  for (const action of state.plannedActions) {
    if (action.coverLetterText.trim()) vacancyIds.add(action.vacancyId);
  }
  const activeStates = selectActiveTurboLaneRuntimes(state);
  for (const runtime of activeStates.length ? activeStates : [state]) {
    if (runtime.currentVacancy?.vacancyId && runtime.coverLetterText?.trim()) vacancyIds.add(runtime.currentVacancy.vacancyId);
  }
  return vacancyIds.size;
}

export function buildRuntimeTruthResponses(state: RuntimeState, sentRecords = sentResponseLedgerRecords(state)): RuntimeTruthResponses {
  return {
    sentAutomaticTotal: sentRecords.length,
    sentClean: sentRecords.filter((record) => record.reasonCode === "sent_clean").length,
    sentWithNuance: sentRecords.filter((record) => record.reasonCode === "sent_with_nuance").length,
    sentWithoutLetterAnomaly: state.responseLedger.records.filter((record) => record.outcome === "sent_confirmed_without_letter" || record.reasonCode === "sent_confirmed_without_letter").length,
    manualQueue: state.responseLedger.records.filter((record) => record.outcome === "manual_response" || record.outcome === "manually_sendable").length,
    impossibleToSend: state.responseLedger.records.filter((record) => record.outcome === "impossible_to_send").length,
    alreadyApplied: countResponseOrTerminalVacancies(state, (record) => record.outcome === "already_applied" || record.reasonCode === "already_applied_preclick", "already_applied"),
    notSentByRule: state.responseLedger.records.filter((record) => record.outcome === "blocked_by_safety" || record.outcome === "blocked_by_mode" || record.outcome === "blocked_by_capability").length,
    localErrorBeforeSubmit: countResponseOrTerminalVacancies(state, (record) => record.outcome === "local_error_before_submit", "local_error_before_submit"),
    localErrorAfterSubmit: countResponseOrTerminalVacancies(state, (record) => record.outcome === "local_error_after_submit" || record.outcome === "ambiguous_after_click", "local_error_after_submit"),
  };
}

function countResponseOrTerminalVacancies(
  state: RuntimeState,
  responseMatches: (record: ResponseLedgerRecord) => boolean,
  terminalKind: "already_applied" | "local_error_before_submit" | "local_error_after_submit",
): number {
  const vacancyIds = new Set(state.responseLedger.records.filter(responseMatches).map((record) => record.vacancyId));
  for (const record of state.hhVacancyTerminals) if (record.terminalKind === terminalKind) vacancyIds.add(record.vacancyId);
  return vacancyIds.size;
}

export function buildRuntimeTruthLedgers(state: RuntimeState, rolling24hSentCount: number, sentRecords = sentResponseLedgerRecords(state)): RuntimeTruthLedgers {
  return {
    rolling24hSentCount,
    sessionSentCount: sentRecords.length,
    remainingRollingLimit: "unknown",
    remainingSessionLimit: "unknown",
    conservativeAmbiguousClickCount: state.responseLedger.records.filter((record) => record.conservativeAmbiguityCount).length,
  };
}

export function buildRuntimeTruthResponseSafety(state: RuntimeState): RuntimeTruthResponseSafety {
  const gateRecords = state.responseSafetyLedger.responseGateRecords;
  return {
    responseGateRecords: gateRecords.length,
    responsePreflightGateRecords: gateRecords.filter((record) => record.responsePreflightGateRecord).length,
    responseSurfaceGateRecords: gateRecords.filter((record) => record.responseSurfaceGateRecord).length,
    resumeResolutionGateRecords: gateRecords.filter((record) => record.resumeResolutionGateRecord).length,
    coverLetterGateRecords: gateRecords.filter((record) => record.coverLetterGateRecord).length,
    nativeTestGateRecords: gateRecords.filter((record) => record.nativeTestGateRecord).length,
    submitControlGateRecords: gateRecords.filter((record) => record.submitControlGateRecord).length,
    submitEvidenceGateRecords: gateRecords.filter((record) => record.submitEvidenceGateRecord).length,
    responseOutcomeLedgerRecords: state.responseSafetyLedger.responseOutcomeLedgerRecords.length,
    submitEvidenceRecords: state.responseSafetyLedger.submitEvidenceRecords.length,
    responseGateFailCount: gateRecords.filter((record) => !record.allowed).length,
    submitEvidenceUnresolvedCount: state.responseSafetyLedger.submitEvidenceRecords.filter((record) => record.evidenceKind === "unresolved").length,
    conservativeLimitAccountingCount: state.responseSafetyLedger.submitEvidenceRecords.filter((record) => record.conservativeLimitAccounting).length,
  };
}
