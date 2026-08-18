import type { RuntimeState } from "../state/RuntimeState";
import type { PolicyGuardDecision } from "../contracts/PolicyGuardDecision";
import { allowGuard, denyGuard } from "../contracts/PolicyGuardDecision";

export function decideResponseEligibility(state: RuntimeState, createdAt: string): PolicyGuardDecision {
  if (state.mode !== "collect_plus_process_plus_respond") return denyGuard("response_eligibility", "mode_does_not_allow_response", createdAt);
  if (state.stage1?.route !== "ROUTE_GOOD") return denyGuard("response_eligibility", "route_not_eligible_for_response", createdAt);
  if (!state.coverLetterText?.trim()) return denyGuard("response_eligibility", "cover_letter_missing", createdAt);
  return allowGuard("response_eligibility", createdAt);
}
