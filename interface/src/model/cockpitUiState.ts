import type { SettingsResultsTableProjection } from "../../external-surfaces/settings-dialog/SettingsDialogContent"
import { createDefaultSettingsDialogState, type SettingsDialogState } from "@settings-dialog/model"
import type { EmployerFilterRules, RouteResponsePolicy } from "../../external-surfaces/start-modal-for-collect-plus-process-plus-respond/startModalForCollectPlusProcessPlusRespondModel"
import { createRuntimeBlockerProjection, type BlockerVerifierState, type GlobalBlockerCode, type RuntimeBlockerProjection } from "@global-blocker/model"
import type { StartSessionSnapshot as CollectStartSnapshot } from "../../external-surfaces/start-modal-for-collect/startModalForCollectModel"
import type { StartSessionSnapshot as ProcessStartSnapshot } from "../../external-surfaces/start-modal-for-collect-plus-process/startModalForCollectPlusProcessModel"
import type { StartSessionSnapshot as RespondStartSnapshot } from "../../external-surfaces/start-modal-for-collect-plus-process-plus-respond/startModalForCollectPlusProcessPlusRespondModel"
import { employerIdFromHhInput } from "../../external-surfaces/start-modal-shared/hhSourceInputAdapter"
import {
  type HelloOnboardingGate,
  type WorkspaceFolderAccessStatus,
  type WorkspaceFolderSelection,
} from "../hello-onboarding/HelloOnboarding"
import { DEFAULT_COCKPIT_WORKSPACE_FOLDER } from "./cockpitDefaults"
import { emptyResultsTableProjection, emptyRuntimeTruthResultsTableProjection } from "./emptyResultsProjection"
import { capabilityFlagStatesAllDisabled, type CapabilityFlagState } from "./capabilities"
import { missingReadinessGates, notReadyReleaseVerdict, type MissingReadinessGate, type ReleaseVerdict } from "./readiness"
import { appendJournalEvent, createPreviewJournalEvents } from "./previewJournalEvents"
import { cockpitRuntimeViewProjections, type RunMode, type RuntimeConnectionMode, type CockpitRuntimeViewProjection } from "./cockpitRuntimeViewProjection"
import type { RuntimeEvent } from "@journal-surface-v2/model"
import { RUNTIME_COMMAND_ID_MAP } from "../ports/runtimeCommandEnvelope"

export type DuplicateResponsePolicy = "one_representative_per_duplicate_group" | "respond_to_all_duplicate_locations"
export type CockpitStartSnapshot = CollectStartSnapshot | ProcessStartSnapshot | RespondStartSnapshot
export type CockpitResumeCandidate = { id: string; title: string; unusableReason?: string; visibilityWarning?: string }
export type CockpitDashboardSettings = {
  dailyResponseLimit: number
  duplicateResponsePolicy: DuplicateResponsePolicy
  routeResponsePolicy: RouteResponsePolicy
}

export type DraftRunSettings = CockpitDashboardSettings & {
  responsePacingPolicy: { delayRangeSeconds: { min: number; max: number } }
  runMode: RunMode
}

export type CockpitWorkspaceState = {
  accessStatus: WorkspaceFolderAccessStatus
  folder: WorkspaceFolderSelection | null
  onboarded: boolean
}

export type CockpitGlobalBlocker = {
  projection: RuntimeBlockerProjection
  surfaceOpen: boolean
  verificationAttempts: number
  verifierState: BlockerVerifierState
}

export type ReadinessGateState = {
  capabilities: readonly CapabilityFlagState[]
  missingReadinessGates: readonly MissingReadinessGate[]
  releaseVerdict: ReleaseVerdict
  connectionMode: RuntimeConnectionMode
}

export type CockpitUiState = {
  activeSessionSnapshot: CockpitStartSnapshot | null
  draftRunSettings: DraftRunSettings
  globalBlocker: CockpitGlobalBlocker | null
  journalEvents: RuntimeEvent[]
  resumeInventory: CockpitResumeCandidate[]
  resultsTable: SettingsResultsTableProjection
  readiness: ReadinessGateState
  settings: SettingsDialogState
  signalId: string
  startHistory: CockpitStartSnapshot[]
  workspace: CockpitWorkspaceState
}

export type CockpitUiCommand =
  | { type: "draft_run_settings.set_daily_response_limit"; value: number }
  | { type: "draft_run_settings.set_duplicate_response_policy"; value: DuplicateResponsePolicy }
  | { type: "draft_run_settings.set_run_mode"; runMode: RunMode }
  | { type: "draft_run_settings.set_route_response_policy"; value: RouteResponsePolicy }
  | { type: "blocker.leave_parked" }
  | { type: "blocker.reopen" }
  | { type: typeof RUNTIME_COMMAND_ID_MAP.openDeepSeekSurface }
  | { type: typeof RUNTIME_COMMAND_ID_MAP.verifyBlockerResolution }
  | { type: "blocker.verification_tick" }
  | { type: typeof RUNTIME_COMMAND_ID_MAP.pauseSession }
  | { type: typeof RUNTIME_COMMAND_ID_MAP.restartSession }
  | { type: "ai_data_transfer_consent.decline" }
  | { type: "manual_response.requeue_item"; vacancyId: string }
  | { type: typeof RUNTIME_COMMAND_ID_MAP.startOrResume; snapshot?: CockpitStartSnapshot }
  | { type: typeof RUNTIME_COMMAND_ID_MAP.openJournalSurface }
  | { type: "settings.patch"; settings: SettingsDialogState }
  | { type: "settings.save"; settings: SettingsDialogState }
  | { type: typeof RUNTIME_COMMAND_ID_MAP.saveFilterSettings; settings: SettingsDialogState["savedFilterSettings"] }
  | { type: typeof RUNTIME_COMMAND_ID_MAP.addUnwantedEmployerRule; employerRule: string }
  | { type: typeof RUNTIME_COMMAND_ID_MAP.addUnwantedKeywordRule; keywordRule: string }
  | { type: typeof RUNTIME_COMMAND_ID_MAP.deleteLocalProductData; scope: "settings" | "session_artifacts" | "all_local_product_data" }
  | { type: "signal.select"; signalId: string }
  | { type: "workspace.choose_folder"; folder: WorkspaceFolderSelection }
  | { type: "workspace.select_first_run_folder"; folder: WorkspaceFolderSelection }
  | { type: typeof RUNTIME_COMMAND_ID_MAP.reconnectWorkspace; folder: WorkspaceFolderSelection }

export type CockpitUiSeed = {
  settings?: SettingsDialogState | null
  workspaceFolder?: WorkspaceFolderSelection | null
}

export function createCockpitUiState(connectionMode: RuntimeConnectionMode = "fixture_preview", seed: CockpitUiSeed = {}): CockpitUiState {
  const baseSettings = connectionMode === "fixture_preview" ? seedSettings(createDefaultSettingsDialogState()) : createDefaultSettingsDialogState()
  const settings = seed.settings ?? baseSettings
  const folder = seed.workspaceFolder ?? null
  const readiness = createReadinessGateState(connectionMode)
  /* Режим работы приходит из сохранённых настроек и поэтому переживает
     перезапуск. Для фикстурного превью значение подставляет seedSettings. */
  const runMode: RunMode = settings.workMode.runMode
  const hasSavedUserData = Boolean(folder) || settingsContainUserData(settings)

  return {
    activeSessionSnapshot: null,
    draftRunSettings: {
      dailyResponseLimit: settings.workMode.dailyResponseLimit,
      duplicateResponsePolicy: "one_representative_per_duplicate_group",
      runMode,
      responsePacingPolicy: settings.workMode.responsePacingPolicy,
      routeResponsePolicy: settings.workMode.routeResponsePolicy,
    },
    globalBlocker: null,
    journalEvents: connectionMode === "fixture_preview" ? createPreviewJournalEvents("collect_plus_process_plus_respond") : [],
    resumeInventory: connectionMode === "fixture_preview" ? previewResumeInventory : [],
    resultsTable: connectionMode === "fixture_preview" ? emptyRuntimeTruthResultsTableProjection : emptyResultsTableProjection,
    readiness,
    settings,
    signalId: connectionMode === "fixture_preview" ? "planned" : "not_ready",
    startHistory: [],
    workspace: { accessStatus: "available", folder, onboarded: hasSavedUserData },
  }
}

export function reduceCockpitUiState(state: CockpitUiState, command: CockpitUiCommand): CockpitUiState {
  switch (command.type) {
    case "draft_run_settings.set_daily_response_limit":
      return withSettingsWorkMode(state, { dailyResponseLimit: clampInt(command.value, 1, 200) })
    case "draft_run_settings.set_duplicate_response_policy":
      return { ...state, draftRunSettings: { ...state.draftRunSettings, duplicateResponsePolicy: command.value } }
    case "draft_run_settings.set_run_mode":
      /* Пишем в настройки, а не только в черновик: иначе выбор терялся бы при
         перезапуске, а любая следующая синхронизация черновика с настройками
         вернула бы старое значение. */
      return withSettingsWorkMode(state, { runMode: command.runMode })
    case "draft_run_settings.set_route_response_policy":
      return withSettingsWorkMode(state, { routeResponsePolicy: command.value })
    case "blocker.leave_parked":
      return state.globalBlocker ? { ...state, globalBlocker: { ...state.globalBlocker, surfaceOpen: false, verifierState: { status: "idle" } } } : state
    case "blocker.reopen":
      return state.globalBlocker ? { ...state, globalBlocker: { ...state.globalBlocker, surfaceOpen: true } } : state
    case RUNTIME_COMMAND_ID_MAP.verifyBlockerResolution:
      return state.globalBlocker ? {
        ...state,
        globalBlocker: { ...state.globalBlocker, surfaceOpen: true, verificationAttempts: state.globalBlocker.verificationAttempts + 1, verifierState: { status: "checking" } },
        journalEvents: appendJournalEvent(state.journalEvents, "verify_blocker_resolution_requested", "Запрошена проверка устранения глобальной проблемы", "info"),
      } : state
    case "blocker.verification_tick":
      return applyPreviewBlockerVerificationResult(state)
    case RUNTIME_COMMAND_ID_MAP.pauseSession:
      return { ...state, journalEvents: appendJournalEvent(state.journalEvents, "session_paused", "Работа приостановлена пользователем", "warning"), signalId: "paused_by_user" }
    case RUNTIME_COMMAND_ID_MAP.restartSession:
      return { ...state, activeSessionSnapshot: null, globalBlocker: null, journalEvents: [], signalId: "planned" }
    case RUNTIME_COMMAND_ID_MAP.startOrResume:
      if (command.snapshot) return applyStartSnapshot(state, command.snapshot)
      return { ...state, journalEvents: appendJournalEvent(state.journalEvents, "session_resumed", "Работа возобновлена пользователем", "success"), signalId: "processing" }
    case "ai_data_transfer_consent.decline": {
      /* Отказ от передачи данных в ИИ тоже должен сохраниться, иначе после
         перезапуска вернулся бы режим с ИИ, от которого человек отказался. */
      const declined = withSettingsWorkMode(state, { runMode: "collect" })
      return { ...declined, journalEvents: appendJournalEvent(state.journalEvents, "ai_consent_declined", "Отправка данных в ИИ не одобрена пользователем", "warning") }
    }
    case "manual_response.requeue_item":
      return { ...state, journalEvents: appendJournalEvent(state.journalEvents, "manual_response_requeued", "Вакансия возвращена в список «Нужно внимание»", "info") }
    case RUNTIME_COMMAND_ID_MAP.openJournalSurface:
      return { ...state, journalEvents: appendJournalEvent(state.journalEvents, "open_journal_surface", "Открыт журнал событий", "info") }
    case RUNTIME_COMMAND_ID_MAP.openDeepSeekSurface:
      return { ...state, journalEvents: appendJournalEvent(state.journalEvents, "open_deepseek_surface", "Открыта или сфокусирована вкладка DeepSeek", "info") }
    case "settings.patch":
    case "settings.save":
      return { ...state, draftRunSettings: syncDraftFromSettings(state.draftRunSettings, command.settings), settings: command.settings }
    case RUNTIME_COMMAND_ID_MAP.saveFilterSettings:
      return { ...state, settings: { ...state.settings, savedFilterSettings: command.settings }, journalEvents: appendJournalEvent(state.journalEvents, "save_filter_settings", "Фильтры сохранены", "success") }
    case RUNTIME_COMMAND_ID_MAP.addUnwantedEmployerRule:
      return { ...applyUnwantedEmployerRule(state, command.employerRule), journalEvents: appendJournalEvent(state.journalEvents, "add_unwanted_employer_rule", "Добавлено правило нежелательного работодателя", "info", { employerRule: command.employerRule }) }
    case RUNTIME_COMMAND_ID_MAP.addUnwantedKeywordRule:
      return { ...applyUnwantedKeywordRule(state, command.keywordRule), journalEvents: appendJournalEvent(state.journalEvents, "add_unwanted_keyword_rule", "Добавлено правило нежелательной фразы", "info", { keywordRule: command.keywordRule }) }
    case RUNTIME_COMMAND_ID_MAP.deleteLocalProductData:
      return { ...createCockpitUiState(state.readiness.connectionMode), journalEvents: appendJournalEvent([], "delete_local_product_data", "Локальные данные продукта удалены", "warning", { scope: command.scope }) }
    case "signal.select":
      return applyCockpitSignal(state, command.signalId)
    case "workspace.choose_folder":
      return { ...state, workspace: { ...state.workspace, accessStatus: "available", folder: command.folder } }
    case "workspace.select_first_run_folder":
    case RUNTIME_COMMAND_ID_MAP.reconnectWorkspace:
      return { ...state, workspace: { accessStatus: "available", folder: command.folder, onboarded: true } }
  }
}

export const previewResumeInventory: CockpitResumeCandidate[] = [
  { id: "resume-product-automation", title: "Старший фронтенд / продуктовая автоматизация" },
  { id: "resume-ai-workflows", title: "Инженер ИИ-процессов" },
  { id: "resume-extension", title: "Разработчик браузерных расширений", visibilityWarning: "Проверьте, что резюме видимо работодателям." },
]

export function selectDefaultWorkspaceFolderPreview(): WorkspaceFolderSelection {
  return { ...DEFAULT_COCKPIT_WORKSPACE_FOLDER }
}

export function selectDashboardSettings(state: CockpitUiState): CockpitDashboardSettings {
  return {
    dailyResponseLimit: state.settings.workMode.dailyResponseLimit,
    duplicateResponsePolicy: state.draftRunSettings.duplicateResponsePolicy,
    routeResponsePolicy: state.settings.workMode.routeResponsePolicy,
  }
}

export function selectHelloGate(state: CockpitUiState): HelloOnboardingGate {
  if (state.workspace.folder && state.workspace.accessStatus === "permission_lost") return "workspace_reconnect_required"
  if (state.workspace.onboarded || settingsContainUserData(state.settings) || state.activeSessionSnapshot || state.startHistory.length > 0) return "none"
  return "hello_required"
}

export function settingsContainUserData(settings: SettingsDialogState): boolean {
  const defaults = createDefaultSettingsDialogState()
  const profile = settings.candidateProfile
  if (textHasValue(profile.searchStrategy)) return true
  if (textHasValue(profile.marketOffer)) return true
  if (textHasValue(profile.desiredPrice)) return true
  if (textHasValue(profile.stopFactors)) return true
  if (textHasValue(profile.contacts)) return true
  if (textHasValue(profile.coverLetterStylePreferences)) return true

  const employerRules = settings.savedFilterSettings.unwantedEmployerRules
  if (employerRules.mode !== defaults.savedFilterSettings.unwantedEmployerRules.mode) return true
  if (employerRules.employerIdRules.length > 0) return true
  if (employerRules.employerNameTokenRules.length > 0) return true
  if (textHasValue(employerRules.booleanQuery)) return true
  if (settings.savedFilterSettings.unwantedKeywordRules.length > 0) return true

  const workMode = settings.workMode
  const defaultWorkMode = defaults.workMode
  if (workMode.routeResponsePolicy !== defaultWorkMode.routeResponsePolicy) return true
  if (workMode.nativeTestAutomationPolicy.mode !== defaultWorkMode.nativeTestAutomationPolicy.mode) return true
  if (workMode.dailyResponseLimit !== defaultWorkMode.dailyResponseLimit) return true
  if (workMode.responsePacingPolicy.delayRangeSeconds.min !== defaultWorkMode.responsePacingPolicy.delayRangeSeconds.min) return true
  if (workMode.responsePacingPolicy.delayRangeSeconds.max !== defaultWorkMode.responsePacingPolicy.delayRangeSeconds.max) return true
  if (workMode.schedulePolicy.windowStartLocalTime !== defaultWorkMode.schedulePolicy.windowStartLocalTime) return true
  if (workMode.schedulePolicy.windowEndLocalTime !== defaultWorkMode.schedulePolicy.windowEndLocalTime) return true

  const general = settings.general
  const defaultGeneral = defaults.general
  if (general.themeMode !== defaultGeneral.themeMode) return true
  if (general.soundsEnabled !== defaultGeneral.soundsEnabled) return true
  if (general.adBlockEnabled !== defaultGeneral.adBlockEnabled) return true
  return false
}

export function selectCockpitRuntimeViewProjection(state: CockpitUiState): CockpitRuntimeViewProjection {
  const fallbackSignalId = state.readiness.connectionMode === "fixture_preview" ? "planned" : "not_ready"
  const base = cockpitRuntimeViewProjections.find((projection) => projection.id === state.signalId) ?? cockpitRuntimeViewProjections.find((projection) => projection.id === fallbackSignalId) ?? cockpitRuntimeViewProjections[0]
  const runMode = state.activeSessionSnapshot?.runMode ?? (base.sessionState === "planned" ? state.draftRunSettings.runMode : base.runMode)
  return {
    ...base,
    capabilities: state.readiness.capabilities,
    missingReadinessGates: state.readiness.missingReadinessGates,
    runMode,
    releaseVerdict: state.readiness.releaseVerdict,
    runtimeConnectionMode: state.readiness.connectionMode,
    journalEvents: state.journalEvents,
    responses: { ...base.responses, dailyResponseLimit: state.settings.workMode.dailyResponseLimit },
  }
}

function seedSettings(settings: SettingsDialogState): SettingsDialogState {
  return {
    ...settings,
    candidateProfile: {
      ...settings.candidateProfile,
      contacts: "Telegram: @candidate, email: candidate@example.com",
      desiredPrice: "350-450 тыс. ₽, удаленно или гибрид с редкими офисными днями.",
      marketOffer: "Старший фронтенд и продуктовая автоматизация: React, TypeScript, браузерные расширения, ИИ-процессы.",
      searchStrategy: "Ищу продуктовую инженерную роль, где важны скорость, автономность и автоматизация рутины.",
      stopFactors: "Полный офис, серые схемы, казино, микрозаймы, холодные продажи.",
    },
    savedFilterSettings: {
      ...settings.savedFilterSettings,
      unwantedKeywordRules: ["казино", "микрозайм*", "офис 5/2"],
    },
    workMode: {
      ...settings.workMode,
      runMode: "collect_plus_process_plus_respond",
      dailyResponseLimit: 80,
      responsePacingPolicy: { delayRangeSeconds: { min: 120, max: 120 } },
    },
  }
}

function withSettingsWorkMode(state: CockpitUiState, patch: Partial<SettingsDialogState["workMode"]>): CockpitUiState {
  const settings = { ...state.settings, workMode: { ...state.settings.workMode, ...patch } }
  return { ...state, draftRunSettings: syncDraftFromSettings(state.draftRunSettings, settings), settings }
}

function applyStartSnapshot(state: CockpitUiState, snapshot: CockpitStartSnapshot): CockpitUiState {
  let settings: SettingsDialogState = {
    ...state.settings,
    savedFilterSettings: snapshot.savedFilterSettings,
  }
  let duplicateResponsePolicy = state.draftRunSettings.duplicateResponsePolicy

  if ("candidateProfile" in snapshot) settings = { ...settings, candidateProfile: snapshot.candidateProfile }
  if ("schedulePolicy" in snapshot) {
    settings = {
      ...settings,
      workMode: {
        ...settings.workMode,
        schedulePolicy: {
          windowEndLocalTime: snapshot.schedulePolicy.windowEndLocalTime,
          windowStartLocalTime: snapshot.schedulePolicy.windowStartLocalTime,
        },
      },
    }
  }
  if ("duplicateProcessingPolicy" in snapshot) duplicateResponsePolicy = snapshot.duplicateProcessingPolicy === "process_all_duplicate_locations" ? "respond_to_all_duplicate_locations" : "one_representative_per_duplicate_group"
  if ("duplicateResponsePolicy" in snapshot) duplicateResponsePolicy = snapshot.duplicateResponsePolicy
  if ("routeProcessingPolicy" in snapshot) settings = withRoute(settings, snapshot.routeProcessingPolicy === "process_good_only" ? "respond_good_only" : "respond_good_and_meh")
  if ("routeResponsePolicy" in snapshot) settings = withRoute(settings, snapshot.routeResponsePolicy)
  if ("dailyResponseLimit" in snapshot) settings = { ...settings, workMode: { ...settings.workMode, dailyResponseLimit: snapshot.dailyResponseLimit } }
  if ("nativeTestAutomationPolicy" in snapshot) settings = { ...settings, workMode: { ...settings.workMode, nativeTestAutomationPolicy: snapshot.nativeTestAutomationPolicy } }
  /* Запуск подтверждает режим: снапшот становится сохранённым выбором, иначе
     синхронизация черновика вернула бы предыдущее значение. */
  settings = { ...settings, workMode: { ...settings.workMode, runMode: snapshot.runMode } }

  return {
    ...state,
    activeSessionSnapshot: snapshot,
    draftRunSettings: { ...syncDraftFromSettings(state.draftRunSettings, settings), duplicateResponsePolicy, runMode: snapshot.runMode },
    globalBlocker: null,
    journalEvents: createPreviewJournalEvents(snapshot.runMode, snapshot),
    settings,
    signalId: "processing",
    startHistory: [snapshot, ...state.startHistory].slice(0, 5),
  }
}

function applyCockpitSignal(state: CockpitUiState, signalId: string): CockpitUiState {
  if (signalId !== "parked_by_blocker") return { ...state, globalBlocker: null, signalId }
  return {
    ...state,
    globalBlocker: createPreviewGlobalBlocker("provider_blocker"),
    journalEvents: appendJournalEvent(state.journalEvents, "provider_health_confirmed", "Подтверждена глобальная проблема DeepSeek", "danger"),
    signalId,
  }
}

function createPreviewGlobalBlocker(code: GlobalBlockerCode): CockpitGlobalBlocker {
  return {
    projection: createRuntimeBlockerProjection(code),
    surfaceOpen: true,
    verificationAttempts: 0,
    verifierState: { status: "idle" },
  }
}

function applyPreviewBlockerVerificationResult(state: CockpitUiState): CockpitUiState {
  const blocker = state.globalBlocker
  if (!blocker || blocker.verifierState.status !== "checking") return state
  if (blocker.verificationAttempts >= 2) {
    return {
      ...state,
      globalBlocker: null,
      journalEvents: appendJournalEvent(state.journalEvents, "global_blocker_cleared", "Глобальная проблема устранена, сессия продолжена", "success"),
      signalId: "processing",
    }
  }
  return {
    ...state,
    globalBlocker: { ...blocker, surfaceOpen: true, verifierState: { status: "still_blocked" } },
    journalEvents: appendJournalEvent(state.journalEvents, "global_blocker_still_visible", "Глобальная проблема все еще видна", "warning"),
  }
}


function applyUnwantedEmployerRule(state: CockpitUiState, rawRule: string): CockpitUiState {
  const value = rawRule.trim()
  if (!value) return state
  const id = employerIdFromHhInput(value)
  const rules = state.settings.savedFilterSettings.unwantedEmployerRules
  const nextRules: EmployerFilterRules = id
    ? {
        ...rules,
        mode: rules.mode === "advanced" ? rules.mode : "simple",
        employerIdRules: appendUniqueString(rules.employerIdRules, id),
      }
    : {
        ...rules,
        mode: rules.mode === "advanced" ? rules.mode : "simple",
        employerNameTokenRules: appendUniqueString(rules.employerNameTokenRules, value.toLocaleLowerCase("ru-RU")),
      }
  return {
    ...state,
    settings: {
      ...state.settings,
      savedFilterSettings: { ...state.settings.savedFilterSettings, unwantedEmployerRules: nextRules },
    },
  }
}

function applyUnwantedKeywordRule(state: CockpitUiState, rawRule: string): CockpitUiState {
  const value = rawRule.trim()
  if (!value) return state
  return {
    ...state,
    settings: {
      ...state.settings,
      savedFilterSettings: {
        ...state.settings.savedFilterSettings,
        unwantedKeywordRules: appendUniqueString(state.settings.savedFilterSettings.unwantedKeywordRules, value),
      },
    },
  }
}

function appendUniqueString(items: string[], next: string) {
  const normalized = next.trim().toLocaleLowerCase("ru-RU")
  if (!normalized) return items
  return items.some((item) => item.trim().toLocaleLowerCase("ru-RU") === normalized) ? items : [...items, next.trim()]
}

function textHasValue(value: string | null | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0
}

function withRoute(settings: SettingsDialogState, routeResponsePolicy: RouteResponsePolicy): SettingsDialogState {
  return { ...settings, workMode: { ...settings.workMode, routeResponsePolicy } }
}

function syncDraftFromSettings(draft: DraftRunSettings, settings: SettingsDialogState): DraftRunSettings {
  return {
    ...draft,
    dailyResponseLimit: settings.workMode.dailyResponseLimit,
    responsePacingPolicy: settings.workMode.responsePacingPolicy,
    routeResponsePolicy: settings.workMode.routeResponsePolicy,
    runMode: settings.workMode.runMode,
  }
}

function clampInt(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}


function createReadinessGateState(connectionMode: RuntimeConnectionMode): ReadinessGateState {
  return {
    capabilities: capabilityFlagStatesAllDisabled,
    missingReadinessGates,
    releaseVerdict: notReadyReleaseVerdict,
    connectionMode,
  }
}
