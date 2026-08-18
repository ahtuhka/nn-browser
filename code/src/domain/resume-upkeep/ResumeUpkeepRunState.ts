export type ResumeUpkeepRunState = {
  status: "not_started" | "queued" | "processing" | "ready" | "failed" | "blocked";
  raisedCount: number;
  cooldownSkippedCount: number;
  diagnosticCount: number;
  lastRunAt?: string;
  failureReason?: string;
};
