import type { ResumeUpkeepSettings } from "../../domain/settings/ResumeUpkeepSettings";
import type { ResumeUpkeepRecord } from "../../domain/resume-upkeep/ResumeUpkeepRecord";
import type { PolicyGuardDecision } from "../contracts/PolicyGuardDecision";
import { allowGuard, denyGuard, parkGuard } from "../contracts/PolicyGuardDecision";

export function decideResumeUpkeepStart(input: {
  settings: ResumeUpkeepSettings;
  capabilityEnabled: boolean;
  hhBlocked: boolean;
  createdAt?: string;
}): PolicyGuardDecision {
  const createdAt = input.createdAt ?? new Date().toISOString();
  if (!input.settings.enabled) {
    return denyGuard("ResumeUpkeepGuard", "resume_upkeep_settings_disabled", createdAt);
  }
  if (!input.capabilityEnabled) {
    return denyGuard("ResumeUpkeepGuard", "cap.resume_upkeep.enabled_disabled", createdAt);
  }
  if (input.hhBlocked) {
    return parkGuard("ResumeUpkeepGuard", "resume_upkeep_hh_blocked", createdAt);
  }
  return { ...allowGuard("ResumeUpkeepGuard", createdAt), reasonCode: "resume_upkeep_allowed" };
}

export function buildResumeUpkeepRecord(input: {
  sessionId: string;
  resumeId?: string;
  outcome: ResumeUpkeepRecord["outcome"];
  observedControlText?: string;
  evidenceRefs?: string[];
  recordedAt: string;
}): ResumeUpkeepRecord {
  return {
    resumeUpkeepRecordId: `resume_upkeep_${input.sessionId}_${input.recordedAt}`,
    sessionId: input.sessionId,
    resumeId: input.resumeId,
    outcome: input.outcome,
    observedControlText: input.observedControlText,
    evidenceRefs: input.evidenceRefs ?? [],
    recordedAt: input.recordedAt,
  };
}
