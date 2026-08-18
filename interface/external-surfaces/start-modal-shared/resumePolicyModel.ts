export type ResumePolicyMode = "semantic_best_fit" | "single_selected_resume" | "ab_test_rotation"
export type SemanticFallbackPolicy = "allow_semantic_substitution" | "strict_semantic_resume_only"
export type ResumeBucketName = "primary" | "used" | "ignored"

export type ResumeCandidate = {
  id: string
  title: string
  visibilityWarning?: string
  unusableReason?: string
}

export type ResumeScanResult = ResumeCandidate[] | {
  resumes: ResumeCandidate[]
  warnings?: string[]
  blockerReason?: string
}

export type ResumePolicySnapshot<TMode extends ResumePolicyMode = ResumePolicyMode> = {
  resumeUsageMode: TMode
  selectedResumeIds: string[]
  selectedResumes?: Pick<ResumeCandidate, "id" | "title">[]
  ignoredResumeIds: string[]
  semanticDefaultResumeId: string | null
  semanticFallbackPolicy: SemanticFallbackPolicy
  instructionForSemanticResumeChoice: string
}
