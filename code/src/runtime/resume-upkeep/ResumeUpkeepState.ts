import type { ResumeUpkeepRunState } from "../../domain/resume-upkeep/ResumeUpkeepRunState";

export function createResumeUpkeepRunState(): ResumeUpkeepRunState {
  return {
    status: "not_started",
    raisedCount: 0,
    cooldownSkippedCount: 0,
    diagnosticCount: 0,
  };
}
