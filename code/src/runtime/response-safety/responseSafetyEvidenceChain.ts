import type { RuntimeState } from "../state/RuntimeState";
import type { ResponseGateRecord } from "./ResponseGateRecord";
import type { ResponseOutcomeLedgerRecord } from "./ResponseOutcomeLedgerRecord";
import type { VirtualMutationPlan } from "./VirtualMutationPlan";
import type { SubmitEvidenceRecord } from "./SubmitEvidenceRecord";
import { buildResponsePreflightGateRecord } from "./buildResponsePreflightGateRecord";
import { buildSubmitEvidenceGateRecord } from "./SubmitEvidencePolicy";
import { decideSubmitAuthorization } from "./decideSubmitAuthorization";
import type { HhPacingEvidence } from "../hh-response-pacing";
import type { ResponseSafetyGateEvidence } from "./submitGateChecklist";

export type ResponseSafetyEvidenceChain = {
  responseGateRecord: ResponseGateRecord;
  responseOutcomeLedgerRecord: ResponseOutcomeLedgerRecord;
};

export function buildResponseSafetyEvidenceChain(input: {
  state: RuntimeState;
  checkedAt: string;
  scope?: "response_flow_preflight" | "final_submit";
  plan?: VirtualMutationPlan;
  submitEvidenceRecord?: SubmitEvidenceRecord;
  pacingEvidence?: HhPacingEvidence;
  evidence?: ResponseSafetyGateEvidence;
}): ResponseSafetyEvidenceChain {
  const scope = input.scope ?? "final_submit";
  const responsePreflightGateRecord = input.evidence?.responsePreflightGateRecord ?? buildResponsePreflightGateRecord({ state: input.state, checkedAt: input.checkedAt, plan: input.plan, pacingEvidence: input.pacingEvidence });
  const evidence = { ...input.evidence, responsePreflightGateRecord };
  const responseGateRecord = decideSubmitAuthorization(input.state, input.checkedAt, input.plan, input.pacingEvidence, evidence, scope);
  const submitEvidenceGateRecord = input.submitEvidenceRecord
    ? buildSubmitEvidenceGateRecord({ sessionId: input.state.sessionId, checkedAt: input.checkedAt, record: input.submitEvidenceRecord, expectedVacancyId: input.plan?.vacancyId ?? input.state.currentVacancy?.vacancyId })
    : undefined;
  const allowed = responseGateRecord.allowed && (!submitEvidenceGateRecord || submitEvidenceGateRecord.passed);
  const finalReasonCode = !responsePreflightGateRecord.passed
    ? responsePreflightGateRecord.reasonCodes[0] ?? responseGateRecord.finalReasonCode
    : submitEvidenceGateRecord && !submitEvidenceGateRecord.passed
      ? submitEvidenceGateRecord.reasonCodes[0] ?? responseGateRecord.finalReasonCode
      : responseGateRecord.finalReasonCode;
  const vacancyId = input.plan?.vacancyId ?? input.state.currentVacancy?.vacancyId ?? "unknown_vacancy";
  const terminalOutcome = !input.submitEvidenceRecord
    ? allowed ? "planned_only" : "blocked_by_safety"
    : allowed ? "sent_confirmed"
    : input.submitEvidenceRecord.clickConfidence === "none" ? "blocked_by_safety" : "ambiguous_after_click";
  const responseOutcomeLedgerRecord: ResponseOutcomeLedgerRecord = {
    responseOutcomeLedgerRecordId: `response_outcome_ledger_${input.state.sessionId}_${vacancyId}_${Date.parse(input.checkedAt) || 0}`,
    sessionId: input.state.sessionId,
    vacancyId,
    recordedAt: input.checkedAt,
    terminalOutcome,
    anomalyClass: terminalOutcome === "ambiguous_after_click" ? "submit_uncertainty" : "none",
    conservativeLimitAccounting: Boolean(input.submitEvidenceRecord?.conservativeLimitAccounting),
    manualImpossibleReasonCode: terminalOutcome === "blocked_by_safety" ? finalReasonCode : undefined,
    evidenceRefs: [
      ...responsePreflightGateRecord.evidenceRefs,
      ...(input.plan?.supportingEvidenceRefs ?? []),
      ...(submitEvidenceGateRecord?.confirmationRecheckEvidenceRefs ?? []),
    ],
  };
  return {
    responseGateRecord: {
      ...responseGateRecord,
      allowed,
      responsePreflightGateRecord,
      submitEvidenceGateRecord,
      responseOutcomeLedgerRecord,
      finalReasonCode,
    },
    responseOutcomeLedgerRecord,
  };
}
