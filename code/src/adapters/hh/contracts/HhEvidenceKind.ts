export const HH_EVIDENCE_KINDS = [
  "source_resolution_evidence",
  "tab_identity_evidence",
  "url_evidence",
  "readiness_evidence",
  "scoped_dom_evidence",
  "search_card_evidence",
  "search_hydration_evidence",
  "pagination_evidence",
  "vacancy_identity_evidence",
  "ordinary_response_path_evidence",
  "response_form_snapshot_evidence",
  "resume_option_evidence",
  "native_test_control_evidence",
  "cover_letter_verification_evidence",
  "submit_control_evidence",
  "post_click_evidence",
  "blocker_evidence",
] as const;

export type HhEvidenceKind = (typeof HH_EVIDENCE_KINDS)[number];
