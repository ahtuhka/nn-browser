import {
  type SessionPlanDraft as CollectSessionPlanDraft,
  type StartModalInitialDraft as CollectInitialDraft,
} from "../../../external-surfaces/start-modal-for-collect/startModalForCollectModel"
import {
  type DuplicateProcessingPolicy,
  type ResumeCandidate as ProcessResumeCandidate,
  type ResumeScanResult as ProcessResumeScanResult,
  type RouteProcessingPolicy,
  type SessionPlanDraft as ProcessSessionPlanDraft,
  type StartModalInitialDraft as ProcessInitialDraft,
} from "../../../external-surfaces/start-modal-for-collect-plus-process/startModalForCollectPlusProcessModel"
import {
  type ResumeCandidate as RespondResumeCandidate,
  type ResumeScanResult as RespondResumeScanResult,
  type SessionPlanDraft as RespondSessionPlanDraft,
  type StartModalInitialDraft as RespondInitialDraft,
} from "../../../external-surfaces/start-modal-for-collect-plus-process-plus-respond/startModalForCollectPlusProcessPlusRespondModel"
import { RUNTIME_BRIDGE_KIND_MAP } from "../../ports/runtimeBridgeEnvelope"
import { hasChromeRuntime, sendRuntimeBridgeMessage } from "../runtime-connected/chromeRuntimeCockpitPort"

type StartFlowDraftSource = {
  draftRunSettings: {
    duplicateResponsePolicy: "one_representative_per_duplicate_group" | "respond_to_all_duplicate_locations"
  }
  resumeInventory: Array<{ id: string; title: string; unusableReason?: string; visibilityWarning?: string }>
  settings: {
    candidateProfile: ProcessInitialDraft["candidateProfile"]
    savedFilterSettings: CollectInitialDraft["savedFilterSettings"]
    workMode: {
      dailyResponseLimit: number
      nativeTestAutomationPolicy: { mode: NonNullable<RespondInitialDraft["nativeTestAutomationPolicy"]>["mode"] }
      responsePacingPolicy: { delayRangeSeconds: { min: number; max: number } }
      routeResponsePolicy: RespondInitialDraft["routeResponsePolicy"]
      schedulePolicy: { windowEndLocalTime: string; windowStartLocalTime: string }
    }
  }
}

export function collectInitialDraft(cockpitState: StartFlowDraftSource): CollectInitialDraft {
  return {
    duplicateResponsePolicy: cockpitState.draftRunSettings.duplicateResponsePolicy,
    savedFilterSettings: cockpitState.settings.savedFilterSettings,
  }
}

export type StartFlowDraftOptions = {
  // Первый запуск получает осторожные значения тех же самых полей: ни одного нового
  // режима, только другие стартовые числа, которые видно и можно изменить на месте.
  safeFirstRun?: boolean
  profileDraft?: Partial<ProcessInitialDraft["candidateProfile"]>
}

export const SAFE_FIRST_RUN_DAILY_RESPONSE_LIMIT = 10

export function processInitialDraft(cockpitState: StartFlowDraftSource, options: StartFlowDraftOptions = {}): ProcessInitialDraft {
  return {
    candidateProfile: withProfileDraft(cockpitState.settings.candidateProfile, options.profileDraft),
    duplicateProcessingPolicy: toProcessDuplicate(cockpitState.draftRunSettings.duplicateResponsePolicy),
    routeProcessingPolicy: options.safeFirstRun ? "process_good_only" : toProcessRoute(cockpitState.settings.workMode.routeResponsePolicy),
    savedFilterSettings: cockpitState.settings.savedFilterSettings,
    schedulePolicy: {
      windowEndLocalTime: cockpitState.settings.workMode.schedulePolicy.windowEndLocalTime,
      windowStartLocalTime: cockpitState.settings.workMode.schedulePolicy.windowStartLocalTime,
    },
  }
}

export function respondInitialDraft(cockpitState: StartFlowDraftSource, options: StartFlowDraftOptions = {}): RespondInitialDraft {
  const dailyResponseLimit = cockpitState.settings.workMode.dailyResponseLimit
  const draft: RespondInitialDraft = {
    candidateProfile: withProfileDraft(cockpitState.settings.candidateProfile, options.profileDraft),
    dailyResponseLimit: options.safeFirstRun ? Math.min(dailyResponseLimit, SAFE_FIRST_RUN_DAILY_RESPONSE_LIMIT) : dailyResponseLimit,
    duplicateResponsePolicy: cockpitState.draftRunSettings.duplicateResponsePolicy,
    nativeTestAutomationPolicy: cockpitState.settings.workMode.nativeTestAutomationPolicy,
    routeResponsePolicy: options.safeFirstRun ? "respond_good_only" : cockpitState.settings.workMode.routeResponsePolicy,
    savedFilterSettings: cockpitState.settings.savedFilterSettings,
    schedulePolicy: {
      windowEndLocalTime: cockpitState.settings.workMode.schedulePolicy.windowEndLocalTime,
      windowStartLocalTime: cockpitState.settings.workMode.schedulePolicy.windowStartLocalTime,
    },
  }
  return options.safeFirstRun ? { ...draft, defaultMultiResumePolicyMode: "single_selected_resume" } : draft
}

function withProfileDraft(
  candidateProfile: ProcessInitialDraft["candidateProfile"],
  profileDraft: StartFlowDraftOptions["profileDraft"],
): ProcessInitialDraft["candidateProfile"] {
  return profileDraft && Object.keys(profileDraft).length ? { ...candidateProfile, ...profileDraft } : candidateProfile
}

export async function inspectCollectCurrentContext(): Promise<CollectSessionPlanDraft> {
  return inspectRuntimeCurrentContextIfAvailable<CollectSessionPlanDraft>()
}

export async function inspectProcessCurrentContext(): Promise<ProcessSessionPlanDraft> {
  return inspectRuntimeCurrentContextIfAvailable<ProcessSessionPlanDraft>()
}

export async function inspectRespondCurrentContext(): Promise<RespondSessionPlanDraft> {
  return inspectRuntimeCurrentContextIfAvailable<RespondSessionPlanDraft>()
}

export async function scanProcessResumes(cockpitState: StartFlowDraftSource): Promise<ProcessResumeScanResult> {
  return (await scanRuntimeResumesIfAvailable<ProcessResumeCandidate>()) ?? scanResumeDrafts<ProcessResumeCandidate>(cockpitState)
}

export async function scanRespondResumes(cockpitState: StartFlowDraftSource): Promise<RespondResumeScanResult> {
  return (await scanRuntimeResumesIfAvailable<RespondResumeCandidate>()) ?? scanResumeDrafts<RespondResumeCandidate>(cockpitState)
}

async function scanResumeDrafts<TResume extends { id: string; title: string; unusableReason?: string; visibilityWarning?: string }>(cockpitState: StartFlowDraftSource) {
  return {
    resumes: cockpitState.resumeInventory.map((resume) => ({ ...resume })) as TResume[],
    warnings: cockpitState.resumeInventory.some((resume) => resume.visibilityWarning) ? ["Данные взяты из настроек запуска."] : [],
  }
}

type RuntimeResumeOption = {
  resumeId?: string | null
  title?: string | null
  url?: string | null
  usabilityState?: string
  upkeepState?: string
}

type RuntimeResumeInventoryObservation = {
  pageKind?: string
  resumeOptions?: RuntimeResumeOption[]
  diagnostics?: string[]
}

type RuntimeResumeScanResponse =
  | { ok: true; resumeInventory: RuntimeResumeInventoryObservation }
  | { ok: false; errorCode?: string; message: string }

type RuntimeSourceInput = {
  sourceId: string
  type: "hh_search_url" | "hh_vacancy_url" | "current_hh_search" | "current_hh_vacancy"
  url: string
  label: string
  enabled: boolean
  notes: string
  tags: string[]
  importRowNumber: number | null
  validationState: "valid" | "invalid" | "disabled" | "duplicate"
  sourceAttributionKey: string
  vacancyId?: string
  originalUrl: string
  sourceResolutionBranch?: "active_hh_tab" | "fallback_open_search_tabs" | "fallback_open_vacancy_tabs" | "no_source_available"
}

type RuntimeSourceBatch = {
  sourceBatchId: string
  sources: RuntimeSourceInput[]
  createdAt: string
}

type RuntimeCurrentContextResponse =
  | { ok: true; sourceBatch: RuntimeSourceBatch; sourceResolutionBranch: "active_hh_tab" | "fallback_open_search_tabs" | "fallback_open_vacancy_tabs"; diagnostics?: unknown }
  | { ok: false; errorCode?: string; message: string }

type RuntimeCurrentContextSuccess = Extract<RuntimeCurrentContextResponse, { ok: true }>

async function scanRuntimeResumesIfAvailable<TResume extends { id: string; title: string; unusableReason?: string; visibilityWarning?: string }>(): Promise<{ resumes: TResume[]; warnings: string[]; blockerReason?: string } | null> {
  if (!hasChromeRuntime()) return null
  const response = await sendRuntimeBridgeMessage({
    kind: RUNTIME_BRIDGE_KIND_MAP.hhScanResumes,
    correlationId: `ui_resume_scan_${Date.now()}`,
  }) as RuntimeResumeScanResponse
  if (response.ok === false) throw new Error(response.message || response.errorCode || "Не удалось получить список резюме.")

  const observation = response.resumeInventory
  const resumes = (observation.resumeOptions ?? []).map(toResumeCandidate).filter((resume): resume is TResume => Boolean(resume))
  return {
    resumes,
    warnings: runtimeResumeWarnings(observation),
    blockerReason: observation.pageKind === "auth_or_captcha" ? "Сайт просит войти в аккаунт или пройти капчу перед чтением резюме." : undefined,
  }
}

async function inspectRuntimeCurrentContextIfAvailable<TPlan extends CollectSessionPlanDraft | ProcessSessionPlanDraft | RespondSessionPlanDraft>(): Promise<TPlan> {
  if (!hasChromeRuntime()) throw new Error("Подключите проверку открытой страницы из основного интеграционного слоя.")
  const response = await sendRuntimeBridgeMessage({
    kind: RUNTIME_BRIDGE_KIND_MAP.hhInspectCurrentContext,
    correlationId: `ui_current_context_${Date.now()}`,
  }) as RuntimeCurrentContextResponse
  if (response.ok === false) throw new Error(response.message || response.errorCode || "Не удалось проверить открытую страницу.")
  if (!response.sourceBatch.sources.length) throw new Error("Открытая вкладка с вакансиями не найдена.")
  return currentContextPlanFromRuntimeSourceBatch(response.sourceBatch, response.sourceResolutionBranch) as TPlan
}

function currentContextPlanFromRuntimeSourceBatch(
  sourceBatch: RuntimeSourceBatch,
  sourceResolutionBranch: RuntimeCurrentContextSuccess["sourceResolutionBranch"],
): CollectSessionPlanDraft {
  const sources = sourceBatch.sources.filter((source) => source.enabled && source.validationState === "valid")
  const vacancy = sources.filter((source) => source.type === "hh_vacancy_url" || source.type === "current_hh_vacancy").length
  const search = sources.filter((source) => source.type === "hh_search_url" || source.type === "current_hh_search").length
  return {
    planId: sourceBatch.sourceBatchId,
    name: "Current vacancy source",
    createdAt: sourceBatch.createdAt,
    updatedAt: sourceBatch.createdAt,
    launchKind: "current_context",
    sources: sources.map((source) => ({ ...source, sourceResolutionBranch })),
    draftSettingsRef: null,
    validationSummary: {
      totalRows: sourceBatch.sources.length,
      validEnabled: sources.length,
      invalid: sourceBatch.sources.filter((source) => source.validationState === "invalid").length,
      disabled: sourceBatch.sources.filter((source) => source.validationState === "disabled").length,
      duplicate: sourceBatch.sources.filter((source) => source.validationState === "duplicate").length,
      vacancy,
      search,
    },
    sourceStats: {
      sourcesTotal: sourceBatch.sources.length,
      sourcesEnabled: sources.length,
      sourcesInvalid: sourceBatch.sources.filter((source) => source.validationState === "invalid").length,
      exactDuplicateSourceRows: sourceBatch.sources.filter((source) => source.validationState === "duplicate").length,
    },
    uploadedFileName: null,
    sourceResolutionBranch,
  }
}

function toResumeCandidate<TResume extends { id: string; title: string; unusableReason?: string; visibilityWarning?: string }>(
  option: RuntimeResumeOption,
  index: number,
): TResume | null {
  const title = text(option.title) ?? `Резюме ${index + 1}`
  const id = text(option.resumeId) ?? text(option.url) ?? text(option.title) ?? `resume_${index + 1}`
  return {
    id,
    title,
    unusableReason: resumeUnusableReason(option.usabilityState),
  } as TResume
}

function resumeUnusableReason(usabilityState: string | undefined): string | undefined {
  if (!usabilityState || usabilityState === "usable_for_response") return undefined
  if (usabilityState === "blocked_by_moderator") return "Резюме заблокировано или скрыто модерацией."
  if (usabilityState === "incomplete") return "Резюме не завершено."
  return "Резюме нельзя использовать для отклика."
}

function runtimeResumeWarnings(observation: RuntimeResumeInventoryObservation): string[] {
  const diagnostics = observation.diagnostics ?? []
  return diagnostics.length ? diagnostics.map((item) => `Сайт: ${item}`) : []
}

function text(value: string | null | undefined): string | null {
  const normalized = value?.trim()
  return normalized ? normalized : null
}

function toProcessDuplicate(policy: StartFlowDraftSource["draftRunSettings"]["duplicateResponsePolicy"]): DuplicateProcessingPolicy {
  return policy === "respond_to_all_duplicate_locations" ? "process_all_duplicate_locations" : "one_representative_per_duplicate_group"
}

function toProcessRoute(policy: StartFlowDraftSource["settings"]["workMode"]["routeResponsePolicy"]): RouteProcessingPolicy {
  return policy === "respond_good_only" ? "process_good_only" : "process_good_and_meh"
}
