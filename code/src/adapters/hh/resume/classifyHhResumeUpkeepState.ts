import type { HhResumeInventoryObservation } from "./HhResumeInventoryObservation";

export type HhResumeInventoryUpkeepState = "raise_available" | "cooldown_only" | "mixed" | "zero_resume_wizard" | "blocked_or_auth" | "unknown";

export function classifyHhResumeUpkeepState(observation: HhResumeInventoryObservation): HhResumeInventoryUpkeepState {
  if (observation.pageKind === "zero_resume_wizard") return "zero_resume_wizard";
  if (observation.pageKind === "auth_or_captcha") return "blocked_or_auth";
  const states = new Set(observation.resumeOptions.map((option) => option.upkeepState));
  if (states.has("raise_available") && states.has("cooldown")) return "mixed";
  if (states.has("raise_available")) return "raise_available";
  if (states.size === 1 && states.has("cooldown")) return "cooldown_only";
  return observation.resumeOptions.length ? "unknown" : "zero_resume_wizard";
}
