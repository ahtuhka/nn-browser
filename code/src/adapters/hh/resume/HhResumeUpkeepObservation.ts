export type HhResumeUpkeepActionOutcome =
  | "raised"
  | "cooldown"
  | "not_available"
  | "service_control_ignored"
  | "not_found"
  | "blocked";

export type HhResumeUpkeepAction = {
  resumeId?: string;
  title?: string;
  outcome: HhResumeUpkeepActionOutcome;
  observedControlText?: string;
  evidenceRefs: string[];
};

export type HhResumeUpkeepObservation = {
  observationName: "resume_upkeep_completed" | "resume_upkeep_blocked";
  pageKind: "resume_inventory" | "auth_or_captcha";
  resumesSeen: number;
  raisedCount: number;
  cooldownSkippedCount: number;
  diagnosticCount: number;
  actions: HhResumeUpkeepAction[];
  diagnostics: string[];
  evidenceRefs: string[];
};
