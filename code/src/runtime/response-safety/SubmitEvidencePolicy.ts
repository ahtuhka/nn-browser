import type { SubmitEvidenceGateRecord } from "./SubmitEvidenceGateRecord";
import type { SubmitEvidenceRecord } from "./SubmitEvidenceRecord";

export const POST_CLICK_APPLIED_STATE_EVIDENCE_WINDOW_SECONDS = 60;

export type SubmitEvidencePolicyDecision = {
  accepted: boolean;
  reasonCode: string;
  countsConservativelyAgainstLimits: boolean;
};

export function decideSubmitEvidencePolicy(record: SubmitEvidenceRecord): SubmitEvidencePolicyDecision {
  if (record.evidenceKind === "explicit_submit_error") {
    return { accepted: false, reasonCode: "explicit_submit_error", countsConservativelyAgainstLimits: record.clickConfidence !== "none" && record.conservativeLimitAccounting };
  }
  if (record.evidenceKind === "direct_confirmation" || record.evidenceKind === "post_click_applied_state") {
    if (record.clickConfidence === "none") {
      return { accepted: false, reasonCode: "post_click_applied_state_without_click_confidence", countsConservativelyAgainstLimits: false };
    }
    if (!record.clickTimestamp || !record.evidenceTimestamp) {
      return { accepted: false, reasonCode: "post_click_applied_state_missing_timestamp_pair", countsConservativelyAgainstLimits: record.conservativeLimitAccounting };
    }
    const seconds = (Date.parse(record.evidenceTimestamp) - Date.parse(record.clickTimestamp)) / 1000;
    return Number.isFinite(seconds) && seconds >= 0 && seconds <= POST_CLICK_APPLIED_STATE_EVIDENCE_WINDOW_SECONDS
      ? { accepted: true, reasonCode: record.evidenceKind === "direct_confirmation" ? "submit_direct_confirmation" : "post_click_applied_state_within_evidence_window", countsConservativelyAgainstLimits: false }
      : { accepted: false, reasonCode: "post_click_applied_state_evidence_window_expired", countsConservativelyAgainstLimits: record.conservativeLimitAccounting };
  }
  return { accepted: false, reasonCode: "submit_evidence_unresolved", countsConservativelyAgainstLimits: record.conservativeLimitAccounting };
}

export function buildSubmitEvidenceGateRecord(input: {
  sessionId: string;
  checkedAt: string;
  record: SubmitEvidenceRecord;
  expectedVacancyId?: string;
}): SubmitEvidenceGateRecord {
  const policy = decideSubmitEvidencePolicy(input.record);
  const bound = !input.expectedVacancyId || input.record.vacancyId === input.expectedVacancyId;
  const passed = policy.accepted && bound;
  return {
    submitEvidenceGateRecordId: `submit_evidence_gate_${input.sessionId}_${input.record.attemptId}_${Date.parse(input.checkedAt) || 0}`,
    sessionId: input.sessionId,
    vacancyId: input.record.vacancyId,
    checkedAt: input.checkedAt,
    clickPhase: input.record.clickConfidence === "none" ? "before_click" : "post_click_recheck",
    clickConfidence: input.record.clickConfidence,
    clickTimestamp: input.record.clickTimestamp,
    confirmationRecheckEvidenceRefs: [...input.record.selectorEvidenceRefs, ...input.record.textEvidenceRefs],
    evidenceTimestamp: input.record.evidenceTimestamp,
    evidenceKind: input.record.evidenceKind,
    explicitError: input.record.evidenceKind === "explicit_submit_error" ? policy.reasonCode : undefined,
    alreadyAppliedAfterClickEvidenceRefs: input.record.evidenceKind === "post_click_applied_state" ? input.record.textEvidenceRefs : [],
    uncertaintyReason: passed ? undefined : policy.reasonCode === "post_click_applied_state_evidence_window_expired" ? "evidence_window_expired" : policy.reasonCode === "submit_evidence_unresolved" ? "unresolved_after_recheck" : undefined,
    passed,
    reasonCodes: passed ? [] : [bound ? policy.reasonCode : "submit_evidence_vacancy_mismatch"],
  };
}
