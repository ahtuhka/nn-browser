export type SubmitClickConfidence = "none" | "likely" | "known";

export type SubmitEvidenceKind = "direct_confirmation" | "post_click_applied_state" | "explicit_submit_error" | "unresolved";

export type SubmitEvidenceRecord = {
  submitEvidenceRecordId: string;
  attemptId: string;
  vacancyId: string;
  canonicalUrl: string;
  attemptNumber: number;
  clickConfidence: SubmitClickConfidence;
  beforeSubmitSnapshotRef?: string;
  afterSubmitOrRecheckSnapshotRef?: string;
  evidenceKind: SubmitEvidenceKind;
  selectorEvidenceRefs: string[];
  textEvidenceRefs: string[];
  scopedExcludedControlDiagnostics: string[];
  clickTimestamp?: string;
  evidenceTimestamp?: string;
  conservativeLimitAccounting: boolean;
};
