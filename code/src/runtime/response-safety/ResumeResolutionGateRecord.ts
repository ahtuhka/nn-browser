export type ResponseResumeOption = {
  responseResumeOptionId: string;
  visibleTitle?: string;
  visibleDetail?: string;
  selected: boolean;
  disabledOrUnusableEvidenceRefs: string[];
};

export type ResumeResolutionGateRecord = {
  resumeResolutionGateRecordId: string;
  sessionId: string;
  vacancyId: string;
  checkedAt: string;
  intendedResume: string | "semantic_default" | "single_selected_resume" | "ab_assigned_resume" | "unknown";
  visibleOptions: ResponseResumeOption[];
  actualResume: string | "none" | "unknown";
  substitutionAllowed: boolean;
  substitutionUsed: boolean;
  strictPolicyBlock: boolean;
  abAssignedResume?: string;
  abActualResume?: string;
  mismatchReason?: "intended_resume_unavailable_strict" | "resume_inventory_unusable" | "resume_blocked_by_moderator" | "resume_mismatch_blocker" | "unknown";
  passed: boolean;
  reasonCodes: string[];
  evidenceRefs: string[];
};
