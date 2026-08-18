import type { VacancyUnitState } from "../../domain/vacancy/VacancyUnitState";

export type VacancyUnitTransitionEvent =
  | "candidate_discovered"
  | "duplicate_representative_selected"
  | "duplicate_skipped"
  | "duplicate_shared_letter_linked"
  | "local_filter_rejected"
  | "terminal_before_ai"
  | "queued_for_ai"
  | "ai_started"
  | "route_good"
  | "route_meh"
  | "route_bad"
  | "route_meh_excluded"
  | "letter_accepted"
  | "response_queued"
  | "response_started"
  | "sent_confirmed"
  | "sent_confirmed_without_letter"
  | "already_applied"
  | "manual_response"
  | "impossible_to_send"
  | "local_error_before_submit"
  | "local_error_after_submit";

export function transitionVacancyUnitState(current: VacancyUnitState | undefined, event: VacancyUnitTransitionEvent): VacancyUnitState {
  switch (event) {
    case "candidate_discovered": return "discovered";
    case "duplicate_representative_selected": return "duplicate_representative";
    case "duplicate_skipped": return "duplicate_skipped_by_policy";
    case "duplicate_shared_letter_linked": return "duplicate_shared_letter_member";
    case "local_filter_rejected": return "locally_filtered";
    case "terminal_before_ai": return "terminal_before_ai";
    case "queued_for_ai": return "queued_for_ai";
    case "ai_started": return "ai_processing";
    case "route_good": return "route_good";
    case "route_meh": return "route_meh";
    case "route_bad": return "route_bad";
    case "route_meh_excluded": return "route_meh_excluded";
    case "letter_accepted": return "letter_ready";
    case "response_queued": return "response_queued";
    case "response_started": return "response_in_progress";
    case "sent_confirmed": return "sent_confirmed";
    case "sent_confirmed_without_letter": return "sent_confirmed_without_letter";
    case "already_applied": return "already_applied";
    case "manual_response": return "manually_sendable";
    case "impossible_to_send": return "impossible_to_send";
    case "local_error_before_submit": return "local_error_before_submit";
    case "local_error_after_submit": return "local_error_after_submit";
    default: return current ?? "discovered";
  }
}
