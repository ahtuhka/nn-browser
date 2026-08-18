import type { SubmitClickConfidence, SubmitEvidenceKind } from "./SubmitEvidenceRecord";

export type SubmitEvidenceGateRecord = {
  submitEvidenceGateRecordId: string;
  sessionId: string;
  vacancyId: string;
  checkedAt: string;
  clickPhase: "before_click" | "submit_click_planned" | "submit_click_issued" | "submit_click_acknowledged" | "post_click_recheck";
  clickConfidence: SubmitClickConfidence;
  clickTimestamp?: string;
  confirmationRecheckEvidenceRefs: string[];
  evidenceTimestamp?: string;
  evidenceKind: SubmitEvidenceKind;
  explicitError?: string;
  alreadyAppliedAfterClickEvidenceRefs: string[];
  uncertaintyReason?: "evidence_window_expired" | "unresolved_after_recheck" | "adapter_lost_after_click" | "unknown";
  passed: boolean;
  reasonCodes: string[];
};
