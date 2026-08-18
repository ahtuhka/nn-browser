import type { HhPostClickEvidenceObservation } from "./HhPostClickEvidenceObservation";
import type { HhSubmitAttemptObservation } from "./HhSubmitAttemptObservation";

export type HhSubmitEvidenceKind = "direct_confirmation" | "post_click_applied_state" | "explicit_submit_error" | "unresolved";
export type HhClassifiedSubmitEvidence = {
  submitEvidenceRecordId: string;
  attemptId: string;
  vacancyId: string;
  canonicalUrl: string;
  attemptNumber: number;
  clickConfidence: HhSubmitAttemptObservation["clickConfidence"];
  beforeSubmitSnapshotRef?: string;
  afterSubmitOrRecheckSnapshotRef?: string;
  evidenceKind: HhSubmitEvidenceKind;
  selectorEvidenceRefs: string[];
  textEvidenceRefs: string[];
  scopedExcludedControlDiagnostics: string[];
  clickTimestamp?: string;
  evidenceTimestamp?: string;
  conservativeLimitAccounting: boolean;
};

export function classifyHhSubmitEvidence(attempt: HhSubmitAttemptObservation, observation: HhPostClickEvidenceObservation): HhClassifiedSubmitEvidence {
  const sameAttempt = attempt.attemptId === observation.attemptId && attempt.vacancyId === observation.vacancyId && attempt.canonicalUrl === observation.canonicalUrl;
  const clicked = attempt.clickConfidence !== "none" && (attempt.clickStatus === "issued" || attempt.clickStatus === "acknowledged");
  const evidenceKind: HhSubmitEvidenceKind = !sameAttempt || !observation.currentVacancyBinding || !clicked ? "unresolved"
    : observation.observationKind === "direct_confirmation_candidate" ? "direct_confirmation"
    : observation.observationKind === "post_click_applied_state_candidate" ? "post_click_applied_state"
    : observation.observationKind === "explicit_submit_error_candidate" ? "explicit_submit_error"
    : "unresolved";
  return {
    submitEvidenceRecordId: `hh_submit_evidence_${attempt.attemptId}_${Date.parse(observation.observedAt) || 0}`,
    attemptId: attempt.attemptId, vacancyId: attempt.vacancyId, canonicalUrl: attempt.canonicalUrl, attemptNumber: attempt.attemptNumber,
    clickConfidence: clicked ? attempt.clickConfidence : "none",
    beforeSubmitSnapshotRef: attempt.beforeSubmitSnapshotRef,
    afterSubmitOrRecheckSnapshotRef: observation.afterSubmitOrRecheckSnapshotRef,
    evidenceKind,
    selectorEvidenceRefs: observation.selectorEvidenceRefs,
    textEvidenceRefs: observation.textEvidenceRefs,
    scopedExcludedControlDiagnostics: observation.scopedExcludedControlDiagnostics,
    clickTimestamp: clicked ? attempt.clickTimestamp : undefined,
    evidenceTimestamp: observation.observedAt,
    conservativeLimitAccounting: clicked,
  };
}
