import type { SessionState } from "../../domain/session/SessionState";

export type SessionTransitionEvent =
  | "start_requested"
  | "start_blocked"
  | "resume_requested"
  | "pause_requested"
  | "restart_requested"
  | "collection_started"
  | "processing_started"
  | "schedule_wait_needed"
  | "limit_wait_needed"
  | "network_wait_needed"
  | "provider_unavailable"
  | "provider_blocker"
  | "hh_blocker"
  | "workspace_blocker"
  | "permission_blocker"
  | "blocker_parked"
  | "completed_clean"
  | "completed_with_unresolved_items"
  | "failed_with_unresolved_action";

export function transitionSessionState(current: SessionState, event: SessionTransitionEvent): SessionState {
  if (event === "pause_requested") return "paused_by_user";
  if (event === "restart_requested") return "restarted_by_user";

  switch (event) {
    case "start_requested":
      if (current === "paused_by_user" || current === "planned" || current === "restarted_by_user") return "collecting";
      return current;
    case "resume_requested":
      if (current === "paused_by_user" || current === "planned" || current === "restarted_by_user") return "collecting";
      if (
        current === "scheduled_wait"
        || current === "limit_wait"
        || current === "network_wait"
        || current === "provider_unavailable_wait"
        || current === "provider_blocked"
        || current === "hh_blocked"
        || current === "workspace_blocked"
        || current === "permission_blocked"
        || current === "parked_by_blocker"
        || current === "failed_with_unresolved_action"
      ) return "processing";
      return current;
    case "start_blocked":
      return "start_blocked";
    case "collection_started":
      return "collecting";
    case "processing_started":
      return "processing";
    case "schedule_wait_needed":
      return "scheduled_wait";
    case "limit_wait_needed":
      return "limit_wait";
    case "network_wait_needed":
      return "network_wait";
    case "provider_unavailable":
      return "provider_unavailable_wait";
    case "provider_blocker":
      return "provider_blocked";
    case "hh_blocker":
      return "hh_blocked";
    case "workspace_blocker":
      return "workspace_blocked";
    case "permission_blocker":
      return "permission_blocked";
    case "blocker_parked":
      return "parked_by_blocker";
    case "completed_clean":
      return "done";
    case "completed_with_unresolved_items":
      return "done_with_unresolved_items";
    case "failed_with_unresolved_action":
      return "failed_with_unresolved_action";
  }
}
