import type { CandidateProfileSnapshot, ProfileFieldKey } from "./candidateProfileModel"
import { profileFields } from "./candidateProfileFields"
import { buildKeywordRule, normalizeKeywordRule, validateEmployerRules } from "./filterRulesDraft"
import type { EmployerFilterRules, SavedFilterSettingsSnapshot } from "./filterSettingsModel"
import type { ResumeCandidate, ResumeScanResult } from "./resumePolicyModel"
import { createUploadedSourceSessionPlan, emptySourceImportDraft } from "./sourceImportDraft"
import type { SessionPlanDraft, SourceChoiceMode, SourceImportDraft } from "./sourceInputModel"

export type CommonStartModalState<TResumePolicy> = {
  stepIndex: number
  aiConsentAccepted: boolean
  sessionPlan: SessionPlanDraft | null
  currentContextStatus: "idle" | "inspecting" | "ready" | "failed"
  currentContextError: string | null
  sourceChoiceMode: SourceChoiceMode
  sourceImportDraft: SourceImportDraft
  sourceImportDetailsOpen: boolean
  activeProfileField: ProfileFieldKey
  profileDraft: Record<ProfileFieldKey, string>
  employerRules: EmployerFilterRules
  employerValidationErrors: string[]
  employerValidationVisible: boolean
  keywordDraft: string
  keywordDraftError: string
  unwantedKeywordRules: string[]
  scheduleWindowStartLocalTime: string
  scheduleWindowEndLocalTime: string
  resumeScanStatus: "idle" | "scanning" | "ready" | "failed"
  resumeScanError: string | null
  resumeScanWarnings: string[]
  resumes: ResumeCandidate[] | null
  resumePolicy: TResumePolicy | null
  finalAccepted: boolean
}

export type CommonStartModalAction<TResumePolicy> =
  | { type: "go"; delta: -1 | 1 }
  | { type: "set_step"; stepIndex: number }
  | { type: "set_ai_consent"; accepted: boolean }
  | { type: "current_context_scan_start" }
  | { type: "current_context_scan_success"; plan: SessionPlanDraft }
  | { type: "current_context_scan_failed"; error: string }
  | { type: "choose_current_context" }
  | { type: "choose_uploaded_table" }
  | { type: "set_source_draft"; draft: SourceImportDraft }
  | { type: "clear_uploaded_source" }
  | { type: "toggle_source_details" }
  | { type: "set_profile_field"; key: ProfileFieldKey; value: string }
  | { type: "set_active_profile_field"; key: ProfileFieldKey }
  | { type: "set_employer_rules"; rules: EmployerFilterRules; errors?: string[] }
  | { type: "validate_employer_rules" }
  | { type: "set_keyword_draft"; value: string }
  | { type: "add_keyword_rule" }
  | { type: "remove_keyword_rule"; rule: string }
  | { type: "set_schedule_start"; value: string }
  | { type: "set_schedule_end"; value: string }
  | { type: "resume_scan_start" }
  | { type: "resume_scan_success"; result: ResumeScanResult }
  | { type: "resume_scan_failed"; error: string }
  | { type: "set_resume_policy"; policy: TResumePolicy | null }
  | { type: "accept_final" }
  | { type: "reset_final" }

export const emptyEmployerRules: EmployerFilterRules = {
  mode: "all",
  employerIdRules: [],
  employerNameTokenRules: [],
  booleanQuery: "",
}

export function createCommonStartModalState<TResumePolicy>({
  candidateProfile,
  resumePolicy,
  savedFilterSettings,
  scheduleEnd,
  scheduleStart,
  sessionPlan,
}: {
  candidateProfile?: Partial<CandidateProfileSnapshot>
  resumePolicy: TResumePolicy | null
  savedFilterSettings?: Partial<SavedFilterSettingsSnapshot>
  scheduleEnd: string
  scheduleStart: string
  sessionPlan?: SessionPlanDraft | null
}): CommonStartModalState<TResumePolicy> {
  const initialSessionPlan = initialPlanReadyForUi(sessionPlan) ? sessionPlan ?? null : null
  const profileDraft = Object.fromEntries(profileFields.map((field) => [field.key, String(candidateProfile?.[field.key] ?? "")])) as Record<ProfileFieldKey, string>
  return {
    stepIndex: 0,
    aiConsentAccepted: false,
    sessionPlan: initialSessionPlan,
    currentContextStatus: initialSessionPlan?.launchKind === "current_context" ? "ready" : "idle",
    currentContextError: null,
    sourceChoiceMode: initialSessionPlan ? (initialSessionPlan.launchKind === "current_context" ? "current_context" : "uploaded_table") : null,
    sourceImportDraft: emptySourceImportDraft,
    sourceImportDetailsOpen: false,
    activeProfileField: "searchStrategy",
    profileDraft,
    employerRules: savedFilterSettings?.unwantedEmployerRules ?? emptyEmployerRules,
    employerValidationErrors: [],
    employerValidationVisible: false,
    keywordDraft: "",
    keywordDraftError: "",
    unwantedKeywordRules: savedFilterSettings?.unwantedKeywordRules ?? [],
    scheduleWindowStartLocalTime: normalizeTime(scheduleStart, "08:00"),
    scheduleWindowEndLocalTime: normalizeTime(scheduleEnd, "19:00"),
    resumeScanStatus: "idle",
    resumeScanError: null,
    resumeScanWarnings: [],
    resumes: null,
    resumePolicy,
    finalAccepted: false,
  }
}

export function reduceCommonStartModalAction<TResumePolicy, TState extends CommonStartModalState<TResumePolicy>>(
  state: TState,
  action: CommonStartModalAction<TResumePolicy>,
  policy: {
    canonicalizeResumePolicy: (value: TResumePolicy | null) => TResumePolicy | null
    createDefaultResumePolicy: (resumes: ResumeCandidate[]) => TResumePolicy | null
    currentContextAdapterMissing: string
    normalizeResumeScanResult: (result: ResumeScanResult) => { blockerReason?: string | null; resumes: ResumeCandidate[]; warnings: string[] }
    stepCount: number
  },
): TState {
  switch (action.type) {
    case "go":
      return { ...state, finalAccepted: action.delta < 0 ? false : state.finalAccepted, stepIndex: clamp(state.stepIndex + action.delta, 0, policy.stepCount - 1) }
    case "set_step":
      return { ...state, finalAccepted: action.stepIndex < state.stepIndex ? false : state.finalAccepted, stepIndex: clamp(action.stepIndex, 0, policy.stepCount - 1) }
    case "set_ai_consent": return { ...state, aiConsentAccepted: action.accepted }
    case "current_context_scan_start": return { ...state, sourceChoiceMode: "current_context", currentContextStatus: "inspecting", currentContextError: null, sourceImportDraft: emptySourceImportDraft, sourceImportDetailsOpen: false, sessionPlan: null }
    case "current_context_scan_success": return { ...state, sourceChoiceMode: "current_context", currentContextStatus: "ready", currentContextError: null, sourceImportDraft: emptySourceImportDraft, sourceImportDetailsOpen: false, sessionPlan: action.plan }
    case "current_context_scan_failed": return { ...state, sourceChoiceMode: "current_context", currentContextStatus: "failed", currentContextError: action.error, sessionPlan: null }
    case "choose_current_context": return { ...state, sourceChoiceMode: "current_context", currentContextStatus: "failed", currentContextError: policy.currentContextAdapterMissing, sourceImportDraft: emptySourceImportDraft, sourceImportDetailsOpen: false, sessionPlan: null }
    case "choose_uploaded_table": return { ...state, sourceChoiceMode: "uploaded_table", currentContextStatus: "idle", currentContextError: null, sessionPlan: state.sessionPlan?.launchKind === "current_context" ? null : state.sessionPlan }
    case "set_source_draft": return { ...state, sourceChoiceMode: "uploaded_table", currentContextStatus: "idle", currentContextError: null, sourceImportDraft: action.draft, sessionPlan: createUploadedSourceSessionPlan(action.draft) }
    case "clear_uploaded_source": return { ...state, sourceChoiceMode: null, sourceImportDraft: emptySourceImportDraft, sourceImportDetailsOpen: false, sessionPlan: null }
    case "toggle_source_details": return { ...state, sourceImportDetailsOpen: !state.sourceImportDetailsOpen }
    case "set_profile_field": return { ...state, profileDraft: { ...state.profileDraft, [action.key]: action.value } }
    case "set_active_profile_field": return { ...state, activeProfileField: action.key }
    case "set_employer_rules": return { ...state, employerRules: action.rules, employerValidationErrors: action.errors ?? (state.employerValidationVisible ? validateEmployerRules(action.rules) : []) }
    case "validate_employer_rules": return { ...state, employerValidationVisible: true, employerValidationErrors: validateEmployerRules(state.employerRules) }
    case "set_keyword_draft": return { ...state, keywordDraft: action.value, keywordDraftError: "" }
    case "add_keyword_rule": {
      const result = buildKeywordRule(state.keywordDraft)
      if (result.error) return { ...state, keywordDraftError: result.error }
      if (!result.rule) return state
      const normalized = normalizeKeywordRule(result.rule)
      const exists = state.unwantedKeywordRules.some((rule) => normalizeKeywordRule(rule) === normalized)
      return { ...state, keywordDraft: "", keywordDraftError: "", unwantedKeywordRules: exists ? state.unwantedKeywordRules : [...state.unwantedKeywordRules, result.rule] }
    }
    case "remove_keyword_rule": {
      const normalized = normalizeKeywordRule(action.rule)
      return { ...state, unwantedKeywordRules: state.unwantedKeywordRules.filter((rule) => normalizeKeywordRule(rule) !== normalized) }
    }
    case "set_schedule_start": return { ...state, scheduleWindowStartLocalTime: normalizeTime(action.value, state.scheduleWindowStartLocalTime) }
    case "set_schedule_end": return { ...state, scheduleWindowEndLocalTime: normalizeTime(action.value, state.scheduleWindowEndLocalTime) }
    case "resume_scan_start": return { ...state, resumeScanStatus: "scanning", resumeScanError: null, resumeScanWarnings: [], resumes: null, resumePolicy: null }
    case "resume_scan_success": {
      const normalized = policy.normalizeResumeScanResult(action.result)
      return { ...state, resumeScanStatus: normalized.blockerReason ? "failed" : "ready", resumeScanError: normalized.blockerReason ?? null, resumeScanWarnings: normalized.warnings, resumes: normalized.resumes, resumePolicy: policy.createDefaultResumePolicy(normalized.resumes) }
    }
    case "resume_scan_failed": return { ...state, resumeScanStatus: "failed", resumeScanError: action.error, resumeScanWarnings: [], resumes: null, resumePolicy: null }
    case "set_resume_policy": return { ...state, resumePolicy: policy.canonicalizeResumePolicy(action.policy) }
    case "accept_final": return { ...state, finalAccepted: true }
    case "reset_final": return { ...state, finalAccepted: false }
  }
}

function initialPlanReadyForUi(plan: SessionPlanDraft | null | undefined): boolean {
  if (!plan) return false
  if (plan.launchKind !== "current_context") return true
  return Boolean(plan.sourceResolutionBranch && plan.sources.some((source) => source.enabled && source.validationState === "valid"))
}

function normalizeTime(value: string, fallback: string) {
  const match = value.match(/^(\d{1,2}):(\d{2})$/)
  if (!match) return fallback
  return `${String(clamp(Number(match[1]), 0, 23)).padStart(2, "0")}:${String(clamp(Number(match[2]), 0, 59)).padStart(2, "0")}`
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}
