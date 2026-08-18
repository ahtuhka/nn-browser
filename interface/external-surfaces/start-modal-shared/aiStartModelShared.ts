import type { CandidateProfileSnapshot } from "./candidateProfileModel"
import { profileFields } from "./candidateProfileFields"
import type { EmployerFilterRules, SavedFilterSettingsSnapshot } from "./filterSettingsModel"
import type { ResumeCandidate, ResumePolicyMode, ResumePolicySnapshot } from "./resumePolicyModel"
import type { CommonStartModalState } from "./startModalCommonModel"
import type { SessionPlanDraft } from "./sourceInputModel"

type StartStep = { id: string }

export type FinalSummaryParagraph = {
  label?: string
  text: string
  final?: boolean
}

export function selectAiStartCandidateProfile(state: CommonStartModalState<unknown>): CandidateProfileSnapshot {
  return {
    searchStrategy: state.profileDraft.searchStrategy,
    marketOffer: state.profileDraft.marketOffer,
    desiredPrice: state.profileDraft.desiredPrice,
    stopFactors: state.profileDraft.stopFactors,
    contacts: state.profileDraft.contacts,
    coverLetterStylePreferences: state.profileDraft.coverLetterStylePreferences.trim() || null,
  }
}

export function selectAiStartProfileReady(state: CommonStartModalState<unknown>) {
  return profileFields.filter((field) => field.required).every((field) => state.profileDraft[field.key].trim())
}

export function selectAiStartProfileCompletion(state: CommonStartModalState<unknown>) {
  const requiredFields = profileFields.filter((field) => field.required)
  const completed = requiredFields.filter((field) => state.profileDraft[field.key].trim()).length
  return {
    completed,
    total: requiredFields.length,
    percent: Math.round((completed / requiredFields.length) * 100),
  }
}

export function selectAiStartResumePolicyValid<TMode extends ResumePolicyMode>(
  state: CommonStartModalState<ResumePolicySnapshot<TMode>>,
  allowAbTest: boolean,
) {
  if (!state.resumes?.length) return false
  if (state.resumes.length === 1) return true
  if (!state.resumePolicy) return false
  if (state.resumePolicy.resumeUsageMode === "single_selected_resume") return state.resumePolicy.selectedResumeIds.length === 1
  if (allowAbTest && state.resumePolicy.resumeUsageMode === "ab_test_rotation") return state.resumePolicy.selectedResumeIds.length >= 2
  return Boolean(state.resumePolicy.semanticDefaultResumeId && state.resumePolicy.instructionForSemanticResumeChoice.trim().length >= 20)
}

export function selectAiStartCanGoNext(
  state: CommonStartModalState<unknown>,
  steps: StartStep[],
  resumePolicyValid: boolean,
) {
  const stepId = steps[state.stepIndex]?.id
  if (stepId === "final") return !state.finalAccepted

  return (
    stepId !== undefined &&
    (stepId !== "ai_consent" || state.aiConsentAccepted) &&
    (stepId !== "source" || Boolean(state.sessionPlan)) &&
    (stepId !== "profile" || selectAiStartProfileReady(state)) &&
    (stepId !== "resumes" || resumePolicyValid)
  )
}

export function selectAiStartNextLabel(state: CommonStartModalState<unknown>, steps: StartStep[], finalCtaLabel = "Запустить") {
  const stepId = steps[state.stepIndex]?.id
  if (stepId === "final") return state.finalAccepted ? "Запуск подтвержден" : finalCtaLabel
  if (stepId === "boundaries") return "К выбору резюме"
  return stepId === "resumes" && state.resumes && state.resumes.length > 1 ? "Финальная проверка и запуск" : "Далее"
}

export function buildAiStartFinalSummary<TMode extends ResumePolicyMode>({
  candidateProfile,
  deepSeekAccountLabels,
  deepSeekSpaceIds,
  finalNote = "Мы готовы к старту, начинаем по вашей команде.",
  policyParagraphs,
  resumePolicySnapshot,
  resumePurpose,
  resumes,
  savedFilterSettings,
  sessionPlan,
}: {
  candidateProfile: CandidateProfileSnapshot
  deepSeekAccountLabels: Readonly<Record<string, string>>
  deepSeekSpaceIds: string[]
  finalNote?: string
  policyParagraphs: FinalSummaryParagraph[]
  resumePolicySnapshot: ResumePolicySnapshot<TMode> | null
  resumePurpose: "cover_letter" | "response"
  resumes: ResumeCandidate[] | null
  savedFilterSettings: SavedFilterSettingsSnapshot
  sessionPlan: SessionPlanDraft | null
}): FinalSummaryParagraph[] {
  return [
    { label: "Источник", text: sourceSentence(sessionPlan) },
    ...(deepSeekSpaceIds.length ? [{ label: "DeepSeek", text: deepSeekSpaceIds.map((spaceId, index) => deepSeekAccountLabels[spaceId] ?? `Аккаунт ${index + 1}`).join(" → ") }] : []),
    { label: "Компании", text: employerFilterSummary(savedFilterSettings.unwantedEmployerRules) },
    { label: "Слова", text: keywordFilterSummary(savedFilterSettings.unwantedKeywordRules) },
    { label: "Профиль", text: profileSummary(candidateProfile) },
    ...policyParagraphs,
    { label: "Резюме", text: resumePolicySummary(resumePolicySnapshot, resumes, resumePurpose) },
    { text: finalNote, final: true },
  ]
}

function sourceSentence(plan: SessionPlanDraft | null) {
  if (!plan) return "источник вакансий еще не выбран."
  if (plan.launchKind === "current_context") {
    if (plan.sourceResolutionBranch === "fallback_open_search_tabs") return "берем вакансии из найденной вкладки поиска."
    if (plan.sourceResolutionBranch === "fallback_open_vacancy_tabs") return "берем одну вакансию из найденной вкладки с вакансией."
    return "берем вакансии из открытой страницы с вакансиями."
  }

  const fileName = plan.uploadedFileName ?? "загруженный файл"
  const { search, vacancy, validEnabled } = plan.validationSummary
  const sourceNoun = pluralRu(validEnabled, "источник", "источника", "источников")

  if (plan.launchKind === "uploaded_vacancy_table") return `берем вакансии из файла ${fileName}: ${validEnabled} ${sourceNoun}, все это прямые ссылки на вакансии.`
  if (plan.launchKind === "uploaded_search_table") return `берем вакансии из файла ${fileName}: ${search} ${pluralRu(search, "страница поиска", "страницы поиска", "страниц поиска")}.`
  return `берем вакансии из файла ${fileName}: ${vacancy} ${pluralRu(vacancy, "прямая вакансия", "прямые вакансии", "прямых вакансий")} и ${search} ${pluralRu(search, "страница поиска", "страницы поиска", "страниц поиска")}.`
}

function employerFilterSummary(rules: EmployerFilterRules) {
  if (rules.mode === "all") return "не фильтруем работодателей, рассматриваем все компании."
  if (rules.mode === "advanced") return rules.booleanQuery ? `фильтруем по точному условию: ${rules.booleanQuery}.` : "не фильтруем, потому что сложное правило пустое."

  const parts = [
    rules.employerNameTokenRules.length ? `по названию: ${compactList(rules.employerNameTokenRules)}` : "",
    rules.employerIdRules.length ? `по ID работодателя: ${compactList(rules.employerIdRules.map((id) => `id:${id}`))}` : "",
  ].filter(Boolean)

  return parts.length ? `фильтруем по списку запретов: ${parts.join("; ")}.` : "не фильтруем, потому что список исключений пуст."
}

function keywordFilterSummary(rules: string[]) {
  return rules.length ? `скрываем вакансии, если в превью или полном тексте встретится: ${compactList(rules)}.` : "не фильтруем слова в тексте вакансии."
}

function profileSummary(profile: CandidateProfileSnapshot) {
  return profile.coverLetterStylePreferences
    ? "вы описали свою ситуацию, предложение, цену, стоп-факторы, контакты и пожелания к стилю письма."
    : "вы описали свою ситуацию, предложение, цену, стоп-факторы и контакты. Отдельных пожеланий к стилю письма нет."
}

function resumePolicySummary<TMode extends ResumePolicyMode>(
  snapshot: ResumePolicySnapshot<TMode> | null,
  resumes: ResumeCandidate[] | null,
  purpose: "cover_letter" | "response",
) {
  const available = resumes ?? []
  if (!snapshot) {
    if (available.length === 1) return `используем единственное найденное резюме: ${available[0].title}.`
    return "политика резюме еще не подтверждена."
  }
  const titleById = (id: string | null) => available.find((resume) => resume.id === id)?.title ?? id ?? ""
  const selectedTitles = snapshot.selectedResumeIds.map(titleById).filter(Boolean)
  if (snapshot.resumeUsageMode === "single_selected_resume") {
    return purpose === "cover_letter"
      ? `готовим письма в контексте одного выбранного резюме: ${compactList(selectedTitles, "резюме не выбрано")}.`
      : `используем одно выбранное резюме: ${compactList(selectedTitles, "резюме не выбрано")}.`
  }
  if (snapshot.resumeUsageMode === "ab_test_rotation") return `чередуем выбранные резюме: ${compactList(selectedTitles, "резюме не выбраны")}.`

  const primary = titleById(snapshot.semanticDefaultResumeId)
  const fallback = snapshot.semanticFallbackPolicy === "strict_semantic_resume_only" ? "строго по смыслу, без замены" : "можно заменить, если иначе никак"
  const purposeSuffix = purpose === "cover_letter" ? " для письма" : ""
  return `ИИ выбирает резюме по смыслу${purposeSuffix}. Главное резюме: ${primary || "не выбрано"}. Правило замены: ${fallback}.`
}

export function compactList(items: string[], empty = "ничего не задано") {
  if (!items.length) return empty
  const visible = items.slice(0, 4).join(", ")
  return items.length > 4 ? `${visible} и еще ${items.length - 4}` : visible
}

export function appendUnique(items: string[], value: string) {
  const normalized = value.trim()
  return normalized && !items.some((item) => item.toLowerCase() === normalized.toLowerCase()) ? [...items, normalized] : items
}

export function removeNormalized(items: string[], value: string) {
  const normalized = value.trim().toLowerCase()
  return items.filter((item) => item.trim().toLowerCase() !== normalized)
}

export function pad2(value: number) {
  return String(value).padStart(2, "0")
}

export function parseTime(value: string) {
  const match = value.match(/^(\d{1,2}):(\d{2})$/)
  return { hour: clampNumber(match ? Number(match[1]) : 9, 0, 23), minute: clampNumber(match ? Number(match[2]) : 0, 0, 59) }
}

export function formatTime(hour: number, minute: number) {
  return `${pad2(clampNumber(hour, 0, 23))}:${pad2(clampNumber(minute, 0, 59))}`
}

export function wrapIndex(index: number, size: number) {
  return ((index % size) + size) % size
}

export function clampNumber(value: number, min: number, max: number) {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min
}

function pluralRu(count: number, one: string, few: string, many: string) {
  const absolute = Math.abs(count)
  const lastTwo = absolute % 100
  const last = absolute % 10
  if (lastTwo >= 11 && lastTwo <= 14) return many
  if (last === 1) return one
  if (last >= 2 && last <= 4) return few
  return many
}
