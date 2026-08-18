import type { HhDiagnosticCode } from "../contracts/HhDiagnosticCode";

export type HhPostClickEvidenceObservation = {
  attemptId: string;
  vacancyId: string;
  canonicalUrl: string;
  observedAt: string;
  observationKind: "direct_confirmation_candidate" | "post_click_applied_state_candidate" | "explicit_submit_error_candidate" | "already_applied_before_click" | "unresolved";
  currentVacancyBinding: boolean;
  selectorEvidenceRefs: string[];
  textEvidenceRefs: string[];
  scopedExcludedControlDiagnostics: string[];
  afterSubmitOrRecheckSnapshotRef?: string;
  diagnostics: HhDiagnosticCode[];
};
