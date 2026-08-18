export type ResumeUpkeepSettings = {
  resumeUpkeepSettingsId: string;
  enabled: boolean;
  scope: "all" | "selected" | "explicit_resume_ids";
  explicitResumeIds: string[];
  maxClicksPerRun: number;
};
