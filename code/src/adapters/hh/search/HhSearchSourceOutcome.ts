import type { HhTerminality } from "../protocol/HhTerminality";

export const HH_SEARCH_SOURCE_OUTCOMES = [
  "completed_with_actionable",
  "completed_zero_actionable_non_apply_states",
  "completed_empty_results",
  "completed_no_new_after_dedupe",
  "completed_pagination_end",
  "local_source_unavailable",
  "global_blocker",
  "parser_drift_or_hydration_timeout",
] as const;

export type HhSearchSourceOutcome = (typeof HH_SEARCH_SOURCE_OUTCOMES)[number];

export function terminalityForHhSearchSourceOutcome(outcome: HhSearchSourceOutcome): HhTerminality {
  if (outcome === "global_blocker") return "terminal_park_session";
  if (outcome === "parser_drift_or_hydration_timeout") return "holding_manual_attention";
  return "terminal_continue_run";
}

export function isSuccessfulHhSearchSourceOutcome(outcome: HhSearchSourceOutcome): boolean {
  return outcome === "completed_with_actionable" ||
    outcome === "completed_zero_actionable_non_apply_states" ||
    outcome === "completed_empty_results" ||
    outcome === "completed_no_new_after_dedupe" ||
    outcome === "completed_pagination_end";
}
