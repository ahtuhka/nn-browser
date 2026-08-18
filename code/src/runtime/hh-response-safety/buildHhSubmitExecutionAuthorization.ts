import type { HhSubmitExecutionAuthorization } from "../../adapters/hh/contracts/HhCommandPayload";
import { isCanonicalHhVacancyUrl } from "../../adapters/hh/contracts/hhUrl";
import { evaluateRedGates } from "../acceptance/evaluateRedGates";
import { isAcceptedEvidenceRecord } from "../acceptance/acceptedEvidenceStates";
import { RED_GATE_CATALOG } from "../acceptance/redGateCatalog";
import { isResponseSubmitCapabilityReady } from "../capability/responseSubmitCapability";
import type { ResponseGateRecord } from "../response-safety/ResponseGateRecord";
import type { RuntimeState } from "../state/RuntimeState";

export function buildHhSubmitExecutionAuthorization(state: RuntimeState, gate: ResponseGateRecord, issuedAt: string): HhSubmitExecutionAuthorization {
  const authoritativeGate = state.responseSafetyLedger.responseGateRecords.find((record) => record.responseGateRecordId === gate.responseGateRecordId);
  const checkedGate = authoritativeGate ?? gate;
  const canonicalUrl = boundCanonicalVacancyUrl(state, checkedGate.vacancyId);
  const requiredRedGateIds = RED_GATE_CATALOG.filter((item) => item.requiredForCapabilities.includes("cap.response_submit.enabled")).map((item) => item.redGateId);
  const decisions = evaluateRedGates(state.acceptanceEvidenceIndex.records, issuedAt).filter((item) => requiredRedGateIds.includes(item.redGateId));
  const passedRedGateIds = decisions.filter((item) => item.passed).map((item) => item.redGateId);
  const passedRedGateIdSet = new Set(passedRedGateIds);
  const missingRequiredRedGateIds = requiredRedGateIds.filter((redGateId) => !passedRedGateIdSet.has(redGateId));
  const evidence = state.acceptanceEvidenceIndex.records.filter(isAcceptedEvidenceRecord);
  const reasonCodes = [
    checkedGate.allowed ? null : checkedGate.finalReasonCode,
    authoritativeGate ? null : "response_gate_not_authoritative",
    checkedGate.sessionId === state.sessionId && checkedGate.vacancyId === state.currentVacancy?.vacancyId ? null : "response_gate_binding_mismatch",
    canonicalUrl ? null : "canonical_vacancy_binding_invalid",
    Number.isFinite(Date.parse(checkedGate.checkedAt)) && Date.parse(checkedGate.checkedAt) <= Date.parse(issuedAt) ? null : "response_gate_timestamp_invalid",
    isResponseSubmitCapabilityReady(state) ? null : "cap_response_submit_not_enabled",
    missingRequiredRedGateIds.length === 0 ? null : "response_submit_red_gates_open",
    requiredResponseRecordsPassed(checkedGate) ? null : "response_safety_evidence_incomplete",
  ].filter((reason): reason is string => Boolean(reason));
  const refs = (proofSurface: string) => evidence.filter((item) => item.proofSurface === proofSurface).map((item) => item.evidenceId);
  return {
    authority: "capital_runtime",
    decision: reasonCodes.length ? "deny" : "allow",
    authorizationId: `hh_submit_authorization_${state.sessionId}_${checkedGate.vacancyId}_${Date.parse(issuedAt) || 0}`,
    sessionId: state.sessionId,
    vacancyId: checkedGate.vacancyId,
    canonicalUrl,
    responseGateRecordId: checkedGate.responseGateRecordId,
    responseFormSnapshotRef: checkedGate.submitControlGateRecord?.responseFormSnapshotRef ?? "",
    capabilityFlag: "cap.response_submit.enabled",
    requiredRedGateIds,
    passedRedGateIds,
    browserEvidenceRefs: refs("browser_ui_evidence"),
    liveSmokeEvidenceRefs: refs("live_smoke_evidence"),
    manualAccountEvidenceRefs: refs("manual_account_evidence"),
    issuedAt,
    reasonCodes,
  };
}

function boundCanonicalVacancyUrl(state: RuntimeState, vacancyId: string): string {
  const value = state.currentVacancy?.vacancyId === vacancyId ? state.currentVacancy.url : "";
  return isCanonicalHhVacancyUrl(value, vacancyId) ? value : "";
}

function requiredResponseRecordsPassed(gate: ResponseGateRecord): boolean {
  return [
    gate.responsePreflightGateRecord,
    gate.responseSurfaceGateRecord,
    gate.resumeResolutionGateRecord,
    gate.coverLetterGateRecord,
    gate.nativeTestGateRecord,
    gate.submitControlGateRecord,
  ].every((record) => record?.passed && record.sessionId === gate.sessionId && record.vacancyId === gate.vacancyId && Number.isFinite(Date.parse(record.checkedAt)) && Date.parse(record.checkedAt) <= Date.parse(gate.checkedAt)) &&
    Boolean(gate.submitControlGateRecord?.responseFormSnapshotRef) &&
    gate.gateDecisions.every((decision) => decision.decision === "allow") &&
    gate.responseOutcomeLedgerRecord?.terminalOutcome === "planned_only" &&
    !gate.submitEvidenceGateRecord;
}
