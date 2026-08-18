export const SESSION_STATES = [
  "planned",
  "start_blocked",
  "checking_resumes",
  "collecting",
  "processing",
  "scheduled_wait",
  "limit_wait",
  "network_wait",
  "provider_unavailable_wait",
  "provider_blocked",
  "hh_blocked",
  "workspace_blocked",
  "permission_blocked",
  "parked_by_blocker",
  "paused_by_user",
  "restarted_by_user",
  "done",
  "done_with_unresolved_items",
  "failed_with_unresolved_action",
] as const;

export type SessionState = (typeof SESSION_STATES)[number];
