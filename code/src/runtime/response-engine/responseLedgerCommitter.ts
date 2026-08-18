import type { RuntimeState } from "../state/RuntimeState";
import type { ResponseLedgerOutcome, ResponseLedgerRecord } from "../ledgers/ResponseLedger";
import type { ResponseGateRecord } from "../response-safety/ResponseGateRecord";

export function buildBlockedBySafetyLedgerRecord(
  state: RuntimeState,
  gate: ResponseGateRecord,
  recordedAt: string,
): ResponseLedgerRecord {
  return {
    responseLedgerRecordId: `response_${state.sessionId}_${gate.vacancyId}_${recordedAt}`,
    sessionId: state.sessionId,
    vacancyId: gate.vacancyId,
    outcome: responseLedgerOutcomeForSafetyBlock(state, gate),
    recordedAt,
    countsTowardRolling24h: false,
    conservativeAmbiguityCount: false,
    evidenceRefs: [...gate.gateDecisions.flatMap((decision) => decision.evidenceRefs), ...(gate.responsePreflightGateRecord?.evidenceRefs ?? []), ...(gate.submitEvidenceGateRecord?.confirmationRecheckEvidenceRefs ?? [])],
    reasonCode: gate.finalReasonCode,
    responseGateRecordId: gate.responseGateRecordId,
    responseOutcomeLedgerRecordId: gate.responseOutcomeLedgerRecord?.responseOutcomeLedgerRecordId,
    submitEvidenceRecordId: gate.submitEvidenceGateRecord?.submitEvidenceGateRecordId,
    anomalyClass: gate.responseOutcomeLedgerRecord?.anomalyClass,
  };
}

function responseLedgerOutcomeForSafetyBlock(state: RuntimeState, gate: ResponseGateRecord): ResponseLedgerOutcome {
  if (gate.allowed) return "planned_only";
  return isManualFinishablePreSubmitBlock(state, gate) ? "manually_sendable" : "blocked_by_safety";
}

function isManualFinishablePreSubmitBlock(state: RuntimeState, gate: ResponseGateRecord): boolean {
  const path = state.currentVacancyObservation?.ordinaryResponsePath;
  if (path?.present !== true || path.vacancyIdMatches === false || path.scopedToMainActionZone === false) return false;
  return [
    "cap_response_submit_not_enabled",
    "virtual_mutation_plan_missing",
    "response_pacing_evidence_missing",
    "response_surface_evidence_gate_missing",
    "resume_resolution_evidence_gate_missing",
    "cover_letter_evidence_gate_missing",
    "native_test_evidence_gate_missing",
    "submit_control_evidence_gate_missing",
    "response_safety_evidence_incomplete",
    "response_submit_red_gates_open",
  ].includes(gate.finalReasonCode);
}
