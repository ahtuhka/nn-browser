import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement } from "react"
import * as Progress from "@radix-ui/react-progress"
import * as Tooltip from "@radix-ui/react-tooltip"
import { Download, RotateCcw } from "lucide-react"
import { Toaster, toast } from "sonner"
import { createPortal } from "react-dom"
import { SettingsDialog } from "@settings-dialog"
import { JournalSurfaceDialog } from "@journal-surface-v2"
import { GlobalBlockerDialog } from "@global-blocker"
import { externalActionForBlocker, type RuntimeBlockerProjection } from "@global-blocker/model"
import type { SettingsDialogState, SettingsTab } from "@settings-dialog/model"
import { StartModalForCollect } from "@start-modal/collect"
import { StartModalForCollectPlusProcess } from "@start-modal/collect-plus-process"
import { StartModalForCollectPlusProcessPlusRespond } from "@start-modal/collect-plus-process-plus-respond"
import "./settings-dialog-host.css"
import { LoginGate } from "./auth/LoginGate"
import { PANEL_LOGIN_ENABLED, readNativeWelcomeSeen, readPanelLoginSession, writeNativeWelcomeSeen, writePanelLoginSession } from "./auth/panelAccess"
import { HelloOnboarding, PrivetBootSplash } from "./hello-onboarding/HelloOnboarding"
import { exportCockpitRows } from "./adapters/export/exportCockpitRows"
import { APPROVED_RESULTS_EXPORT_HEADERS } from "./model/resultsExportSchema"
import { isRunSessionLive, selectCommandRowContent, type CockpitVisualState, type RunMode, type SessionState, type CockpitRuntimeViewProjection, type StructuredReportSection } from "./model/cockpitRuntimeViewProjection"
import { buildRuntimeResultsTableProjection } from "./adapters/runtime-connected/runtimeTruthResults"
import { COMPLETED_COMPANION_LABELS, COUNTER_COLUMN_LABELS, FINAL_REPORT_SECTION_LABELS, LOCKED_CONTROL_CHANGE_REJECTED_COPY, RESULTS_VIEW_LABELS, SETTINGS_TAB_LABELS } from "./model/productVocabulary"
import {
  collectInitialDraft,
  inspectCollectCurrentContext,
  inspectProcessCurrentContext,
  inspectRespondCurrentContext,
  processInitialDraft,
  respondInitialDraft,
  scanProcessResumes,
  scanRespondResumes,
} from "./adapters/start-modal/startModalDraftAdapters"
import { clearStartWizardProfileDraft, readStartWizardProfileDraft, writeStartWizardProfileDraft } from "./adapters/start-modal/startWizardProfileDraft"
import { useCockpitController } from "./adapters/useCockpitController"
import { humanizeRuntimeReason, shouldOpenGlobalBlockerSurface } from "./adapters/runtime-connected/runtimeReasonDisplay"
import { FirstRunChecklist, type FirstRunStep } from "./cockpit/FirstRunChecklist"
import { ReportMarkdown } from "./cockpit/ReportMarkdown"
import { StartGoalDialog } from "./cockpit/StartGoalDialog"
import type { CockpitUiCommand } from "./model/cockpitUiState"
import { settingsContainUserData, type CockpitUiState, type CockpitDashboardSettings, type CockpitStartSnapshot } from "./model/cockpitUiState"
import type { DeepSeekAccountOption } from "../external-surfaces/start-modal-shared/deepSeekAccountRoster"
import { Dialog, DialogContent, DialogDescription, DialogTitle, resolveDialogPortalContainer } from "./shared-ui/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./shared-ui/components/ui/tabs"
import type { CockpitController, CockpitControllerStore } from "./ports/cockpitController"
import { RUNTIME_COMMAND_ID_MAP } from "./ports/runtimeCommandEnvelope"
import { download, filename, workbook } from "../external-surfaces/settings-dialog/results-table/results-export"
import { ResultsTableView } from "../external-surfaces/settings-dialog/results-table/ResultsTable"
import { DashRow, HelpDot, IconButton, RunModeSelect, Sep, degreesForRouteSlice, responseCandidateSummary, usePrefersReducedMotion, useSpriteFrame } from "./cockpit/CockpitPrimitives"
import type {
  FitContractCompilation,
  FitContractConfirmInput,
  FitContractRevision,
} from "../../code/src/domain/fit-contract/FitContract"

type ModalKey = "report" | null
type SimpleModalKey = Exclude<ModalKey, null>
type OverlayKey = SimpleModalKey | "goal" | "guide" | "journal" | "settings" | "start" | "restart" | null
type DockTab = "results" | "settings"
type DashboardSettings = CockpitDashboardSettings
type CompanionZoneMode = "idle" | "working" | "aftermath"
type PendingRuntimeCommand = typeof RUNTIME_COMMAND_ID_MAP.startOrResume | typeof RUNTIME_COMMAND_ID_MAP.pauseSession | typeof RUNTIME_COMMAND_ID_MAP.restartSession | null
type BrowserThemeSource = "system" | "light" | "dark"
type AppProps = {
  nativeBrowser?: boolean
  nativeColorScheme?: "light" | "dark"
  nativeCommandBarContainer?: HTMLElement | null
  nativeCommandBarInert?: boolean
  nativeThemeSource?: BrowserThemeSource
  nativeWorkspacePath?: string
  nativeDeepSeekAccounts?: readonly DeepSeekAccountOption[]
  nativeDeepSeekSettingsBySpaceId?: Readonly<Record<string, { deepThinkEnabled: boolean; searchEnabled: boolean; responseMode: "instant" | "expert" }>>
  nativeHhAccountConnected?: boolean
  nativeOnboardingMode?: boolean
  nativeSettingsRequest?: number
  onNativeConnectService?: (kind: "hh" | "deepseek") => void
  onNativeInspectDeepSeekAccounts?: () => Promise<void> | void
  onNativeModalOpenChange?: (open: boolean) => void
  onNativeOpenDeepSeekAccount?: (spaceId: string) => void
  onNativeThemeChange?: (source: BrowserThemeSource) => void
}

function assetUrl(path: string): string {
  const normalized = path.replace(/^\/+/, "")
  const runtime = (globalThis as typeof globalThis & { chrome?: { runtime?: { getURL?: (path: string) => string } } }).chrome?.runtime
  return runtime?.getURL
    ? runtime.getURL(normalized)
    : `/${normalized}`
}


const dockToSettingsTab: Record<DockTab, SettingsTab> = {
  results: "results",
  settings: "general_settings",
}

const settingsToDockTab = Object.fromEntries(
  Object.entries(dockToSettingsTab).map(([dock, settings]) => [settings, dock]),
) as Record<SettingsTab, DockTab>

const mascot: Record<CockpitVisualState, { static: string; sprite: string }> = {
  idle: { static: assetUrl("assets/mascot/static/waiting%20for%20tasks.png"), sprite: assetUrl("assets/mascot/sprite/waiting%20for%20tasks.png") },
  running: { static: assetUrl("assets/mascot/static/working.png"), sprite: assetUrl("assets/mascot/sprite/working.png") },
  checkpoint: { static: assetUrl("assets/mascot/static/working.png"), sprite: assetUrl("assets/mascot/sprite/working.png") },
  paused: { static: assetUrl("assets/mascot/static/user%20pause.png"), sprite: assetUrl("assets/mascot/sprite/user%20pause.png") },
  schedule_wait: { static: assetUrl("assets/mascot/static/schedule%20sleep.png"), sprite: assetUrl("assets/mascot/sprite/schedule%20sleep.png") },
  limit_cooling: { static: assetUrl("assets/mascot/static/response-limit%20cooling.png"), sprite: assetUrl("assets/mascot/sprite/response-limit%20cooling.png") },
  global_blocker: { static: assetUrl("assets/mascot/static/problem.png"), sprite: assetUrl("assets/mascot/sprite/problem.png") },
  completed_ready: { static: assetUrl("assets/mascot/static/successful%20completion.png"), sprite: assetUrl("assets/mascot/sprite/successful%20completion.png") },
  completed_report_failed: { static: assetUrl("assets/mascot/static/problem.png"), sprite: assetUrl("assets/mascot/sprite/problem.png") },
}

type NotificationSoundEvent = "notify-success" | "notify-action-needed"
type NotificationSoundSnapshot = {
  exportReady: boolean
  sessionId: string | null
  sessionState: SessionState
}

const notificationSoundSources: Record<NotificationSoundEvent, string> = {
  "notify-success": assetUrl("assets/sounds/notify-success.wav"),
  "notify-action-needed": assetUrl("assets/sounds/notify-action-needed.wav"),
}
const IDLE_CAROUSEL_INTERVAL_MS = 10_000
// Первая самостоятельная попытка продолжить — через полминуты после остановки,
// дальше пауза удваивается до двух минут. Проверка каждый раз открывает свежую
// рабочую вкладку, поэтому чаще её звать незачем.
const COMMAND_WAIT_WATCHDOG_MS = 8_000
const SELF_RECOVERY_FIRST_DELAY_MS = 30_000
const SELF_RECOVERY_MAX_DELAY_MS = 120_000
const NARROW_COUNTER_TOAST_ID = "nn.narrow_counter_panel"
// Ниже этой ширины колонки подписи счётчиков начинают обрезаться (замерено на 138px);
// 150px — ближайшая безопасная граница.
const NARROW_COUNTER_COLUMN_MIN_PX = 150
const ONBOARDING_ANNOTATIONS = ["mode", "start"] as const
const ONBOARDING_ANNOTATIONS_STORAGE_KEY = "nn.onboarding.dismissed-annotations.v1"
type OnboardingAnnotation = typeof ONBOARDING_ANNOTATIONS[number]

function readDismissedOnboardingAnnotations(): ReadonlySet<OnboardingAnnotation> {
  try {
    const stored = JSON.parse(window.localStorage.getItem(ONBOARDING_ANNOTATIONS_STORAGE_KEY) ?? "[]")
    return new Set(Array.isArray(stored) ? stored.filter((value): value is OnboardingAnnotation => ONBOARDING_ANNOTATIONS.includes(value)) : [])
  } catch {
    return new Set()
  }
}

function writeDismissedOnboardingAnnotations(annotations: ReadonlySet<OnboardingAnnotation>): void {
  window.localStorage.setItem(ONBOARDING_ANNOTATIONS_STORAGE_KEY, JSON.stringify([...annotations]))
}
const idleCarouselSlides = ["idle-guide", "idle-community"] as const
const communityLinks = [
  { label: "Telegram", href: "https://t.me/nn_career", icon: assetUrl("assets/community/Telegram_logo.svg") },
] as const
function beginnerGuideSections(nativeBrowser: boolean): Array<{ body?: string[]; items?: string[]; title: string }> {
  const beforeStartItems = nativeBrowser
    ? [
        "откройте нужный HH-аккаунт и войдите на сайт как обычно",
        "откройте DeepSeek-аккаунт и войдите для AI-режимов",
        "в верхней части встроенной панели NN выберите оба рабочих аккаунта",
      ]
    : [
        "установите NN через Load unpacked из папки dist",
        "откройте и авторизуйте сайт вакансий",
        "откройте и авторизуйте DeepSeek для AI-режимов",
        "подготовьте локальную папку данных NN",
      ]
  const firstRunBody = nativeBrowser
    ? ["NN Browser сам использует локальную папку приложения. Результаты, журналы и отчеты остаются на этом компьютере, поэтому выбирать техническую папку при первом запуске не нужно."]
    : ["В приветственном окне выберите папку данных. Это обязательный шаг: туда NN сохраняет результаты, журналы и отчеты."]
  return [
  {
    title: "Что получится в конце",
    body: ["NN соберет вакансии, уберет очевидный шум, отдаст подходящий контекст в DeepSeek, подготовит письма и в полном режиме отправит безопасные отклики."],
    items: ["сложные случаи попадут в «Нужно внимание»", "после работы будут результаты, журнал и итоговый отчет"],
  },
  {
    title: "Перед началом",
    items: beforeStartItems,
  },
  {
    title: nativeBrowser ? "Локальные данные" : "Первый запуск",
    body: firstRunBody,
  },
  {
    title: "Профиль",
    body: ["Заполните профиль простыми словами. Важно не идеальное резюме, а понятное рыночное предложение."],
    items: ["что вы ищете", "чем вы полезны", "ожидания по деньгам и условиям", "стоп-факторы", "контакты"],
  },
  {
    title: "Что хотите получить",
    body: ["При первом запуске NN спросит цель. «Найти вакансии и откликаться» — полный путь; «Подобрать и показать» — осторожный прогон без отправки; «Только собрать вакансии» — выгрузка в таблицу."],
  },
  {
    title: "Запуск",
    body: ["Нажмите кнопку старта и пройдите шаги запуска сверху вниз: DeepSeek, профиль, источник, фильтры, границы откликов, резюме и финальная проверка."],
  },
  {
    title: "Источник вакансий",
    body: ["Самый простой путь: откройте нужную выдачу на сайте вакансий и дайте NN взять ее как источник."],
    items: ["если есть файл, загрузите TXT, CSV или XLSX", "TXT может содержать ссылки внутри обычного текста", "CSV/XLSX лучше давать с колонкой url или ссылка"],
  },
  {
    title: "Границы откликов",
    body: ["Для первого живого запуска лучше выбрать осторожные настройки: откликаться только на хорошие вакансии, поставить умеренный дневной лимит и оставить понятное рабочее окно."],
  },
  {
    title: "Тесты и резюме",
    body: ["На первом запуске безопаснее оставлять тесты в «Нужно внимание» и выбрать одно резюме. Когда основной путь проверен, можно включать автопрохождение поддерживаемых тестов и смысловой выбор резюме."],
  },
  {
    title: "Во время работы",
    body: ["Смотрите на счетчики, таймеры и журнал. Ожидание DeepSeek, загрузки страницы, расписания или восстановления сети само по себе не значит, что все сломалось."],
  },
  {
    title: "Если появилась проблема",
    body: ["Прочитайте текст проблемы, откройте нужную вкладку, решите вопрос вручную и нажмите проверку проблемы в NN."],
  },
  {
    title: "После завершения",
    items: ["посмотрите краткий итог на главном экране панели", "откройте полный отчет", "проверьте вкладку «Результаты»", "разберите очередь «Нужно внимание»"],
  },
  ]
}

type RuntimeLedgerEvent = CockpitControllerStore["runtimeEventLedger"][number] | undefined

function runtimeEventReason(event: RuntimeLedgerEvent): string {
  if (typeof event?.payload !== "object" || event.payload === null || !("reason" in event.payload)) return ""
  return userFacingUiReason(String((event.payload as { reason?: unknown }).reason ?? ""))
}

function userFacingUiReason(value: string | null | undefined): string {
  const text = value?.trim() ?? ""
  if (!text) return ""
  if (text === "cap_collect_not_enabled") return "Сбор вакансий ещё не прошёл проверку готовности."
  if (text === "cap_ai_processing_not_enabled") return "ИИ-анализ ещё не прошёл проверку готовности."
  if (text === "cap_response_submit_not_enabled") return "Автоотклик ещё не прошёл полную проверку отправки."
  if (looksLikeTechnicalUiCopy(text)) return ""
  return text
}

function looksLikeTechnicalUiCopy(value: string): boolean {
  return /\b(?:runtime|provider|route|reasonCode|command=|status=|cap[._\s-]|not enabled|in_progress|succeeded|failed|paused_by|failed_with|restarted_by)\b/i.test(value)
    || /\b[a-z0-9]+(?:_[a-z0-9]+)+\b/i.test(value)
}

function blockerProjectionForSurface(projection: RuntimeBlockerProjection, nativeBrowser: boolean): RuntimeBlockerProjection {
  if (!nativeBrowser || projection.code !== "missing_permission") return projection
  return {
    ...projection,
    label: "NN не видит страницу",
    title: "NN не видит страницу",
    stopped: "Остановлен текущий шаг в рабочей вкладке.",
    body: "Страница открыта, но встроенная панель NN не смогла безопасно прочитать её состояние.",
    done: "NN уже повторно проверил связь с рабочей вкладкой.",
    risk: "Без подтверждённой связи NN не будет читать страницу или выполнять действия вслепую.",
    steps: ["Обновите рабочую вкладку и дождитесь её полной загрузки.", "Если не помогло, перезапустите NN Browser и попробуйте снова."],
    check: "Проблема устранена, когда рабочая страница загрузилась и NN снова распознаёт её состояние.",
  }
}

export default function App({ nativeBrowser = false, nativeColorScheme, nativeCommandBarContainer, nativeCommandBarInert = false, nativeDeepSeekAccounts = [], nativeDeepSeekSettingsBySpaceId = {}, nativeHhAccountConnected = false, nativeOnboardingMode = false, nativeSettingsRequest = 0, nativeThemeSource, nativeWorkspacePath, onNativeConnectService, onNativeInspectDeepSeekAccounts, onNativeModalOpenChange, onNativeOpenDeepSeekAccount, onNativeThemeChange }: AppProps) {
  const cockpitController = useCockpitController()
  const cockpitState = cockpitController.cockpitState
  const [panelAccessGranted, setPanelAccessGranted] = useState(() => readPanelLoginSession())
  const [nativeWelcomeOpen, setNativeWelcomeOpen] = useState(() => PANEL_LOGIN_ENABLED && nativeBrowser && !readNativeWelcomeSeen())
  const [overlay, setOverlay] = useState<OverlayKey>(null)
  const [dockTab, setDockTab] = useState<DockTab>("settings")
  const [settingsDraft, setSettingsDraft] = useState<SettingsDialogState | null>(null)
  const [pendingRuntimeCommand, setPendingRuntimeCommand] = useState<PendingRuntimeCommand>(null)
  const [dismissedOnboardingAnnotations, setDismissedOnboardingAnnotations] = useState<ReadonlySet<OnboardingAnnotation>>(readDismissedOnboardingAnnotations)
  const lastNotificationSoundSnapshot = useRef<NotificationSoundSnapshot | null>(null)
  const overlayReturnFocus = useRef<HTMLElement | null>(null)
  const onboardingStartOpened = useRef(false)
  const dispatchCockpitCommand = (command: CockpitUiCommand) => cockpitController.dispatchCockpitCommand(command)
  useLayoutEffect(() => {
    if (!nativeBrowser || !nativeWorkspacePath || cockpitState.workspace.folder?.pathLabel === nativeWorkspacePath) return
    void dispatchCockpitCommand({ type: "workspace.select_first_run_folder", folder: { name: "NN Browser", pathLabel: nativeWorkspacePath } })
  }, [cockpitState.workspace.folder?.pathLabel, nativeBrowser, nativeWorkspacePath])
  const projection = cockpitController.selectCockpitRuntimeViewProjection()
  const dashboard = cockpitController.selectDashboardSettings()
  const effectiveSettings = settingsDraft ?? cockpitState.settings
  const settingsDialogValue = nativeBrowser && nativeThemeSource
    ? { ...effectiveSettings, general: { ...effectiveSettings.general, themeMode: nativeThemeSource } }
    : effectiveSettings
  const hello = cockpitController.selectHelloGate() !== "none"
  const sessionLocked = Boolean(cockpitController.store.activeSessionId)
  const globalBlockerModalOpen = !hello && shouldOpenGlobalBlockerSurface(
    cockpitController.store.activeSessionId,
    cockpitState.globalBlocker?.surfaceOpen,
    projection,
  )
  // Пробовать продолжить самостоятельно имеет смысл только там, где проверка
  // действительно открывает рабочие вкладки, то есть в приложении, и только пока
  // остановка реально висит на активной сессии.
  const blockerSelfRecoveryEligible = nativeBrowser && globalBlockerModalOpen && Boolean(cockpitState.globalBlocker)
  const controls = projection.controls
  // Занятость — защита от второго нажатия, а не приговор кнопке. Когда рантайм
  // ведет одиннадцать потоков сразу, ответ на команду приходит с задержкой, а
  // если процесс занят целиком — не приходит вовсе. Кнопка при этом оставалась
  // выключенной сколько угодно долго и выглядела сломанной. Теперь через
  // несколько секунд она снова доступна: повторное нажатие безопаснее, чем
  // навсегда мертвая кнопка.
  const commandInFlight = pendingRuntimeCommand !== null || Boolean(controls.pendingCommand)
  const [commandWaitExpired, setCommandWaitExpired] = useState(false)
  useEffect(() => {
    setCommandWaitExpired(false)
    if (!commandInFlight) return undefined
    const id = window.setTimeout(() => setCommandWaitExpired(true), COMMAND_WAIT_WATCHDOG_MS)
    return () => window.clearTimeout(id)
  }, [commandInFlight, controls.pendingCommand, pendingRuntimeCommand])
  const controlsBusy = commandInFlight && !commandWaitExpired
  const blockerParked = sessionLocked && Boolean(cockpitState.globalBlocker && !cockpitState.globalBlocker.surfaceOpen)
  const cockpitSurfaceInert = !hello && (globalBlockerModalOpen || overlay !== null)
  // Режим заблокирован только живой сессией. Во всех остальных состояниях,
  // включая завершённую и прерванную сессию, выбор принадлежит пользователю.
  const runSessionLive = isRunSessionLive(controls)
  const runMode = runSessionLive ? projection.runMode : cockpitState.draftRunSettings.runMode
  const profileIncomplete = [
    cockpitState.settings.candidateProfile.searchStrategy,
    cockpitState.settings.candidateProfile.marketOffer,
    cockpitState.settings.candidateProfile.desiredPrice,
    cockpitState.settings.candidateProfile.stopFactors,
    cockpitState.settings.candidateProfile.contacts,
  ].some((value) => !value.trim())
  const onboardingEligible = !cockpitSurfaceInert && !nativeCommandBarInert && projection.analytics.done === 0 && (nativeBrowser
    ? nativeOnboardingMode || profileIncomplete && cockpitState.startHistory.length === 0
    : projection.visualState === "idle" && projection.collection.found === 0 && projection.analytics.total === 0 && projection.responses.sent24h === 0)
  // Первый запуск: человек ещё ничего не сохранял и ни разу не стартовал. Здесь
  // спрашиваем цель и сеем осторожные значения; дальше решает сам пользователь.
  const firstRunSetup = cockpitState.startHistory.length === 0 && !settingsContainUserData(cockpitState.settings)
  const deepSeekReady = nativeDeepSeekAccounts.some((account) => account.status === "ready")
  const onboardingAnnotation = onboardingEligible
    ? ONBOARDING_ANNOTATIONS.find((annotation) => !dismissedOnboardingAnnotations.has(annotation)) ?? null
    : null
  const dismissOnboardingAnnotation = (annotation: OnboardingAnnotation) => {
    setDismissedOnboardingAnnotations((current) => {
      if (current.has(annotation)) return current
      const next = new Set(current).add(annotation)
      writeDismissedOnboardingAnnotations(next)
      return next
    })
  }
  const dismissAllOnboardingAnnotations = () => {
    if (!onboardingAnnotation) return
    const next = new Set<OnboardingAnnotation>(ONBOARDING_ANNOTATIONS)
    writeDismissedOnboardingAnnotations(next)
    setDismissedOnboardingAnnotations(next)
  }
  const handleVerifyResult = useEffectEvent(() => {
    dispatchCockpitCommand({ type: "blocker.verification_tick" })
  })

  useLayoutEffect(() => {
    if (nativeBrowser) onNativeModalOpenChange?.(!hello && (overlay !== null || globalBlockerModalOpen))
  }, [globalBlockerModalOpen, hello, nativeBrowser, onNativeModalOpenChange, overlay])

  useEffect(() => () => onNativeModalOpenChange?.(false), [onNativeModalOpenChange])

  const simpleModal: ModalKey = !hello && !globalBlockerModalOpen && overlay === "report" ? overlay : null
  const closeOverlay = () => {
    setOverlay(null)
    const target = overlayReturnFocus.current
    overlayReturnFocus.current = null
    window.requestAnimationFrame(() => {
      if (target?.isConnected) target.focus({ preventScroll: true })
    })
  }

  const openOverlay = (next: OverlayKey) => {
    if (next !== "journal" && sessionLocked && cockpitState.globalBlocker?.surfaceOpen) {
      toast("Сначала нужно решить общую проблему, которая остановила сессию.")
      return false
    }
    if (!hello) {
      const show = () => {
        if (overlay === null && document.activeElement instanceof HTMLElement) overlayReturnFocus.current = document.activeElement
        setOverlay(next)
      }
      const details = next === "journal" ? "journal" : next === "report" ? "results" : null
      show()
      if (details) void cockpitController.loadRuntimeDetails(details).catch(() => {
        toast.error(details === "journal" ? "Не удалось прочитать полный журнал." : "Не удалось прочитать полные результаты.")
      })
    }
    return true
  }

  useEffect(() => {
    if (!nativeBrowser || !onboardingEligible || hello || globalBlockerModalOpen || overlay !== null || onboardingStartOpened.current) return
    onboardingStartOpened.current = true
    setOverlay(firstRunSetup ? "goal" : "start")
  }, [firstRunSetup, globalBlockerModalOpen, hello, nativeBrowser, onboardingEligible, overlay])

  const openSettings = (tab: DockTab) => {
    if (hello) return
    const show = () => {
      if (overlay === null && document.activeElement instanceof HTMLElement) overlayReturnFocus.current = document.activeElement
      setDockTab(tab)
      setSettingsDraft(cockpitState.settings)
      setOverlay("settings")
    }
    if (tab === "results") void cockpitController.loadRuntimeDetails("results").then(show, () => {
      toast.error("Не удалось прочитать полные результаты.")
    })
    else show()
  }

  /* Настройки открываются из бургер-меню браузера — там же, где тема и прочее
     общебраузерное. Отдельной кнопки в узкой панели для этого больше нет.
     Счётчик приходит из оболочки: каждое новое значение — новое обращение. */
  const requestSettingsFromShell = useEffectEvent(() => openSettings("settings"))
  useEffect(() => {
    if (nativeSettingsRequest > 0) requestSettingsFromShell()
  }, [nativeSettingsRequest])

  const updateDashboard = (patch: Partial<DashboardSettings>) => {
    if (cockpitController.store.activeSessionId) {
      toast(LOCKED_CONTROL_CHANGE_REJECTED_COPY)
      return
    }
    if (patch.duplicateResponsePolicy) dispatchCockpitCommand({ type: "draft_run_settings.set_duplicate_response_policy", value: patch.duplicateResponsePolicy })
    if (patch.routeResponsePolicy) dispatchCockpitCommand({ type: "draft_run_settings.set_route_response_policy", value: patch.routeResponsePolicy })
    if (patch.dailyResponseLimit !== undefined) dispatchCockpitCommand({ type: "draft_run_settings.set_daily_response_limit", value: patch.dailyResponseLimit })
  }

  const reconnectWorkspace = () => {
    const folder = cockpitState.workspace.folder
    if (!folder) {
      toast("Сначала выберите папку данных NN.")
      return
    }
    dispatchCockpitCommand({ type: RUNTIME_COMMAND_ID_MAP.reconnectWorkspace, folder })
    toast.success("Папка данных переподключена")
  }

  const testNotificationSound = async () => {
    try {
      await playNotificationSound("notify-success")
      toast.success("Звук работает")
    } catch {
      toast.error("Браузер заблокировал звук. Нажмите в панели NN и попробуйте проверку снова.")
    }
  }

  const deleteLocalProductData = async (scope: "settings" | "session_artifacts" | "all_local_product_data") => {
    try {
      await dispatchCockpitCommand({ type: RUNTIME_COMMAND_ID_MAP.deleteLocalProductData, scope })
      toast.success(scope === "settings" ? "Настройки интерфейса сброшены" : scope === "session_artifacts" ? "Артефакты текущей сессии сброшены" : "Текущая сессия и настройки сброшены")
    } catch {
      toast.error("Не удалось сбросить локальное состояние NN")
    }
  }

  const exportDiagnostics = async () => {
    let detailedProjection: CockpitRuntimeViewProjection
    try {
      detailedProjection = await cockpitController.loadRuntimeDetails("all")
    } catch {
      toast.error("Не удалось прочитать полный журнал и результаты. Диагностика не сохранена.")
      return
    }
    const generatedAt = new Date()
    const sessionId = detailedProjection.identity?.sessionId ?? "unknown-session"
    const content = JSON.stringify({
      generatedAt: generatedAt.toISOString(),
      sessionId,
      projection: detailedProjection,
      workspace: cockpitState.workspace,
      journalEvents: detailedProjection.journalEvents,
      releaseVerdict: detailedProjection.releaseVerdict,
      missingReadinessGates: detailedProjection.missingReadinessGates,
      supportDiagnostics: detailedProjection.supportDiagnostics,
    }, null, 2)
    download(
      new Blob([content], { type: "application/json;charset=utf-8" }),
      `NN_diagnostics_${safeExportToken(sessionId)}_${exportTimestampToken(generatedAt)}.json`,
    )
    if (detailedProjection.supportDiagnostics?.traceHealth.status === "degraded") {
      toast.warning("Диагностический журнал записан не полностью", {
        description: "Пакет сохранён с отметкой о сбое записи и безопасным доступным хвостом журнала.",
      })
    }
  }

  const startSession = async (snapshot: CockpitStartSnapshot) => {
    let next: CockpitControllerStore
    try {
      setPendingRuntimeCommand(RUNTIME_COMMAND_ID_MAP.startOrResume)
      next = await dispatchCockpitCommand({
        type: RUNTIME_COMMAND_ID_MAP.startOrResume,
        snapshot: withSavedStartSettings(snapshot, cockpitState.settings, nativeDeepSeekSettingsBySpaceId),
      })
    } catch (error) {
      toast.error(error instanceof Error ? `Старт не отправился: ${userFacingUiReason(error.message) || "связь с NN недоступна."}` : "Старт не отправился: связь с NN недоступна.")
      return false
    } finally {
      setPendingRuntimeCommand(null)
    }
    const lastEvent = next.runtimeEventLedger.at(-1)
    if (lastEvent?.kind !== "session_started") {
      const reason = runtimeEventReason(lastEvent)
      if (lastEvent?.kind === "runtime_blocked_after_start") {
        toast.error(reason ? `Сессия остановилась: ${reason}` : "Сессия остановилась: нужно проверить журнал.")
        return false
      }
      toast.error(reason ? `Старт пока недоступен: ${reason}` : "Старт пока недоступен.")
      return false
    }
    clearStartWizardProfileDraft()
    closeOverlay()
    toast.success("Сессия запущена")
    return true
  }

  const pauseSession = async () => {
    try {
      setPendingRuntimeCommand(RUNTIME_COMMAND_ID_MAP.pauseSession)
      const next = await dispatchCockpitCommand({ type: RUNTIME_COMMAND_ID_MAP.pauseSession })
      const lastEvent = next.runtimeEventLedger.at(-1)
      if (lastEvent?.kind !== "session_paused") {
        const reason = runtimeEventReason(lastEvent)
        toast.error(reason || "Пауза сейчас недоступна.")
      }
    } catch (error) {
      toast.error(error instanceof Error ? `Пауза не отправилась: ${userFacingUiReason(error.message) || "связь с NN недоступна."}` : "Пауза не отправилась: связь с NN недоступна.")
    } finally {
      setPendingRuntimeCommand(null)
    }
  }

  const resumeSession = async () => {
    try {
      setPendingRuntimeCommand(RUNTIME_COMMAND_ID_MAP.startOrResume)
      const next = await dispatchCockpitCommand({ type: RUNTIME_COMMAND_ID_MAP.startOrResume })
      const lastEvent = next.runtimeEventLedger.at(-1)
      if (lastEvent?.kind !== "session_resumed") {
        const reason = runtimeEventReason(lastEvent)
        toast.error(reason || "Продолжение сейчас недоступно.")
      }
    } catch (error) {
      toast.error(error instanceof Error ? `Продолжение не отправилось: ${userFacingUiReason(error.message) || "связь с NN недоступна."}` : "Продолжение не отправилось: связь с NN недоступна.")
    } finally {
      setPendingRuntimeCommand(null)
    }
  }

  const resetSession = async () => {
    try {
      setPendingRuntimeCommand(RUNTIME_COMMAND_ID_MAP.restartSession)
      const next = await dispatchCockpitCommand({ type: RUNTIME_COMMAND_ID_MAP.restartSession })
      const lastEvent = next.runtimeEventLedger.at(-1)
      if (lastEvent?.kind !== "session_restarted") {
        const reason = runtimeEventReason(lastEvent)
        toast.error(reason || "Сброс сейчас недоступен.")
        return
      }
      toast.success("Сессия сброшена")
    } catch (error) {
      toast.error(error instanceof Error ? `Сброс не отправился: ${userFacingUiReason(error.message) || "связь с NN недоступна."}` : "Сброс не отправился: связь с NN недоступна.")
    } finally {
      setPendingRuntimeCommand(null)
    }
  }

  useEffect(() => {
    // В приложении итог проверки приносит сам runtime: он открывает свежую
    // вкладку и пробует работу. Имитация ниже нужна только предпросмотру без
    // runtime — иначе она «снимала» бы остановку, которой на деле никто не снял.
    if (nativeBrowser) return
    if (cockpitState.globalBlocker?.verifierState.status !== "checking") return
    const id = window.setTimeout(() => handleVerifyResult(), 650)
    return () => window.clearTimeout(id)
  }, [cockpitState.globalBlocker?.verificationAttempts, cockpitState.globalBlocker?.verifierState.status, nativeBrowser])

  // Остановка — не приговор: NN сам открывает свежие рабочие вкладки и пробует
  // продолжить обычную работу, не дожидаясь, пока человек нажмёт проверку. Окно
  // при этом остаётся на месте и показывает ожидание. Пауза между попытками
  // растёт, чтобы не долбить сайт: полминуты, минута, две — и дальше по две.
  const blockerRetryAttempt = cockpitState.globalBlocker?.verificationAttempts ?? 0
  const blockerRetryPending = cockpitState.globalBlocker?.verifierState.status === "checking"
  useEffect(() => {
    if (!blockerSelfRecoveryEligible || blockerRetryPending) return undefined
    const delayMs = Math.min(SELF_RECOVERY_MAX_DELAY_MS, SELF_RECOVERY_FIRST_DELAY_MS * 2 ** Math.min(blockerRetryAttempt, 2))
    const id = window.setTimeout(() => {
      dispatchCockpitCommand({ type: RUNTIME_COMMAND_ID_MAP.verifyBlockerResolution })
    }, delayMs)
    return () => window.clearTimeout(id)
  }, [blockerRetryAttempt, blockerRetryPending, blockerSelfRecoveryEligible])

  useEffect(() => {
    const root = document.documentElement
    const themeMode = nativeBrowser && nativeColorScheme ? nativeColorScheme : effectiveSettings.general.themeMode
    const applyTheme = (theme: "dark" | "light") => {
      root.dataset.theme = theme
      root.style.colorScheme = theme
    }
    if (themeMode === "system") {
      const media = window.matchMedia("(prefers-color-scheme: dark)")
      const applySystemTheme = () => applyTheme(media.matches ? "dark" : "light")
      applySystemTheme()
      media.addEventListener?.("change", applySystemTheme)
      return () => media.removeEventListener?.("change", applySystemTheme)
    }
    applyTheme(themeMode)
    return undefined
  }, [effectiveSettings.general.themeMode, nativeBrowser, nativeColorScheme])

  useEffect(() => {
    if (effectiveSettings.general.soundsEnabled) preloadNotificationSounds()
  }, [effectiveSettings.general.soundsEnabled])

  useEffect(() => {
    const current: NotificationSoundSnapshot = {
      exportReady: projection.exportReadiness.ready,
      sessionId: projection.identity?.sessionId ?? null,
      sessionState: projection.sessionState,
    }
    const previous = lastNotificationSoundSnapshot.current
    lastNotificationSoundSnapshot.current = current
    if (!previous || !effectiveSettings.general.soundsEnabled) return
    const event = notificationSoundEvent(previous, current)
    if (!event) return
    void playNotificationSound(event).catch(() => toast.error("Браузер заблокировал звук уведомления. Проверьте звуки в настройках NN."))
  }, [effectiveSettings.general.soundsEnabled, projection.exportReadiness.ready, projection.identity?.sessionId, projection.sessionState])

  const nativeWelcome = nativeWelcomeOpen && typeof document !== "undefined"
    ? createPortal(<PrivetBootSplash onDone={() => {
        writeNativeWelcomeSeen()
        setNativeWelcomeOpen(false)
      }} />, document.body)
    : null

  if (PANEL_LOGIN_ENABLED && nativeBrowser && !panelAccessGranted) {
    return <>
      <LoginGate onSuccess={() => {
        writePanelLoginSession()
        setPanelAccessGranted(true)
      }} />
      {nativeWelcome}
    </>
  }

  const openStartFlow = () => {
    dismissAllOnboardingAnnotations()
    openOverlay(firstRunSetup ? "goal" : "start")
  }
  const firstRunSteps: FirstRunStep[] = onNativeConnectService ? [
    {
      id: "hh",
      title: "Подключить аккаунт hh.ru",
      note: "Откроется обычная страница входа. Вход останется на этом компьютере.",
      done: nativeHhAccountConnected,
      actionLabel: "Открыть hh.ru",
      onAction: () => onNativeConnectService("hh"),
    },
    {
      id: "deepseek",
      title: "Подключить аккаунт DeepSeek",
      note: "Хватит одного бесплатного аккаунта: он оценивает вакансии и готовит письма.",
      done: deepSeekReady,
      actionLabel: "Открыть DeepSeek",
      onAction: () => onNativeConnectService("deepseek"),
    },
    {
      id: "profile",
      title: "Рассказать о себе",
      note: "Несколько коротких ответов: что ищете, чем полезны, что вам не подходит.",
      done: !profileIncomplete,
      actionLabel: "Заполнить",
      onAction: openStartFlow,
    },
  ] : []
  const firstRunChecklist = nativeBrowser && onboardingEligible && firstRunSteps.length
    ? <FirstRunChecklist onStart={openStartFlow} steps={firstRunSteps} />
    : null

  const commandBar = (
    <header className="sticky-session" data-testid="sidepanel_command_bar" data-visual-state={projection.visualState} data-onboarding-step={onboardingAnnotation ?? undefined} inert={cockpitSurfaceInert || nativeCommandBarInert ? true : undefined} aria-hidden={cockpitSurfaceInert || nativeCommandBarInert ? true : undefined}>
      <CommandBar
        controls={controls}
        controlsBusy={controlsBusy}
        pendingCommand={pendingRuntimeCommand ?? controls.pendingCommand ?? null}
        portalContainer={nativeCommandBarContainer ?? undefined}
        runMode={runMode}
        onboardingAnnotation={onboardingAnnotation}
        onDismissOnboardingAnnotation={dismissOnboardingAnnotation}
        projection={projection}
        onJournal={() => openOverlay("journal")}
        onMode={(value) => {
          // Тот же признак, что и у отображаемого значения: иначе выбор молча
          // уходил бы в черновик, а селектор отщёлкивал обратно.
          if (runSessionLive) toast(LOCKED_CONTROL_CHANGE_REJECTED_COPY)
          else dispatchCockpitCommand({ type: "draft_run_settings.set_run_mode", runMode: value })
          dismissOnboardingAnnotation("mode")
        }}
        onPause={() => { void pauseSession() }}
        onReopenBlocker={() => dispatchCockpitCommand({ type: "blocker.reopen" })}
        onRestart={() => openOverlay("restart")}
        onResume={() => { void resumeSession() }}
        onStart={openStartFlow}
        blockerParked={blockerParked}
      />
    </header>
  )

  return (
    <Tooltip.Provider delayDuration={160}>
      {nativeWelcome}
      <Toaster
        className={`nn-toaster${nativeBrowser ? " nn-toaster-native" : ""}`}
        closeButton
        richColors
        position={nativeBrowser ? "bottom-right" : "top-center"}
        offset={nativeBrowser ? 16 : undefined}
        theme={nativeBrowser ? nativeColorScheme : effectiveSettings.general.themeMode}
        toastOptions={{ className: "nn-toast" }}
      />
      <a className="sr-only focus:not-sr-only" href="#cockpit-content">
        Перейти к содержимому
      </a>
      <div className={`app-shell state-${projection.visualState}`} data-native-browser={nativeBrowser || undefined} data-native-command-bar={nativeBrowser && nativeCommandBarContainer ? true : undefined} data-testid="sidepanel_app_shell">
        <div className="cockpit-host" inert={hello ? true : undefined} aria-hidden={hello ? true : undefined}>
          {nativeBrowser && nativeCommandBarContainer ? createPortal(commandBar, nativeCommandBarContainer) : commandBar}

          <main id="cockpit-content" tabIndex={-1} className="runtime-surface" data-testid="runtime_surface" inert={cockpitSurfaceInert ? true : undefined} aria-hidden={cockpitSurfaceInert ? true : undefined}>
            {projection.runMode !== "collect" && projection.deepSeekPool.accounts.length ? <DeepSeekPoolLiveStatus accounts={nativeDeepSeekAccounts} pool={projection.deepSeekPool} /> : null}
            <CounterPanel compact={nativeBrowser} runMode={runMode} onSettings={updateDashboard} projection={projection} settings={dashboard} />
            <Sep className="surface-separator" />
            <Companion checklist={firstRunChecklist} onGuide={() => setOverlay("guide")} onReport={() => openOverlay("report")} projection={projection} />
          </main>

          <ModalHost
            deepSeekAccounts={nativeDeepSeekAccounts}
            modal={simpleModal}
            nativeBrowser={nativeBrowser}
            onOpen={(next) => (next ? openOverlay(next) : closeOverlay())}
            onRetryManualResponse={(vacancyId) => dispatchCockpitCommand({ type: "manual_response.requeue_item", vacancyId })}
            onExportReportText={cockpitController.exportReportText}
            projection={projection}
          />

          <JournalSurfaceDialog
            events={projection.journalEvents}
            modal
            results={(
              <ResultsTableView
                {...buildRuntimeResultsTableProjection(projection)}
                onAddUnwantedEmployerRule={(rule) => dispatchCockpitCommand({ type: RUNTIME_COMMAND_ID_MAP.addUnwantedEmployerRule, employerRule: rule })}
                onAddUnwantedKeywordRule={(rule) => dispatchCockpitCommand({ type: RUNTIME_COMMAND_ID_MAP.addUnwantedKeywordRule, keywordRule: rule })}
                variant="section"
              />
            )}
            onOpenChange={(open) => (open ? openOverlay("journal") : closeOverlay())}
            open={!hello && !globalBlockerModalOpen && overlay === "journal"}
          />

          <StartGoalDialog
            modal={!nativeBrowser}
            onChoose={(runMode) => {
              dispatchCockpitCommand({ type: "draft_run_settings.set_run_mode", runMode })
              setOverlay("start")
            }}
            onOpenChange={(open) => (open ? openOverlay("goal") : closeOverlay())}
            open={!hello && !globalBlockerModalOpen && overlay === "goal"}
          />

          <StartModalHost
            deepSeekAccounts={nativeDeepSeekAccounts}
            nativeBrowser={nativeBrowser}
            runMode={cockpitState.draftRunSettings.runMode}
            safeFirstRun={firstRunSetup}
            onAiConsentDeclined={() => {
              dispatchCockpitCommand({ type: "ai_data_transfer_consent.decline" })
              toast("Запуск переключен в режим только сбора.")
            }}
            onClose={closeOverlay}
            onConnectDeepSeekAccount={onNativeConnectService ? () => {
              closeOverlay()
              onNativeConnectService("deepseek")
            } : undefined}
            onInspectDeepSeekAccounts={onNativeInspectDeepSeekAccounts}
            onOpenDeepSeekAccount={onNativeOpenDeepSeekAccount ? (spaceId) => {
              closeOverlay()
              onNativeOpenDeepSeekAccount(spaceId)
            } : undefined}
            onStart={startSession}
            open={!hello && !globalBlockerModalOpen && overlay === "start"}
            cockpitState={cockpitState}
          />

          <SettingsDialog
            activeTab={dockToSettingsTab[dockTab]}
            forcedTheme={nativeBrowser ? nativeColorScheme : undefined}
            modal
            onActiveTabChange={(tab) => setDockTab(settingsToDockTab[tab])}
            onAddUnwantedEmployerRule={(employerRule) => {
              dispatchCockpitCommand({ type: RUNTIME_COMMAND_ID_MAP.addUnwantedEmployerRule, employerRule })
              toast.success("Работодатель добавлен в фильтры")
            }}
            onAddUnwantedKeywordRule={(keywordRule) => {
              dispatchCockpitCommand({ type: RUNTIME_COMMAND_ID_MAP.addUnwantedKeywordRule, keywordRule })
              toast.success("Фраза добавлена в фильтры")
            }}
            onChange={(nextSettings) => {
              if (nativeBrowser && onNativeThemeChange && nextSettings.general.themeMode !== nativeThemeSource) {
                onNativeThemeChange(nextSettings.general.themeMode)
              }
              setSettingsDraft(nextSettings)
            }}
            onDeleteLocalProductData={deleteLocalProductData}
            onExportDiagnostics={exportDiagnostics}
            onOpenChange={(open) => {
              if (open) {
                setSettingsDraft(cockpitState.settings)
                openOverlay("settings")
              } else {
                closeOverlay()
                setSettingsDraft(null)
              }
            }}
            onSave={(settings) => {
              dispatchCockpitCommand({ type: "settings.save", settings })
              setSettingsDraft(null)
              toast.success("Настройки сохранены")
            }}
            open={!hello && !globalBlockerModalOpen && overlay === "settings"}
            onReconnectWorkspace={nativeBrowser ? undefined : reconnectWorkspace}
            onTestNotificationSound={() => { void testNotificationSound() }}
            resultsTable={buildRuntimeResultsTableProjection(projection)}
            sessionLocked={sessionLocked}
            value={settingsDialogValue}
            visibleTabs={["general_settings"]}
            workspace={cockpitState.workspace}
          />

          <RestartDialog
            modal={!nativeBrowser}
            onConfirm={resetSession}
            onOpen={(open) => (open ? openOverlay("restart") : closeOverlay())}
            open={!hello && !globalBlockerModalOpen && overlay === "restart"}
          />

          <BeginnerGuideDialog nativeBrowser={nativeBrowser} onOpenChange={(open) => (open ? setOverlay("guide") : closeOverlay())} open={overlay === "guide"} />

          {cockpitState.globalBlocker ? (
            <GlobalBlockerDialog
              container={nativeBrowser && typeof document !== "undefined" ? document.querySelector<HTMLElement>("[data-nn-native-portal-host]") : undefined}
              modal={!nativeBrowser}
              onLeaveParked={() => {
                closeOverlay()
                dispatchCockpitCommand({ type: "blocker.leave_parked" })
                toast("Сессия припаркована. Для продолжения нажмите кнопку старта.")
              }}
              onOpenJournal={() => {
                dispatchCockpitCommand({ type: "blocker.leave_parked" })
                openOverlay("journal")
              }}
              onOpenProvider={async () => {
                const blocker = cockpitState.globalBlocker
                if (!blocker) return
                const action = externalActionForBlocker(blocker.projection.code)
                if (!action) return
                try {
                  await dispatchCockpitCommand({ type: RUNTIME_COMMAND_ID_MAP.openDeepSeekSurface })
                  toast(`${action.label}: после восстановления нажмите проверку.`)
                } catch {
                  toast.error(`Не удалось открыть выбранный DeepSeek-аккаунт. Откройте его через вкладки браузера и после восстановления нажмите проверку.`)
                }
              }}
              onVerifyResolution={() => {
                closeOverlay()
                dispatchCockpitCommand({ type: RUNTIME_COMMAND_ID_MAP.verifyBlockerResolution })
              }}
              open={globalBlockerModalOpen}
              projection={blockerProjectionForSurface(cockpitState.globalBlocker.projection, nativeBrowser)}
              verifierState={cockpitState.globalBlocker.verifierState}
            />
          ) : null}
        </div>

        <HelloOnboarding
          bootEnabled={!nativeBrowser}
          fixturePreviewStorageKey={null}
          onOpenGuide={() => setOverlay("guide")}
          onCompleteOnboarding={(folder) => dispatchCockpitCommand({ type: "workspace.select_first_run_folder", folder })}
          onWorkspaceFolderChange={(folder) => dispatchCockpitCommand({ type: "workspace.choose_folder", folder })}
          open={hello}
          modal={!nativeBrowser}
          workspaceFolder={cockpitState.workspace.folder}
        />
      </div>
    </Tooltip.Provider>
  )
}

function withSavedStartSettings(snapshot: CockpitStartSnapshot, settings: SettingsDialogState, deepSeekSettingsBySpaceId: AppProps["nativeDeepSeekSettingsBySpaceId"]): CockpitStartSnapshot & {
  deepSeekSettingsBySpaceId: NonNullable<AppProps["nativeDeepSeekSettingsBySpaceId"]>
  responsePacingPolicy: SettingsDialogState["workMode"]["responsePacingPolicy"]
  uiPreferences: {
    denseResultsTable: boolean
    soundEnabled: boolean
    uiPreferencesId: string
  }
} {
  return {
    ...snapshot,
    deepSeekSettingsBySpaceId: deepSeekSettingsBySpaceId ?? {},
    responsePacingPolicy: settings.workMode.responsePacingPolicy,
    uiPreferences: {
      denseResultsTable: false,
      soundEnabled: settings.general.soundsEnabled,
      uiPreferencesId: `ui_preferences_${Date.now()}`,
    },
  }
}

function HandNote({ kind, onDismiss, text }: { kind: OnboardingAnnotation; onDismiss: () => void; text: string }) {
  return (
    <span aria-label="Подсказка по первому запуску" className="hand-note" data-kind={kind} role="note">
      <svg className="hand-note-arrow" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3.2" viewBox="0 0 44 46">
        {kind === "start" ? (
          <>
            <path d="M39 43 C 27 40.5, 15.5 32, 11.5 12.5" />
            <path d="M4.5 19.5 L 11 9.5 L 19.5 17" />
          </>
        ) : (
          <>
            <path d="M5 43 C 17 40.5, 28.5 32, 32.5 12.5" />
            <path d="M24.5 17 L 33 9.5 L 39.5 19.5" />
          </>
        )}
      </svg>
      <span className="hand-note-text"><span>{text}</span><button aria-label="Закрыть подсказку" className="hand-note-dismiss" onClick={onDismiss} type="button">×</button></span>
    </span>
  )
}

function CommandBar({
  blockerParked,
  controls,
  controlsBusy,
  onboardingAnnotation,
  runMode,
  pendingCommand,
  portalContainer,
  onDismissOnboardingAnnotation,
  onJournal,
  onMode,
  onPause,
  onReopenBlocker,
  onRestart,
  onResume,
  onStart,
  projection,
}: {
  blockerParked: boolean
  controls: CockpitRuntimeViewProjection["controls"]
  controlsBusy: boolean
  onboardingAnnotation: OnboardingAnnotation | null
  pendingCommand: PendingRuntimeCommand | string | null
  portalContainer?: HTMLElement
  runMode: RunMode
  projection: CockpitRuntimeViewProjection
  onDismissOnboardingAnnotation: (annotation: OnboardingAnnotation) => void
  onJournal: () => void
  onMode: (value: RunMode) => void
  onPause: () => void
  onReopenBlocker: () => void
  onRestart: () => void
  onResume: () => void
  onStart: () => void
}) {
  const rowContent = selectCommandRowContent(projection.sessionState, controls)
  const sessionActionEnabled = blockerParked || controls.canPause || controls.canResume || controls.canStartFresh
  const disabledReason = userFacingUiReason(controls.disabledReason) || "Команда сейчас недоступна."
  const startPending = pendingCommand === RUNTIME_COMMAND_ID_MAP.startOrResume
  const pausePending = pendingCommand === RUNTIME_COMMAND_ID_MAP.pauseSession
  const restartPending = pendingCommand === RUNTIME_COMMAND_ID_MAP.restartSession
  const pauseAction = !blockerParked && controls.canPause
  return (
    <div className="top-command-bar" data-testid="top_command_bar">
      <div className="global-player">
        <div className="top-zone top-zone-left">
          <div className="player-controls" aria-label="Управление сессией">
            <IconButton
              aria-busy={startPending || pausePending || undefined}
              className="player-primary"
              data-icon={pauseAction ? "pause" : "start"}
              data-testid="start_pause_button"
              data-pending={startPending || pausePending || undefined}
              disabled={controlsBusy || !sessionActionEnabled}
              label={blockerParked ? "Проверить и возобновить" : pausePending ? "Ставим на паузу" : startPending ? (controls.canResume ? "Продолжаем" : "Стартуем") : pauseAction ? "Пауза" : sessionActionEnabled ? "Старт" : disabledReason}
              onClick={() => (blockerParked ? onReopenBlocker() : pauseAction ? onPause() : controls.canResume ? onResume() : onStart())}
              portalContainer={portalContainer}
              src={assetUrl(`assets/icons/player in command bar/player-${pauseAction ? "pause" : "start"}.svg`)}
            />
            <IconButton aria-busy={restartPending || undefined} data-icon="restart" data-pending={restartPending || undefined} data-testid="restart_button" disabled={controlsBusy || !controls.canRestart} label={restartPending ? "Сбрасываем" : controls.canRestart ? "Сбросить" : disabledReason} onClick={onRestart} portalContainer={portalContainer} src={assetUrl("assets/icons/player in command bar/player-restart.svg")} />
            {onboardingAnnotation === "start" ? <HandNote kind="start" onDismiss={() => onDismissOnboardingAnnotation("start")} text="Жми, чтобы начать поиск работы" /> : null}
          </div>
        </div>
        <Sep vertical className="top-separator" />
        {/* Статус сессии живёт здесь, а не отдельной полосой ниже: одна строка
            вместо двух. Все тексты сжимаются с многоточием, поэтому строка не
            может вылезти за край панели независимо от её ширины. */}
        <div className="top-zone top-zone-status" aria-live="polite">
          {rowContent.showStage ? <strong className="top-status-stage" title={projection.stageLabel}>{projection.stageLabel}</strong> : null}
          {rowContent.showProgress ? <span className="top-status-progress" title={projection.vacancyProgress}>{projection.vacancyProgress}</span> : null}
          {isBlockerSessionState(projection.sessionState) ? (
            <button className="status-log-toggle status-problem-toggle" onClick={onReopenBlocker} type="button">
              Проблема
            </button>
          ) : null}
          <button className="status-log-toggle" data-testid="journal_button" onClick={onJournal} type="button">
            Журнал
          </button>
        </div>
        {rowContent.showRunMode ? (
          <div className="top-zone top-zone-right">
            <RunModeSelect onValueChange={onMode} portalContainer={portalContainer} value={runMode} />
            {onboardingAnnotation === "mode" ? <HandNote kind="mode" onDismiss={() => onDismissOnboardingAnnotation("mode")} text="Выбери режим: откликаться на вакансии или только собрать данные" /> : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}

function CounterPanel({
  compact,
  runMode,
  onSettings,
  projection,
  settings,
}: {
  compact: boolean
  runMode: RunMode
  onSettings: (patch: Partial<DashboardSettings>) => void
  projection: CockpitRuntimeViewProjection
  settings: DashboardSettings
}) {
  const analytics = projection.analytics
  const responses = projection.responses
  const collection = projection.collection
  const aiEnabled = runMode !== "collect"
  const responseEnabled = runMode === "collect_plus_process_plus_respond"
  const percent = analytics.total ? Math.round((analytics.done / analytics.total) * 100) : 0
  const extra = Math.max(0, collection.duplicateVacancies - collection.duplicateGroups)
  const excluded = settings.duplicateResponsePolicy === "one_representative_per_duplicate_group" ? collection.duplicateSkipped : 0
  const band = settings.dailyResponseLimit < 50 ? "success" : settings.dailyResponseLimit <= 100 ? "warning" : "danger"
  const responseCandidates = responseCandidateSummary(analytics, settings.routeResponsePolicy)
  const routeTotal = analytics.good + analytics.meh + analytics.bad + analytics.errors
  const pie = `conic-gradient(var(--chart-good) 0 ${degreesForRouteSlice(analytics.good, analytics)}deg,var(--chart-meh) 0 ${degreesForRouteSlice(analytics.good + analytics.meh, analytics)}deg,var(--chart-bad) 0 ${degreesForRouteSlice(analytics.good + analytics.meh + analytics.bad, analytics)}deg,var(--chart-error) 0 360deg)`
  const dashboardRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (compact) {
      toast.dismiss(NARROW_COUNTER_TOAST_ID)
      return undefined
    }
    const dashboard = dashboardRef.current
    if (!dashboard) return
    const expectedCounterColumns = runMode === "collect" ? 1 : runMode === "collect_plus_process" ? 2 : 3
    const updateNarrowWarning = () => {
      // Считаем только колонки-счётчики: разделители занимают собственный трек в 1px,
      // и вместе с ними сетка всегда выглядит шире, чем есть на самом деле.
      const counterTracks = getComputedStyle(dashboard).gridTemplateColumns
        .split(" ")
        .map((track) => Number.parseFloat(track))
        .filter((width) => Number.isFinite(width) && width > 2)
      const tooNarrow = counterTracks.length < expectedCounterColumns
        || counterTracks.some((width) => width < NARROW_COUNTER_COLUMN_MIN_PX)
      if (tooNarrow) {
        toast.warning("Разверните панель шире", {
          id: NARROW_COUNTER_TOAST_ID,
          className: "narrow-counter-toast",
          description: "Потяните границу расширения мышкой, чтобы счетчики снова стали в три колонки.",
          duration: Infinity,
        })
      } else {
        toast.dismiss(NARROW_COUNTER_TOAST_ID)
      }
    }
    updateNarrowWarning()
    const observer = new ResizeObserver(updateNarrowWarning)
    observer.observe(dashboard)
    return () => {
      observer.disconnect()
      toast.dismiss(NARROW_COUNTER_TOAST_ID)
    }
  }, [compact, runMode])

  return (
    <section className="stream-dashboard" aria-label="Сводка текущей сессии" data-testid="counter_panel" data-run-mode={runMode} data-idle-empty={projection.visualState === "idle" && collection.found === 0 && (collection.alreadyProcessed ?? 0) === 0 && collection.duplicateVacancies === 0 && analytics.total === 0 && routeTotal === 0 && responses.sent24h === 0 ? true : undefined} ref={dashboardRef}>
      <section className="stream-column stream-collection" data-category="collection" data-testid="collection_counters">
        <div className="stream-heading">
          <img alt="" src={assetUrl("assets/icons/counter-collection/%23U0421%23U0431%23U043e%23U0440.svg")} />
          <h2>{COUNTER_COLUMN_LABELS.collection}</h2>
        </div>
        <DashRow label="Найдено" strong value={collection.found} />
        <DashRow label="Уже обрабатывали" value={collection.alreadyProcessed ?? 0} />
        <DashRow label="Передано в анализ" value={collection.aiEligible} />
        <Sep className="dashboard-separator" />
        <div className="dashboard-subhead">
          <strong>Повторы вакансий</strong>
          <HelpDot label="Обычно достаточно одного представителя группы дублей, чтобы не тратить лимит на одинаковые вакансии." />
        </div>
        <label className="native-select-field">
          <span className="sr-only">Повторы вакансий</span>
          <select className="native-select" onChange={(event) => onSettings({ duplicateResponsePolicy: event.currentTarget.value as DashboardSettings["duplicateResponsePolicy"] })} value={settings.duplicateResponsePolicy}>
            <option value="one_representative_per_duplicate_group">Оставлять один повтор</option>
            <option value="respond_to_all_duplicate_locations">Оставлять все повторы</option>
          </select>
        </label>
        <DashRow label="Всего вакансий-повторов" value={collection.duplicateVacancies} />
        <DashRow label="Повторов сверх первой" value={extra} />
        <DashRow label="Повторов исключено" value={excluded} />
      </section>

      <Sep className="counter-separator" vertical />

      <section className={`stream-column stream-processing${aiEnabled ? "" : " is-out-of-scope"}`} data-category="analytics" data-testid="ai_processing_counters">
        <div className="stream-heading">
          <img alt="" src={assetUrl("assets/icons/counter-collection/%23U0410%23U043d%23U0430%23U043b%23U0438%23U0442%23U0438%23U043a%23U0430.svg")} />
          <h2>{COUNTER_COLUMN_LABELS.analytics}</h2>
        </div>
        <DashRow label="Обработано" strong value={`${analytics.done} / ${analytics.total}`} />
        <div className="progress-line">
          <Progress.Root className="progress-track" value={percent}>
            <Progress.Indicator className="progress-indicator" style={{ transform: `scaleX(${percent / 100})` }} />
          </Progress.Root>
          <strong>{percent}%</strong>
        </div>
        <div className="route-policy-block">
          <span>Режим отклика</span>
          <label className="native-select-field route-select-field">
            <span className="sr-only">Режим отклика</span>
            <select className="native-select" onChange={(event) => onSettings({ routeResponsePolicy: event.currentTarget.value as DashboardSettings["routeResponsePolicy"] })} value={settings.routeResponsePolicy}>
              <option value="respond_good_only">Только сильные совпадения</option>
              <option value="respond_good_and_meh">Сильные и средние совпадения</option>
            </select>
          </label>
        </div>
        <div className="route-chart-block">
          <div
            aria-label={`${responseCandidates.count} вакансий для отклика — ${responseCandidates.percent}% от проанализированных`}
            className="route-pie-chart"
            data-empty={!routeTotal || undefined}
            role="img"
            style={routeTotal ? { background: pie } : undefined}
          >
            <span aria-hidden="true" className="route-pie-label">
              <strong>{responseCandidates.count}</strong>
              <span>на отклик</span>
              <small>{responseCandidates.percent}%</small>
            </span>
          </div>
          <div className="route-legend">
            {[
              ["good", "Хорошие", analytics.good],
              ["meh", "Средние", analytics.meh],
              ["bad", "Плохие", analytics.bad],
              ["error", "Ошибки", analytics.errors],
            ].map(([key, label, value]) => (
              <DashRow
                key={key}
                label={
                  <>
                    <i className={`legend-dot ${key}`} />
                    {label}
                  </>
                }
                value={value}
              />
            ))}
          </div>
        </div>
      </section>

      <Sep className="counter-separator" vertical />

      <section className={`stream-column stream-response${responseEnabled ? "" : " is-out-of-scope"}`} data-category="responses" data-testid="response_counters">
        <div className="stream-heading">
          <span className="stream-heading-title">
            <img alt="" src={assetUrl("assets/icons/counter-collection/%23U041e%23U0442%23U043a%23U043b%23U0438%23U043a%23U0438.svg")} />
            <h2>Отклики</h2>
          </span>
        </div>
        <DashRow label="Отправлено за сутки" strong value={responses.sent24h} />
        <div className="dashboard-slider-block">
          <div className="dashboard-subhead">
            <strong>Лимит откликов в сутки</strong>
            <HelpDot label="NN не поднимет лимит выше 200 и остановится, когда суточный лимит исчерпан." />
          </div>
          <div className="last24h-limit-slider-row">
            <input
              aria-label="Лимит откликов в сутки"
              className="last24h-limit-slider"
              data-band={band}
              max={200}
              min={1}
              onChange={(event) => onSettings({ dailyResponseLimit: Number(event.currentTarget.value) })}
              onInput={(event) => onSettings({ dailyResponseLimit: Number(event.currentTarget.value) })}
              step={1}
              style={{ "--last24h-limit-progress": `${((settings.dailyResponseLimit - 1) / 199) * 100}%` } as CSSProperties}
              type="range"
              value={settings.dailyResponseLimit}
            />
            <strong className="last24h-limit-value">{settings.dailyResponseLimit}</strong>
          </div>
        </div>
        <DashRow label="Отправлено автоматически" value={responses.sent} />
        <DashRow label="Уже откликались" value={responses.already} />
        <DashRow label="Осталось вручную" value={responses.manual} />
        <DashRow label="Отправлено с нюансом" value={responses.nuance} />
      </section>
    </section>
  )
}

function Companion({
  checklist,
  onGuide,
  onReport,
  projection,
}: {
  checklist: ReactElement | null
  onGuide: () => void
  onReport: () => void
  projection: CockpitRuntimeViewProjection
}) {
  const zoneMode = companionZoneModeFromProjection(projection)
  const useStaticMascot = usePrefersReducedMotion()
  const frame = useSpriteFrame(!useStaticMascot)
  const art = mascot[projection.visualState]
  const pos = `${((frame % 8) * 100) / 7}% ${(Math.floor(frame / 8) * 100) / 7}%`

  return (
    <section className="session-companion" data-session-state={projection.sessionState} data-zone-mode={zoneMode} data-testid="session_companion">
      <div className="companion-mascot" aria-hidden="true">
        <span
          className="companion-sprite"
          data-static={useStaticMascot || undefined}
          style={{ "--mascot-static": `url("${art.static}")`, "--mascot-sprite": `url("${art.sprite}")`, "--mascot-pos": pos } as CSSProperties}
        />
      </div>
      <div className="companion-panel">
        {/* Полоса статуса переехала в командную строку: состояние сессии,
            прогресс и «Журнал» теперь в той же строке, что старт и режим. */}
        <div className="companion-bubble" data-zone-mode={zoneMode}>
          {zoneMode === "idle" ? (
            <IdleCompanionCarousel checklist={checklist} onGuide={onGuide} />
          ) : zoneMode === "working" ? (
            <WorkingTimingPanel projection={projection} />
          ) : zoneMode === "aftermath" ? (
            <CompletedPreview onReport={onReport} projection={projection} />
          ) : null}
        </div>
      </div>
    </section>
  )
}

function WorkingTimingPanel({ projection }: { projection: CockpitRuntimeViewProjection }) {
  const sessionElapsed = useSessionElapsedLabel(projection.timing?.sessionStartedAt)
  return (
    <div className="working-timing-panel" aria-label="Время работы сессии">
      <TimingRow label="С запуска прошло" value={sessionElapsed} />
      <TimingRow label="В среднем на одну вакансию уходит" value={projection.timing?.averageCycle ?? "-"} />
      <TimingRow label="До конца осталось" value={projection.timing?.eta ?? "-"} />
    </div>
  )
}

function TimingRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="working-timing-row">
      <span>{label}</span>
      <strong className="nn-tabular">{value}</strong>
    </div>
  )
}

function useSessionElapsedLabel(sessionStartedAt: string | undefined): string {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  return formatElapsedLabel(sessionStartedAt, now)
}

function formatElapsedLabel(sessionStartedAt: string | undefined, now: number): string {
  const started = sessionStartedAt ? Date.parse(sessionStartedAt) : NaN
  if (!Number.isFinite(started) || now < started) return "-"
  const totalSeconds = Math.floor((now - started) / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return `${hours} ч ${minutes} мин ${seconds} сек`
  if (minutes > 0) return `${minutes} мин ${seconds} сек`
  return `${seconds} сек`
}

function IdleCompanionCarousel({ checklist, onGuide }: { checklist: ReactElement | null; onGuide: () => void }) {
  const [activeSlide, setActiveSlide] = useState(0)
  const [paused, setPaused] = useState(false)
  const reducedMotion = usePrefersReducedMotion()
  const slides = checklist ? ["idle-checklist" as const, ...idleCarouselSlides] : [...idleCarouselSlides]
  const slideCount = slides.length

  useEffect(() => {
    setActiveSlide((slide) => (slide < slideCount ? slide : 0))
  }, [slideCount])

  useEffect(() => {
    if (paused || reducedMotion) return undefined
    const timer = window.setInterval(() => {
      setActiveSlide((slide) => (slide + 1) % slideCount)
    }, IDLE_CAROUSEL_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [paused, reducedMotion, slideCount])

  return (
    <div
      className="idle-companion-carousel"
      aria-label="Материалы перед стартом"
      aria-roledescription="carousel"
      data-paused={paused || reducedMotion || undefined}
      onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false) }}
      onFocusCapture={() => setPaused(true)}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      style={{ "--idle-carousel-interval": `${IDLE_CAROUSEL_INTERVAL_MS}ms` } as CSSProperties}
    >
      <div className="idle-carousel-viewport">
        <div className="idle-carousel-track" style={{ "--idle-carousel-index": activeSlide } as CSSProperties}>
          {slides.map((slide, index) => (
            <section
              aria-hidden={index !== activeSlide}
              aria-label={`${index + 1} из ${slideCount}`}
              aria-roledescription="slide"
              className="idle-carousel-slide"
              inert={index !== activeSlide ? true : undefined}
              key={slide}
              role="group"
            >
              {slide === "idle-checklist" ? (
                checklist
              ) : slide === "idle-guide" ? (
                <IdleGuideSlide onGuide={onGuide} />
              ) : (
                <IdleCommunitySlide />
              )}
            </section>
          ))}
        </div>
      </div>
      <div className="idle-carousel-dots" aria-label="Слайды перед стартом">
        {slides.map((slide, index) => (
          <button
            aria-label={`Показать слайд ${index + 1}`}
            aria-pressed={index === activeSlide}
            className="idle-carousel-dot"
            key={slide}
            onClick={() => setActiveSlide(index)}
            type="button"
          />
        ))}
      </div>
      <div className="idle-carousel-progress" aria-hidden="true" key={activeSlide}>
        <span />
      </div>
    </div>
  )
}

function IdleGuideSlide({ onGuide }: { onGuide: () => void }) {
  return (
    <div className="idle-guide-slide">
      <div className="idle-guide-card">
        <span>Первый запуск</span>
        <h2>Быстрый текстовый гайд</h2>
        <p>Короткий маршрут по входу в аккаунты, настройке профиля, запуску сессии и проверке результата.</p>
        <button className="button button-primary" onClick={onGuide} type="button">
          Открыть гайд
        </button>
      </div>
    </div>
  )
}

function IdleCommunitySlide() {
  return (
    <div className="idle-community-slide">
      <h2>Вступай в наши сообщества</h2>
      <div className="idle-community-links">
        {communityLinks.map((link) => (
          <a className="idle-community-link" href={link.href} key={link.label} rel="noopener noreferrer" target="_blank">
            <img alt="" src={link.icon} />
            <span>{link.label}</span>
          </a>
        ))}
      </div>
    </div>
  )
}

function companionZoneModeFromProjection(projection: CockpitRuntimeViewProjection): CompanionZoneMode {
  if (["done", "done_with_unresolved_items", "failed_with_unresolved_action"].includes(projection.sessionState)) return "aftermath"
  if (projection.identity?.sessionId && projection.sessionState !== "planned" && projection.sessionState !== "start_blocked") return "working"
  if (["checking_resumes", "collecting", "processing", "scheduled_wait", "limit_wait", "network_wait", "provider_unavailable_wait", "provider_blocked", "hh_blocked", "workspace_blocked", "permission_blocked", "parked_by_blocker", "paused_by_user"].includes(projection.sessionState)) return "working"
  return "idle"
}

function isBlockerSessionState(state: SessionState): boolean {
  return state === "parked_by_blocker"
    || state === "provider_unavailable_wait"
    || state === "provider_blocked"
    || state === "hh_blocked"
    || state === "workspace_blocked"
    || state === "permission_blocked"
    || state === "network_wait";
}

function notificationSoundEvent(previous: NotificationSoundSnapshot, current: NotificationSoundSnapshot): NotificationSoundEvent | null {
  const sameSession = !previous.sessionId || !current.sessionId || previous.sessionId === current.sessionId
  if (!sameSession) return null
  const successNow = current.sessionState === "done" && current.exportReady
  const successBefore = previous.sessionState === "done" && previous.exportReady
  if (successNow && !successBefore) return "notify-success"
  const actionNeededNow = current.sessionState === "failed_with_unresolved_action" || isBlockerSessionState(current.sessionState)
  const actionNeededBefore = previous.sessionState === "failed_with_unresolved_action" || isBlockerSessionState(previous.sessionState)
  if (actionNeededNow && !actionNeededBefore) return "notify-action-needed"
  return null
}

function notificationSoundUrl(event: NotificationSoundEvent) {
  return notificationSoundSources[event]
}

function preloadNotificationSounds() {
  if (typeof Audio === "undefined") return
  for (const event of Object.keys(notificationSoundSources) as NotificationSoundEvent[]) {
    const audio = new Audio(notificationSoundUrl(event))
    audio.preload = "auto"
    audio.load()
  }
}

async function playNotificationSound(event: NotificationSoundEvent): Promise<void> {
  if (typeof Audio === "undefined") return
  const audio = new Audio(notificationSoundUrl(event))
  audio.preload = "auto"
  await audio.play()
}

function exportTimestampToken(date: Date) {
  if (Number.isNaN(date.getTime())) return "unknown-time"
  return `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}-${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}`
}

function safeExportToken(value: string) {
  return value.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "unknown-session"
}

function pad2(value: number) {
  return String(value).padStart(2, "0")
}

function CompletedPreview({ onReport, projection }: { onReport: () => void; projection: CockpitRuntimeViewProjection }) {
  const sessionHealthPreview = projection.companion.sessionHealthShortPreview
    ?? (projection.companion.finalReportStatus === "failed" ? "Текстовый итог не создался. Числа и XLSX сохранены." : "Итог сессии пока готовится.")
  const marketPreview = projection.companion.marketShortPreview
    ?? (projection.companion.marketReportStatus === "failed" ? "Текст о рынке не создался. Данные сессии сохранены." : "Вывод о рынке пока готовится.")
  const reportReady = projection.exportReadiness.finalReportReady === true || projection.exportReadiness.marketAnalysisReady === true
  const reportOpenable = reportReady || projection.sessionState === "done" || projection.sessionState === "done_with_unresolved_items" || projection.sessionState === "failed_with_unresolved_action"

  return (
    <div className="complete-preview">
      <section className="complete-preview-item">
        <strong>{COMPLETED_COMPANION_LABELS.sessionHealth}</strong>
        <p>{sessionHealthPreview}</p>
      </section>
      <section className="complete-preview-item">
        <strong>{COMPLETED_COMPANION_LABELS.marketAnalysis}</strong>
        <p>{marketPreview}</p>
      </section>
      <button className="button button-primary" disabled={!reportOpenable} onClick={onReport}>
        Открыть итоги
      </button>
    </div>
  )
}

function StartModalHost({
  deepSeekAccounts,
  nativeBrowser,
  runMode,
  safeFirstRun,
  onAiConsentDeclined,
  onClose,
  onConnectDeepSeekAccount,
  onInspectDeepSeekAccounts,
  onOpenDeepSeekAccount,
  onStart,
  open,
  cockpitState,
}: {
  deepSeekAccounts: readonly DeepSeekAccountOption[]
  nativeBrowser: boolean
  runMode: RunMode
  safeFirstRun: boolean
  onAiConsentDeclined: () => void
  onClose: () => void
  onConnectDeepSeekAccount?: () => void
  onInspectDeepSeekAccounts?: () => Promise<void> | void
  onOpenDeepSeekAccount?: (spaceId: string) => void
  onStart: (snapshot: CockpitStartSnapshot) => Promise<boolean>
  open: boolean
  cockpitState: CockpitUiState
}) {
  if (!open) return null
  const mount = (content: ReactElement) => {
    const container = nativeBrowser ? resolveDialogPortalContainer() : undefined
    return container ? createPortal(content, container) : content
  }
  const draftOptions = { profileDraft: readStartWizardProfileDraft(), safeFirstRun }
  if (runMode === "collect") {
    return mount(<StartModalForCollect initialDraft={collectInitialDraft(cockpitState)} modal onInspectCurrentContext={inspectCollectCurrentContext} onOpenChange={(value) => { if (!value) onClose() }} onStart={onStart} open />)
  }
  if (runMode === "collect_plus_process") {
    return mount(
      <StartModalForCollectPlusProcess
        accountSpaceSelectionEnabled={nativeBrowser}
        deepSeekAccounts={deepSeekAccounts}
        initialDraft={processInitialDraft(cockpitState, draftOptions)}
        compileFitContract={nativeBrowser ? compileNativeFitContract : undefined}
        confirmFitContract={nativeBrowser ? confirmNativeFitContract : undefined}
        modal
        onAiConsentDeclined={onAiConsentDeclined}
        onConnectDeepSeekAccount={onConnectDeepSeekAccount}
        onInspectCurrentContext={inspectProcessCurrentContext}
        onInspectDeepSeekAccounts={onInspectDeepSeekAccounts}
        onOpenDeepSeekAccount={onOpenDeepSeekAccount}
        onOpenChange={(value) => { if (!value) onClose() }}
        onProfileDraftChange={writeStartWizardProfileDraft}
        onScanResumes={() => scanProcessResumes(cockpitState)}
        readLatestFitContract={nativeBrowser ? readLatestNativeFitContract : undefined}
        onStart={onStart}
        open
      />
    )
  }
  return mount(
    <StartModalForCollectPlusProcessPlusRespond
      accountSpaceSelectionEnabled={nativeBrowser}
      deepSeekAccounts={deepSeekAccounts}
      initialDraft={respondInitialDraft(cockpitState, draftOptions)}
      compileFitContract={nativeBrowser ? compileNativeFitContract : undefined}
      confirmFitContract={nativeBrowser ? confirmNativeFitContract : undefined}
      modal
      onAiConsentDeclined={onAiConsentDeclined}
      onConnectDeepSeekAccount={onConnectDeepSeekAccount}
      onInspectCurrentContext={inspectRespondCurrentContext}
      onInspectDeepSeekAccounts={onInspectDeepSeekAccounts}
      onOpenDeepSeekAccount={onOpenDeepSeekAccount}
      onOpenChange={(value) => { if (!value) onClose() }}
      onProfileDraftChange={writeStartWizardProfileDraft}
      onScanResumes={() => scanRespondResumes(cockpitState)}
      readLatestFitContract={nativeBrowser ? readLatestNativeFitContract : undefined}
      onStart={onStart}
      open
    />
  )
}

type NativeFitContractApi = {
  compileFitContract(input: { candidateProfile: FitContractConfirmInput["candidateProfile"]; aiConsentAccepted: true }): Promise<{ ok: true; value: FitContractCompilation } | { ok: false; error: { message: string } }>
  confirmFitContract(input: FitContractConfirmInput): Promise<{ ok: true; value: FitContractRevision } | { ok: false; error: { message: string } }>
  readLatestFitContract(): Promise<{ ok: true; value: FitContractRevision | null } | { ok: false; error: { message: string } }>
}

function nativeFitContractApi(): NativeFitContractApi {
  const api = (globalThis as typeof globalThis & { nnDesktop?: NativeFitContractApi }).nnDesktop
  if (!api) throw new Error("Функция доступна только в приложении.")
  return api
}

async function compileNativeFitContract(candidateProfile: FitContractConfirmInput["candidateProfile"]): Promise<FitContractCompilation> {
  const result = await nativeFitContractApi().compileFitContract({ candidateProfile, aiConsentAccepted: true })
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

async function confirmNativeFitContract(input: FitContractConfirmInput): Promise<FitContractRevision> {
  const result = await nativeFitContractApi().confirmFitContract(input)
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

async function readLatestNativeFitContract(): Promise<FitContractRevision | null> {
  const result = await nativeFitContractApi().readLatestFitContract()
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

function ModalHost({
  deepSeekAccounts,
  modal,
  nativeBrowser,
  onOpen,
  onRetryManualResponse,
  onExportReportText,
  projection,
}: {
  deepSeekAccounts: readonly DeepSeekAccountOption[]
  modal: ModalKey
  nativeBrowser: boolean
  onOpen: (value: ModalKey) => void
  onRetryManualResponse: (vacancyId: string) => void
  onExportReportText: CockpitController["exportReportText"]
  projection: CockpitRuntimeViewProjection
}) {
  return (
    <Dialog modal={!nativeBrowser} onOpenChange={(open) => onOpen(open ? modal : null)} open={!!modal}>
      <DialogContent className="dialog-card report-dialog-card">
        {modal === "report" ? <FinalReport deepSeekAccounts={deepSeekAccounts} onRetryManualResponse={onRetryManualResponse} onExportReportText={onExportReportText} projection={projection} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function FinalReport({
  deepSeekAccounts,
  onRetryManualResponse,
  onExportReportText,
  projection,
}: {
  deepSeekAccounts: readonly DeepSeekAccountOption[]
  onRetryManualResponse: (vacancyId: string) => void
  onExportReportText: CockpitController["exportReportText"]
  projection: CockpitRuntimeViewProjection
}) {
  const rows = exportCockpitRows(projection.resultRows)
  const manualRows = exportCockpitRows(projection.manualResponseRows)
  const finalReportText = projection.companion.sessionHealthDetailed
  const finalReportReady = Boolean(projection.exportReadiness.finalReportReady && finalReportText)
  const marketReportText = projection.companion.marketDetailedAnalysis
  const marketReportReady = Boolean(projection.exportReadiness.marketAnalysisReady && marketReportText)
  const finalReportError = projection.companion.finalReportStatus === "failed"
    ? `Текстовый итог не создался: ${humanizeRuntimeReason(projection.companion.finalReportFailureReason ?? "technical_error")}. Числа и XLSX сохранены.`
    : undefined
  const marketReportError = projection.companion.marketReportStatus === "failed"
    ? `Текст о рынке не создался: ${humanizeRuntimeReason(projection.companion.marketReportFailureReason ?? "technical_error")}. Данные сессии сохранены.`
    : undefined
  const sessionHealthSections = projection.companion.sessionHealthSections ?? null
  const marketReportSections = projection.companion.marketReportSections ?? null
  const responseSummary = [
    `Отправлено автоматически: ${projection.responses.sent}`,
    `Уже откликались: ${projection.responses.already}`,
    `Нужно внимание: ${projection.responses.manual}`,
    `Невозможно отправить: ${projection.responses.impossible}`,
    `Пропущено правилом: ${projection.responses.ruleSkipped}`,
    `С нюансом: ${projection.responses.nuance}`,
  ].join("; ")

  const exportXlsx = () => {
    download(workbook([...APPROVED_RESULTS_EXPORT_HEADERS], rows), filename(false, "", projection.identity?.sessionId))
  }

  const exportTxt = async () => {
    if (!projection.exportReadiness.finalReportReady || !finalReportText) return
    const snapshot = await onExportReportText("final_companion_report")
    if (!snapshot) return
    download(new Blob([snapshot.content], { type: "text/plain;charset=utf-8" }), snapshot.fileName)
  }

  const exportMarketTxt = async () => {
    if (!projection.exportReadiness.marketAnalysisReady || !marketReportText) return
    const snapshot = await onExportReportText("market_report")
    if (!snapshot) return
    download(new Blob([snapshot.content], { type: "text/plain;charset=utf-8" }), snapshot.fileName)
  }

  return (
    <>
      <DialogTitle>Итоговый отчет</DialogTitle>
      <DialogDescription>Полный итоговый отчет показывает здоровье сессии, отклики, анализ рынка, связь профиля с рынком и рекомендации.</DialogDescription>
      <div className="final-report-body">
        <Tabs className="final-report-tabs" defaultValue="market_fit">
          <div className="final-report-tabbar">
            <TabsList className="final-report-tab-list">
              <TabsTrigger value="market_fit">Анализ рынка труда</TabsTrigger>
              <TabsTrigger value="session_health">Здоровье сессии</TabsTrigger>
            </TabsList>
          </div>

          <TabsContent className="final-report-tab-content" value="market_fit">
            <div className="final-report-tab-panel">
              <section className="final-report-section">
                <h3 className="final-report-section-title">{FINAL_REPORT_SECTION_LABELS.marketAnalysis}</h3>
                <StructuredReportContent emptyText="Анализ рынка еще не готов." errorText={marketReportError} sections={marketReportSections} text={marketReportText} />
              </section>
            </div>
          </TabsContent>

          <TabsContent className="final-report-tab-content" value="session_health">
            <div className="final-report-tab-panel">
              <section className="final-report-section">
                <h3 className="final-report-section-title">{FINAL_REPORT_SECTION_LABELS.sessionHealth}</h3>
                <StructuredReportContent emptyText="Итоговый отчет еще не готов." errorText={finalReportError} sections={sessionHealthSections} text={finalReportText} />
                <DashRow label="Найдено вакансий" value={projection.collection.found} />
                <DashRow label="Обработано аналитикой" value={projection.analytics.done} />
                <DashRow label="Подготовлено писем" value={projection.analytics.letters} />
              </section>

              <section className="final-report-section">
                <h3 className="final-report-section-title">Аккаунты DeepSeek</h3>
                {projection.deepSeekPool.accounts.length ? (
                  <div className="deepseek-health-table-wrap">
                    <table className="deepseek-health-table">
                      <caption className="sr-only">Использование и состояние аккаунтов DeepSeek в этой сессии</caption>
                      <thead><tr><th>Аккаунт</th><th>Вакансий</th><th>Итог</th><th>Последнее событие</th></tr></thead>
                      <tbody>{projection.deepSeekPool.accounts.map((account, index) => (
                        <tr key={account.spaceId}>
                          <th scope="row">{deepSeekAccounts.find((candidate) => candidate.spaceId === account.spaceId)?.label ?? `DeepSeek ${index + 1}`}</th>
                          <td>{account.processedVacancies}</td>
                          <td>{deepSeekRuntimeStatusLabel(account.state)}</td>
                          <td>{account.changedAt ? `${formatAccountEventTime(account.changedAt)} · ` : ""}{account.reason ? humanizeRuntimeReason(account.reason) : "Без проблем"}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                ) : <p className="final-report-summary">Для этой сессии аккаунты DeepSeek не использовались.</p>}
              </section>

              <section className="final-report-section">
                <h3 className="final-report-section-title">{FINAL_REPORT_SECTION_LABELS.responseOutcomes}</h3>
                <p className="final-report-summary">{responseSummary}</p>
                <DashRow label="Отправлено автоматически" value={projection.responses.sent} />
                <DashRow label="Уже откликались" value={projection.responses.already} />
                <DashRow label="Нужно внимание" value={manualRows.length} />
              </section>

              <section className="final-report-section">
                <h3 className="final-report-section-title">{RESULTS_VIEW_LABELS.attention}</h3>
                {manualRows.length === 0 ? (
                  <p className="final-report-summary">Сейчас нет вакансий, где нужно внимание.</p>
                ) : (
                  <ul className="manual-response-list">
                    {manualRows.map((row) => (
                      <li key={row.vacancy_id || row.vacancy_url} className="manual-response-card">
                        <strong>{row.vacancy_title || "Вакансия без названия"}</strong>
                        <p className="manual-response-employer">{row.employer_name || "Компания не распознана"}</p>
                        <p>{row.manual_response_context || row.display_reason || "Нужно внимание."}</p>
                        <div className="manual-response-actions">
                          <button className="button" onClick={() => onRetryManualResponse(row.vacancy_id)} type="button">
                            Вернуть в «Нужно внимание»
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </TabsContent>
        </Tabs>

        <div className="dialog-actions">
          <button className="button" disabled={!finalReportReady} onClick={exportTxt} type="button">
            <Download size={16} />
            Отчет TXT
          </button>
          <button className="button" disabled={!marketReportReady} onClick={exportMarketTxt} type="button">
            <Download size={16} />
            Рынок TXT
          </button>
          <button className="button button-primary" onClick={exportXlsx} type="button">
            <Download size={16} />
            XLSX
          </button>
        </div>
      </div>
    </>
  )
}

function DeepSeekPoolLiveStatus({ accounts, pool }: { accounts: readonly DeepSeekAccountOption[]; pool: CockpitRuntimeViewProjection["deepSeekPool"] }) {
  const currentIndex = pool.accounts.findIndex((account) => account.spaceId === pool.currentSpaceId)
  const current = currentIndex >= 0 ? pool.accounts[currentIndex] : undefined
  const label = accounts.find((account) => account.spaceId === current?.spaceId)?.label ?? (current ? `DeepSeek ${currentIndex + 1}` : "DeepSeek")
  const available = pool.accounts.filter((account) => account.state === "ready").length
  const coolingDown = pool.accounts.filter((account) => account.state === "cooldown").length
  const unavailable = pool.accounts.length - available - coolingDown
  /*
    В покое строка сообщала «Пул DeepSeek — готово 5 из 5». Это не помогает
    принять ни одного решения: тот же состав аккаунтов виден на этаже
    «Аккаунты», а «всё в порядке» и так подразумевается. Показываем строку
    только когда ей есть что сказать: какой аккаунт работает прямо сейчас, кто
    остывает и кто выпал из этой сессии.
  */
  if (!current && coolingDown === 0 && unavailable === 0) return null
  return (
    <div aria-live="polite" className="deepseek-pool-live">
      <span aria-hidden="true" className={`deepseek-pool-dot ${current?.state === "ready" ? "is-active" : current ? "is-problem" : ""}`} />
      <strong>{current ? label : "Пул DeepSeek"}</strong>
      <span>{current ? `аккаунт ${currentIndex + 1} из ${pool.accounts.length}` : `готово ${available} из ${pool.accounts.length}`}</span>
      {coolingDown ? <span className="deepseek-pool-warning">Временно ждут: {coolingDown}</span> : null}
      {unavailable ? <span className="deepseek-pool-warning">Недоступно в этой сессии: {unavailable}</span> : null}
    </div>
  )
}

function deepSeekRuntimeStatusLabel(state: CockpitRuntimeViewProjection["deepSeekPool"]["accounts"][number]["state"]): string {
  if (state === "ready") return "Готов"
  if (state === "login_required") return "Нужно войти"
  if (state === "cooldown") return "Временно ждёт"
  if (state === "unavailable") return "Недоступен"
  return "Исключён до конца сессии"
}

function formatAccountEventTime(value: string): string {
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : value
}

function StructuredReportContent({ emptyText, errorText, sections, text }: { emptyText: string; errorText?: string; sections: StructuredReportSection[] | null; text?: string }) {
  if (!text) return <ReportEmptyState busy={!errorText} text={errorText ?? emptyText} />
  // Свежие отчёты приходят обычным Markdown и показываются как есть; разобранные
  // секции остались только у отчётов, сохранённых в прежнем строгом формате.
  if (!sections) return <ReportMarkdown text={text} />
  return (
    <div className="report-prose structured-report-prose">
      {sections.map((section, sectionIndex) => (
        <article className="structured-report-section" key={`${section.key}-${sectionIndex}`}>
          <h4>{section.title}</h4>
          {section.paragraphs.map((paragraph, paragraphIndex) => <p key={`${paragraph}-${paragraphIndex}`}>{paragraph}</p>)}
          {section.items.length ? (
            <ul>
              {section.items.map((item, itemIndex) => <li key={`${item}-${itemIndex}`}>{item}</li>)}
            </ul>
          ) : null}
        </article>
      ))}
    </div>
  )
}

function ReportEmptyState({ busy, text }: { busy: boolean; text: string }) {
  return (
    <div className="report-empty-state" aria-busy={busy}>
      <p className="report-empty">{text}</p>
      {busy ? <div className="report-skeleton" aria-hidden="true">
        <span />
        <span />
        <span />
      </div> : null}
    </div>
  )
}

function BeginnerGuideDialog({ nativeBrowser, onOpenChange, open }: { nativeBrowser: boolean; onOpenChange: (open: boolean) => void; open: boolean }) {
  return (
    <Dialog modal={!nativeBrowser} onOpenChange={onOpenChange} open={open}>
      <DialogContent className="dialog-card beginner-guide-dialog">
        <div className="beginner-guide-header">
          <DialogTitle>Быстрый старт NN</DialogTitle>
          <DialogDescription>{nativeBrowser ? "Короткий маршрут первого запуска: от входа в аккаунты до отчета." : "Короткий маршрут первого запуска: от установки до отчета."}</DialogDescription>
        </div>
        <div className="beginner-guide-body">
          {beginnerGuideSections(nativeBrowser).map((section, index) => (
            <section className="beginner-guide-section" key={section.title}>
              <span className="beginner-guide-step">{index + 1}</span>
              <div>
                <h3>{section.title}</h3>
                {section.body?.map((paragraph, index) => <p key={`${index}:${paragraph}`}>{paragraph}</p>)}
                {section.items?.length ? (
                  <ul>
                    {section.items.map((item, index) => <li key={`${index}:${item}`}>{item}</li>)}
                  </ul>
                ) : null}
              </div>
            </section>
          ))}
        </div>
        <div className="dialog-actions">
          <button className="button button-primary" onClick={() => onOpenChange(false)} type="button">
            Понятно
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function RestartDialog({ modal, onConfirm, onOpen, open }: { modal: boolean; onConfirm: () => Promise<void>; onOpen: (value: boolean) => void; open: boolean }) {
  return (
    <Dialog modal={modal} onOpenChange={onOpen} open={open}>
      <DialogContent className="dialog-card restart">
        <RotateCcw size={22} />
        <DialogTitle>Сбросить текущую сессию?</DialogTitle>
        <DialogDescription>Очередь, счетчики, результаты и журнал текущей сессии будут очищены. Новая сессия не запустится — для запуска нажмите «Старт». Уже скачанные файлы останутся на диске.</DialogDescription>
        <div className="dialog-actions">
          <button className="button" onClick={() => onOpen(false)} type="button">
            Отмена
          </button>
          <button
            className="button button-danger"
            onClick={() => {
              void onConfirm()
              onOpen(false)
            }}
            type="button"
          >
            Сбросить
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
