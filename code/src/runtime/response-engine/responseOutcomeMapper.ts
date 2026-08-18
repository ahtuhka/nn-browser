import type { ResponseLedgerOutcome } from "../ledgers/ResponseLedger";

export type ResponseStatus = "sent" | "not_sent" | "already_applied" | "manual_response" | "pending" | "blocker" | "error";

export function mapResponseOutcomeToStatus(outcome: ResponseLedgerOutcome): ResponseStatus {
  switch (outcome) {
    case "sent_confirmed":
    case "sent_confirmed_without_letter":
      return "sent";
    case "already_applied":
      return "already_applied";
    case "manual_response":
    case "manually_sendable":
      return "manual_response";
    case "ambiguous_after_click":
    case "parked_global_blocker":
      return "blocker";
    case "planned_only":
      return "pending";
    case "blocked_by_mode":
    case "blocked_by_capability":
    case "blocked_by_safety":
    case "not_sent_by_rule":
    case "impossible_to_send":
      return "not_sent";
    case "local_error_before_submit":
    case "local_error_after_submit":
      return "error";
  }
}
