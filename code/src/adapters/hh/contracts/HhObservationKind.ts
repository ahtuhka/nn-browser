export const HH_OBSERVATION_KINDS = [
  "current_context_observation",
  "source_state_observation",
  "search_page_observation",
  "search_pagination_observation",
  "vacancy_page_observation",
  "response_path_observation",
  "response_matrix_observation",
  "response_form_snapshot_observation",
  "resume_inventory_observation",
  "resume_upkeep_state_observation",
  "candidate_crm_observation",
  "candidate_crm_reply_observation",
  "native_test_observation",
  "blocker_state_observation",
  "response_action_observation",
  "post_click_evidence_observation",
] as const;

export type HhObservationKind = (typeof HH_OBSERVATION_KINDS)[number];
