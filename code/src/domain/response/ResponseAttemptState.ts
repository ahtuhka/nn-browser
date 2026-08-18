export const RESPONSE_ATTEMPT_STATES = [
  "needs_preflight",
  "preflight_blocked",
  "opening_response_path",
  "reading_response_surface",
  "selecting_resume",
  "filling_letter",
  "reading_native_test",
  "answering_native_test",
  "filling_native_test",
  "ready_for_submit",
  "submitting",
  "confirming",
  "followup_letter_attachment",
  "sent_confirmed",
  "sent_confirmed_without_letter",
  "manual_response",
  "impossible",
  "submit_recheck_pending",
  "local_error_before_submit",
  "local_error_after_submit",
] as const;

export type ResponseAttemptState = (typeof RESPONSE_ATTEMPT_STATES)[number];
