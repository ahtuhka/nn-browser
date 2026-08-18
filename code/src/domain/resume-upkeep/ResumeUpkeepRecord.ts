export type ResumeUpkeepOutcome =
  | "resume_raised"
  | "cooldown_skipped"
  | "service_control_ignored"
  | "search_control_ignored"
  | "bot_control_ignored"
  | "resume_upkeep_diagnostic_recorded"
  | "resume_upkeep_blocked";

export type ResumeUpkeepRecord = {
  resumeUpkeepRecordId: string;
  sessionId: string;
  resumeId?: string;
  outcome: ResumeUpkeepOutcome;
  observedControlText?: string;
  evidenceRefs: string[];
  recordedAt: string;
};
