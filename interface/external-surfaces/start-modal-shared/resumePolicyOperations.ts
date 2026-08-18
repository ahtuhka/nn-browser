import type { ResumeBucketName, ResumeCandidate, ResumePolicyMode, ResumePolicySnapshot, ResumeScanResult } from "./resumePolicyModel"

export function normalizeResumeScanResult(result: ResumeScanResult) {
  const rawResumes = Array.isArray(result) ? result : result.resumes
  const warningsFromResult = Array.isArray(result) ? [] : (result.warnings ?? [])
  const warningsFromResumes = rawResumes.flatMap((resume) => (resume.visibilityWarning ? [`${resume.title}: ${resume.visibilityWarning}`] : []))
  const resumes = rawResumes.filter((resume) => !resume.unusableReason)
  const unusableWarnings = rawResumes.flatMap((resume) => (resume.unusableReason ? [`${resume.title}: ${resume.unusableReason}`] : []))
  return {
    resumes,
    warnings: [...warningsFromResult, ...warningsFromResumes, ...unusableWarnings],
    blockerReason: Array.isArray(result) ? undefined : result.blockerReason,
  }
}

export function createDefaultResumePolicy(resumes: ResumeCandidate[], defaultMultiMode: ResumePolicyMode): ResumePolicySnapshot | null {
  if (resumes.length === 0) return null
  if (resumes.length === 1) {
    return {
      resumeUsageMode: "single_selected_resume",
      selectedResumeIds: [resumes[0].id],
      selectedResumes: resumeSnapshots(resumes.slice(0, 1)),
      ignoredResumeIds: [],
      semanticDefaultResumeId: null,
      semanticFallbackPolicy: "allow_semantic_substitution",
      instructionForSemanticResumeChoice: "",
    }
  }
  const selected = defaultMultiMode === "single_selected_resume" ? resumes.slice(0, 1) : resumes.slice(0, 2)
  return {
    resumeUsageMode: defaultMultiMode,
    selectedResumeIds: selected.map((resume) => resume.id),
    selectedResumes: resumeSnapshots(selected),
    ignoredResumeIds: resumes.slice(selected.length).map((resume) => resume.id),
    semanticDefaultResumeId: defaultMultiMode === "semantic_best_fit" ? resumes[0].id : null,
    semanticFallbackPolicy: "allow_semantic_substitution",
    instructionForSemanticResumeChoice: "",
  }
}

export function canonicalizeResumePolicy(policy: ResumePolicySnapshot | null, resumes: ResumeCandidate[] | undefined, allowAbTest: boolean): ResumePolicySnapshot | null {
  if (!policy) return null
  if (policy.resumeUsageMode === "single_selected_resume" || policy.selectedResumeIds.length === 1) {
    return withSelectedResumeSnapshots({
      ...policy,
      resumeUsageMode: "single_selected_resume",
      selectedResumeIds: policy.selectedResumeIds.slice(0, 1),
      semanticDefaultResumeId: null,
      semanticFallbackPolicy: "allow_semantic_substitution",
      instructionForSemanticResumeChoice: "",
    }, resumes)
  }
  if (allowAbTest && policy.resumeUsageMode === "ab_test_rotation") {
    return withSelectedResumeSnapshots({
      ...policy,
      semanticDefaultResumeId: null,
      semanticFallbackPolicy: "allow_semantic_substitution",
      instructionForSemanticResumeChoice: "",
    }, resumes)
  }
  return withSelectedResumeSnapshots(policy, resumes)
}

export function setResumePolicyMode(policy: ResumePolicySnapshot, resumes: ResumeCandidate[], resumeUsageMode: ResumePolicyMode, allowAbTest: boolean): ResumePolicySnapshot {
  const allIds = resumes.map((resume) => resume.id)
  const first = policy.selectedResumeIds[0] ?? allIds[0] ?? null
  const selectedForMulti = policy.selectedResumeIds.length >= 2 ? policy.selectedResumeIds : allIds.slice(0, 2)
  if (resumeUsageMode === "single_selected_resume") {
    const selectedResumeIds = first ? [first] : []
    return canonicalizeResumePolicy({ ...policy, resumeUsageMode, selectedResumeIds, ignoredResumeIds: allIds.filter((id) => id !== first) }, resumes, allowAbTest)!
  }
  if (allowAbTest && resumeUsageMode === "ab_test_rotation") {
    return withSelectedResumeSnapshots({
      ...policy,
      resumeUsageMode,
      selectedResumeIds: selectedForMulti,
      ignoredResumeIds: allIds.filter((id) => !selectedForMulti.includes(id)),
      semanticDefaultResumeId: null,
      semanticFallbackPolicy: "allow_semantic_substitution",
      instructionForSemanticResumeChoice: "",
    }, resumes)
  }
  const semanticDefaultResumeId = policy.semanticDefaultResumeId && selectedForMulti.includes(policy.semanticDefaultResumeId) ? policy.semanticDefaultResumeId : (selectedForMulti[0] ?? null)
  return withSelectedResumeSnapshots({ ...policy, resumeUsageMode, selectedResumeIds: selectedForMulti, ignoredResumeIds: allIds.filter((id) => !selectedForMulti.includes(id)), semanticDefaultResumeId }, resumes)
}

export function resumeBucketFor(policy: ResumePolicySnapshot | null, resumeId: string): ResumeBucketName {
  if (!policy) return "used"
  if (policy.ignoredResumeIds.includes(resumeId)) return "ignored"
  if (policy.semanticDefaultResumeId === resumeId && policy.resumeUsageMode === "semantic_best_fit") return "primary"
  return "used"
}

export function moveResume(policy: ResumePolicySnapshot, resumes: ResumeCandidate[], resumeId: string, target: ResumeBucketName, allowAbTest: boolean): ResumePolicySnapshot {
  const allIds = resumes.map((resume) => resume.id)
  let ignored = new Set(policy.ignoredResumeIds)
  let selected = new Set(policy.selectedResumeIds)
  let primary = policy.semanticDefaultResumeId
  ignored.delete(resumeId)
  selected.delete(resumeId)
  if (primary === resumeId) primary = null
  if (target === "ignored") ignored.add(resumeId)
  else {
    selected.add(resumeId)
    if (target === "primary") primary = resumeId
  }
  if (policy.resumeUsageMode === "single_selected_resume") {
    const chosen = target === "ignored" ? allIds.find((id) => id !== resumeId && !ignored.has(id)) ?? null : resumeId
    selected = new Set(chosen ? [chosen] : [])
    ignored = new Set(allIds.filter((id) => id !== chosen))
    primary = null
  } else {
    if (!primary && policy.resumeUsageMode === "semantic_best_fit") primary = Array.from(selected)[0] ?? allIds.find((id) => !ignored.has(id)) ?? null
    selected = new Set(allIds.filter((id) => !ignored.has(id)))
  }
  return canonicalizeResumePolicy({ ...policy, selectedResumeIds: Array.from(selected), ignoredResumeIds: Array.from(ignored), semanticDefaultResumeId: primary }, resumes, allowAbTest)!
}

function withSelectedResumeSnapshots(policy: ResumePolicySnapshot, resumes?: ResumeCandidate[]): ResumePolicySnapshot {
  const byId = new Map([...(resumes ?? []), ...(policy.selectedResumes ?? [])].map((resume) => [resume.id, resume]))
  return { ...policy, selectedResumes: policy.selectedResumeIds.map((id) => byId.get(id)).filter((resume): resume is ResumeCandidate => Boolean(resume)).map((resume) => ({ id: resume.id, title: resume.title })) }
}

function resumeSnapshots(resumes: ResumeCandidate[]): ResumePolicySnapshot["selectedResumes"] {
  return resumes.map((resume) => ({ id: resume.id, title: resume.title }))
}
