import type { HhResumeSelectionObservation } from "../../adapters/hh/page-recognition/response-fill/applyHhResumeSelection";
import type { ResumeResolutionGateRecord } from "../response-safety/ResumeResolutionGateRecord";

export function buildHhResumeSelectionEvidence(input: {
  sessionId: string;
  vacancyId: string;
  checkedAt: string;
  observation?: HhResumeSelectionObservation;
  substitutionAllowed: boolean;
  abAssignedResumeId?: string;
}): ResumeResolutionGateRecord {
  const observation = input.observation;
  const substitutionUsed = Boolean(observation && observation.actualResumeId !== observation.intendedResumeId);
  const actualOption = observation?.visibleOptions.find((option) => option.resumeId === observation.actualResumeId);
  const passed = Boolean(observation?.status === "verified" && observation.exactSelectionVerified && observation.actualResumeId && actualOption?.selected && !actualOption.disabled && (!substitutionUsed || input.substitutionAllowed));
  return {
    resumeResolutionGateRecordId: `hh_resume_resolution_gate_${input.sessionId}_${input.vacancyId}_${Date.parse(input.checkedAt) || 0}`,
    sessionId: input.sessionId, vacancyId: input.vacancyId, checkedAt: input.checkedAt,
    intendedResume: observation?.intendedResumeId ?? "unknown",
    visibleOptions: (observation?.visibleOptions ?? []).map((option) => ({
      responseResumeOptionId: option.resumeId ?? "unknown",
      visibleTitle: option.title ?? undefined,
      selected: option.selected,
      disabledOrUnusableEvidenceRefs: option.disabled ? option.evidenceRefs : [],
    })),
    actualResume: observation?.actualResumeId ?? "none",
    substitutionAllowed: input.substitutionAllowed,
    substitutionUsed,
    strictPolicyBlock: Boolean(observation && !input.substitutionAllowed && observation.status !== "verified"),
    abAssignedResume: input.abAssignedResumeId,
    abActualResume: input.abAssignedResumeId ? observation?.actualResumeId ?? undefined : undefined,
    mismatchReason: passed ? undefined : observation?.diagnostics.includes("resume_mismatch") ? "intended_resume_unavailable_strict" : "unknown",
    passed,
    reasonCodes: passed ? [] : [substitutionUsed && !input.substitutionAllowed ? "resume_substitution_not_allowed" : observation ? observation.diagnostics[0] ?? "resume_selection_not_verified" : "resume_selection_evidence_missing"],
    evidenceRefs: observation?.evidenceRefs ?? [],
  };
}
