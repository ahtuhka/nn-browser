import type { HhResumeUsabilityState } from "./HhResumeUsabilityState";

export const HH_RESUME_UPKEEP_STATES = ["raise_available", "cooldown", "not_available", "unknown"] as const;
export type HhResumeUpkeepState = (typeof HH_RESUME_UPKEEP_STATES)[number];

export type HhResumeOption = {
  resumeId: string | null;
  title: string | null;
  url: string | null;
  usabilityState: HhResumeUsabilityState;
  upkeepState: HhResumeUpkeepState;
  diagnostics: string[];
  evidenceRefs: string[];
};
