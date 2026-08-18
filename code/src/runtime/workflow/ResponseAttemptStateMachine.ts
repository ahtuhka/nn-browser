import type { ResponseAttemptState } from "../../domain/response/ResponseAttemptState";

export type ResponseAttemptTransitionEvent =
  | "preflight_needed"
  | "preflight_blocked"
  | "open_response_path"
  | "read_response_surface"
  | "select_resume"
  | "fill_letter"
  | "read_native_test"
  | "answer_native_test"
  | "fill_native_test"
  | "ready_for_submit"
  | "submit"
  | "confirm"
  | "attach_followup_letter"
  | "sent_confirmed"
  | "sent_confirmed_without_letter"
  | "manual_response"
  | "impossible"
  | "submit_recheck_pending"
  | "local_error_before_submit"
  | "local_error_after_submit";

export function transitionResponseAttemptState(
  current: ResponseAttemptState | undefined,
  event: ResponseAttemptTransitionEvent,
): ResponseAttemptState {
  switch (event) {
    case "preflight_needed": return "needs_preflight";
    case "preflight_blocked": return "preflight_blocked";
    case "open_response_path": return "opening_response_path";
    case "read_response_surface": return "reading_response_surface";
    case "select_resume": return "selecting_resume";
    case "fill_letter": return "filling_letter";
    case "read_native_test": return "reading_native_test";
    case "answer_native_test": return "answering_native_test";
    case "fill_native_test": return "filling_native_test";
    case "ready_for_submit": return "ready_for_submit";
    case "submit": return "submitting";
    case "confirm": return "confirming";
    case "attach_followup_letter": return "followup_letter_attachment";
    case "sent_confirmed": return "sent_confirmed";
    case "sent_confirmed_without_letter": return "sent_confirmed_without_letter";
    case "manual_response": return "manual_response";
    case "impossible": return "impossible";
    case "submit_recheck_pending": return "submit_recheck_pending";
    case "local_error_before_submit": return "local_error_before_submit";
    case "local_error_after_submit": return "local_error_after_submit";
    default: return current ?? "needs_preflight";
  }
}
