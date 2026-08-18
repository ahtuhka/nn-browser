export type ResumePolicyMode = "semantic_best_fit" | "single_selected_resume" | "ab_test_rotation";
export type SemanticFallbackPolicy = "allow_semantic_substitution" | "strict_semantic_resume_only";

export type ResumePolicySnapshot = {
  resumePolicySnapshotId: string;
  resumeUsageMode: ResumePolicyMode;
  selectedResumeIds: string[];
  selectedResumes?: { id: string; title: string }[];
  ignoredResumeIds: string[];
  semanticDefaultResumeId: string | null;
  semanticFallbackPolicy: SemanticFallbackPolicy;
  instructionForSemanticResumeChoice: string;
  capturedAt: string;
};
