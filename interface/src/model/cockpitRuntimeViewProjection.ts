import { capabilityFlagStatesAllDisabled, type CapabilityFlagState } from "./capabilities"
import { missingReadinessGates, notReadyReleaseVerdict, type MissingReadinessGate, type ReleaseVerdict } from "./readiness"
import type { ResultsExportReadiness, ResultsRow } from "./resultsExportSchema"
import type { RuntimeEvent } from "@journal-surface-v2/model"
import type { RuntimeSupportDiagnostics } from "../../../code/src/desktop/runtimeSupportDiagnostics"

export type RunMode = "collect" | "collect_plus_process" | "collect_plus_process_plus_respond"
export type SessionState =
  | "planned"
  | "start_blocked"
  | "checking_resumes"
  | "collecting"
  | "processing"
  | "scheduled_wait"
  | "limit_wait"
  | "network_wait"
  | "provider_unavailable_wait"
  | "provider_blocked"
  | "hh_blocked"
  | "workspace_blocked"
  | "permission_blocked"
  | "parked_by_blocker"
  | "paused_by_user"
  | "restarted_by_user"
  | "done"
  | "done_with_unresolved_items"
  | "failed_with_unresolved_action"

export type CockpitVisualState = "idle" | "running" | "checkpoint" | "paused" | "schedule_wait" | "limit_cooling" | "global_blocker" | "completed_ready" | "completed_report_failed"
export type RuntimeConnectionMode = "fixture_preview" | "capability_gated" | "runtime_connected"

export type StructuredReportSection = {
  items: string[]
  key: string
  paragraphs: string[]
  title: string
}

export type CockpitRuntimeViewProjection = {
  capabilities: readonly CapabilityFlagState[]
  controls: {
    canStartFresh: boolean
    canResume: boolean
    canPause: boolean
    canRestart: boolean
    disabledReason?: string
    pendingCommand?: string | null
  }
  collection: { found: number; aiEligible: number; duplicateGroups: number; duplicateVacancies: number; duplicateSkipped: number; alreadyProcessed?: number }
  companion: {
    title: string
    text: string
    time?: string
    market?: string
    sessionHealthShortPreview?: string
    sessionHealthDetailed?: string
    sessionHealthSections?: StructuredReportSection[]
    marketDetailedAnalysis?: string
    marketReportSections?: StructuredReportSection[]
    marketShortPreview?: string
    profileVsMarket?: string
    recommendations?: string
    finalReportStatus?: "not_started" | "queued" | "ready" | "failed"
    finalReportFailureReason?: string
    marketReportStatus?: "not_started" | "queued" | "processing" | "ready" | "failed"
    marketReportFailureReason?: string
  }
  exportReadiness: ResultsExportReadiness
  id: string
  identity?: {
    isStale: boolean
    lastEventSeq: number
    projectionGeneratedAt: string
    runMode: RunMode
    sessionId: string | null
    snapshotId: string
  }
  journalEvents: RuntimeEvent[]
  manualResponseRows: ResultsRow[]
  missingReadinessGates: readonly MissingReadinessGate[]
  nextAction: string
  releaseVerdict: ReleaseVerdict
  supportDiagnostics?: RuntimeSupportDiagnostics
  responses: { sent24h: number; dailyResponseLimit: number; sent: number; clean: number; nuance: number; manual: number; impossible: number; ruleSkipped: number; already: number }
  resultRows: ResultsRow[]
  runMode: RunMode
  runtimeConnectionMode: RuntimeConnectionMode
  sessionState: SessionState
  sessionStateLabel: string
  stageLabel: string
  timing?: { sessionStartedAt?: string; averageCycle: string; eta: string }
  title: string
  vacancyProgress: string
  waitProblemCategory?: string
  waitProblemCause?: string
  visualState: CockpitVisualState
  analytics: { done: number; current: number; total: number; good: number; meh: number; bad: number; errors: number; letters: number }
  deepSeekPool: {
    currentSpaceId?: string
    accounts: Array<{ spaceId: string; state: "ready" | "login_required" | "cooldown" | "unavailable" | "quarantined"; reason?: string; changedAt?: string; processedVacancies: number }>
  }
}

type CockpitRuntimeViewProjectionBase = Omit<
  CockpitRuntimeViewProjection,
  "capabilities" | "controls" | "deepSeekPool" | "exportReadiness" | "journalEvents" | "manualResponseRows" | "missingReadinessGates" | "releaseVerdict" | "resultRows" | "runtimeConnectionMode"
>

const baseReadiness = {
  capabilities: capabilityFlagStatesAllDisabled,
  missingReadinessGates,
  releaseVerdict: notReadyReleaseVerdict,
}

function zeroCockpitRuntimeViewProjection(
  id: string,
  sessionState: SessionState,
  visualState: CockpitVisualState,
  sessionStateLabel: string,
  stageLabel: string,
  nextAction: string,
  runtimeConnectionMode: RuntimeConnectionMode,
): CockpitRuntimeViewProjection {
  return {
    ...baseReadiness,
    analytics: { done: 0, current: 0, total: 0, good: 0, meh: 0, bad: 0, errors: 0, letters: 0 },
    collection: { found: 0, aiEligible: 0, duplicateGroups: 0, duplicateVacancies: 0, duplicateSkipped: 0 },
    controls: defaultControls(sessionState),
    companion: {
      title: runtimeConnectionMode === "capability_gated" ? "Нет данных результатов" : "Интерфейс готов",
      text: runtimeConnectionMode === "capability_gated"
        ? "Панель собрана. Сбор, анализ и отклики станут доступны после проверок готовности и подключения возможностей продукта."
        : "Интерфейс готов к подключению. Счетчики останутся нулевыми, пока нет данных текущей сессии.",
      time: "Режим инициализации",
    },
    exportReadiness: { ready: false, reason: "Данные результатов пока недоступны." },
    id,
    journalEvents: [],
    manualResponseRows: [],
    nextAction,
    responses: { sent24h: 0, dailyResponseLimit: 0, sent: 0, clean: 0, nuance: 0, manual: 0, impossible: 0, ruleSkipped: 0, already: 0 },
    resultRows: [],
    runMode: "collect",
    runtimeConnectionMode,
    sessionState,
    sessionStateLabel,
    stageLabel,
    timing: { averageCycle: "-", eta: "-" },
    title: sessionStateLabel,
    vacancyProgress: "0 из 0",
    visualState,
    deepSeekPool: { accounts: [] },
  }
}

/*
  Живая сессия: идущая или приостановленная, но не доведённая до конца.

  Это единственное состояние, в котором режим работы принадлежит рантайму и не
  может меняться. Завершённая, сброшенная, прерванная и ещё не начатая сессия
  выбор не блокируют — пользователь настраивает следующий запуск.

  Признак берётся из controls, а не из отдельного перечисления состояний,
  намеренно: canPause и canResume вместе и означают «сессия жива». Раньше рядом
  жил собственный список состояний, он разошёлся с canStartFresh, и после
  завершённого прогона селектор режима переставал работать вовсе — выбранное
  значение уходило в черновик, а на экран возвращалось значение рантайма.
*/
export function isRunSessionLive(controls: Pick<CockpitRuntimeViewProjection["controls"], "canPause" | "canResume">): boolean {
  return controls.canPause || controls.canResume
}

/*
  Состав командной строки по фазе работы.

  Строка держит только то, что актуально прямо сейчас. Постоянны в ней лишь
  управление сессией и «Журнал»; всё остальное появляется, когда ему есть что
  сказать, и уходит, когда сказать нечего.

  Стадия — единственный текст статуса; отдельная подпись состояния сессии
  убрана как дублирующая, а сигнальный цвет переехал на саму стадию, чтобы не
  тратить ширину на точку.
*/
export type CommandRowContent = {
  showStage: boolean
  showProgress: boolean
  showRunMode: boolean
}

export function selectCommandRowContent(
  sessionState: SessionState,
  controls: Pick<CockpitRuntimeViewProjection["controls"], "canPause" | "canResume">,
): CommandRowContent {
  const live = isRunSessionLive(controls)
  /* «Сессия завершена» без оговорок не нуждается ни в стадии, ни в счётчике:
     работа доведена до конца, подробности живут в отчёте. А вот незакрытые
     вопросы и сорванный прогон обязаны остаться видимыми. */
  const endedWithQuestions = sessionState === "done_with_unresolved_items" || sessionState === "failed_with_unresolved_action"
  return {
    showStage: live || endedWithQuestions || sessionState === "start_blocked",
    showProgress: live || endedWithQuestions,
    /* Режим меняют до запуска и между запусками; на живой сессии он всё равно
       заблокирован и только занимает место. */
    showRunMode: !live,
  }
}

function defaultControls(sessionState: SessionState): CockpitRuntimeViewProjection["controls"] {
  const canResume = ["paused_by_user", "scheduled_wait", "limit_wait", "network_wait", "provider_unavailable_wait", "provider_blocked", "hh_blocked", "workspace_blocked", "permission_blocked", "parked_by_blocker"].includes(sessionState)
  const canStartFresh = sessionState === "planned" || sessionState === "start_blocked" || sessionState === "done" || sessionState === "done_with_unresolved_items" || sessionState === "restarted_by_user"
  const canPause = ["checking_resumes", "collecting", "processing", "scheduled_wait", "limit_wait", "network_wait", "provider_unavailable_wait", "provider_blocked", "hh_blocked", "workspace_blocked", "permission_blocked", "parked_by_blocker"].includes(sessionState)
  const canRestart = sessionState !== "planned" && sessionState !== "restarted_by_user"
  return { canStartFresh, canResume, canPause, canRestart, pendingCommand: null }
}

export const notReadyCockpitRuntimeViewProjection = zeroCockpitRuntimeViewProjection(
  "not_ready",
  "start_blocked",
  "idle",
  "Не готово",
  "Старт не готов",
  "Нужно пройти проверки готовности, безопасности, сайта вакансий, DeepSeek и живого запуска",
  "capability_gated",
)

const zeroCockpitRuntimeViewProjectionBase: CockpitRuntimeViewProjectionBase[] = [
  {
    analytics: { done: 0, current: 0, total: 0, good: 0, meh: 0, bad: 0, errors: 0, letters: 0 },
    collection: { found: 0, aiEligible: 0, duplicateGroups: 0, duplicateVacancies: 0, duplicateSkipped: 0 },
    companion: { title: "Жду задач", text: "Пока нет данных текущей сессии.", time: "Режим инициализации" },
    id: "planned",
    nextAction: "Можно открыть журнал сессии и проверить готовность продукта.",
    responses: { sent24h: 0, dailyResponseLimit: 0, sent: 0, clean: 0, nuance: 0, manual: 0, impossible: 0, ruleSkipped: 0, already: 0 },
    runMode: "collect",
    sessionState: "planned",
    sessionStateLabel: "Жду задач",
    stageLabel: "Работа не идет",
    timing: { averageCycle: "-", eta: "-" },
    title: "Запланировано",
    vacancyProgress: "0 из 0",
    visualState: "idle",
  },
  {
    analytics: { done: 0, current: 0, total: 0, good: 0, meh: 0, bad: 0, errors: 0, letters: 0 },
    collection: { found: 0, aiEligible: 0, duplicateGroups: 0, duplicateVacancies: 0, duplicateSkipped: 0 },
    companion: { title: "Интерфейс готов", text: "Интерфейс готов. После старта здесь появится ход работы." },
    id: "processing",
    nextAction: "Ожидаем подключение автоматизации.",
    responses: { sent24h: 0, dailyResponseLimit: 0, sent: 0, clean: 0, nuance: 0, manual: 0, impossible: 0, ruleSkipped: 0, already: 0 },
    runMode: "collect",
    sessionState: "processing",
    sessionStateLabel: "Работа идет",
    stageLabel: "Смотрим вакансию",
    timing: { averageCycle: "-", eta: "-" },
    title: "В работе",
    vacancyProgress: "0 из 0",
    visualState: "running",
  },
  {
    analytics: { done: 0, current: 0, total: 0, good: 0, meh: 0, bad: 0, errors: 0, letters: 0 },
    collection: { found: 0, aiEligible: 0, duplicateGroups: 0, duplicateVacancies: 0, duplicateSkipped: 0 },
    companion: { title: "Интерфейс готов", text: "Проверка резюме без неподтвержденных счетчиков." },
    id: "checking_resumes",
    nextAction: "Ждем сканирование резюме.",
    responses: { sent24h: 0, dailyResponseLimit: 0, sent: 0, clean: 0, nuance: 0, manual: 0, impossible: 0, ruleSkipped: 0, already: 0 },
    runMode: "collect",
    sessionState: "checking_resumes",
    sessionStateLabel: "Работа идет",
    stageLabel: "Сканируем резюме",
    timing: { averageCycle: "-", eta: "-" },
    title: "Проверка резюме",
    vacancyProgress: "0 из 0",
    visualState: "checkpoint",
  },
  {
    analytics: { done: 0, current: 0, total: 0, good: 0, meh: 0, bad: 0, errors: 0, letters: 0 },
    collection: { found: 0, aiEligible: 0, duplicateGroups: 0, duplicateVacancies: 0, duplicateSkipped: 0 },
    companion: { title: "Интерфейс готов", text: "Пауза не создает неподтвержденные исходы." },
    id: "paused_by_user",
    nextAction: "Старт продолжит сохраненную сессию.",
    responses: { sent24h: 0, dailyResponseLimit: 0, sent: 0, clean: 0, nuance: 0, manual: 0, impossible: 0, ruleSkipped: 0, already: 0 },
    runMode: "collect",
    sessionState: "paused_by_user",
    sessionStateLabel: "Пауза",
    stageLabel: "Работа на паузе",
    timing: { averageCycle: "-", eta: "-" },
    title: "Пауза пользователя",
    vacancyProgress: "0 из 0",
    visualState: "paused",
  },
  {
    analytics: { done: 0, current: 0, total: 0, good: 0, meh: 0, bad: 0, errors: 0, letters: 0 },
    collection: { found: 0, aiEligible: 0, duplicateGroups: 0, duplicateVacancies: 0, duplicateSkipped: 0 },
    companion: { title: "Интерфейс готов", text: "Ожидаем рабочее окно без изменения счетчиков." },
    id: "scheduled_wait",
    nextAction: "Ожидаем wake.schedule_window_open.",
    responses: { sent24h: 0, dailyResponseLimit: 0, sent: 0, clean: 0, nuance: 0, manual: 0, impossible: 0, ruleSkipped: 0, already: 0 },
    runMode: "collect",
    sessionState: "scheduled_wait",
    sessionStateLabel: "Перерыв по расписанию",
    stageLabel: "Нерабочее время",
    timing: { averageCycle: "-", eta: "-" },
    title: "Ожидание расписания",
    vacancyProgress: "0 из 0",
    visualState: "schedule_wait",
  },
  {
    analytics: { done: 0, current: 0, total: 0, good: 0, meh: 0, bad: 0, errors: 0, letters: 0 },
    collection: { found: 0, aiEligible: 0, duplicateGroups: 0, duplicateVacancies: 0, duplicateSkipped: 0 },
    companion: { title: "Интерфейс готов", text: "Ожидаем обновление лимита без изменения счетчиков." },
    id: "limit_wait",
    nextAction: "Ожидаем wake.limit_window_clear.",
    responses: { sent24h: 0, dailyResponseLimit: 0, sent: 0, clean: 0, nuance: 0, manual: 0, impossible: 0, ruleSkipped: 0, already: 0 },
    runMode: "collect",
    sessionState: "limit_wait",
    sessionStateLabel: "Остужаем лимит откликов",
    stageLabel: "Остужаем лимиты",
    timing: { averageCycle: "-", eta: "-" },
    title: "Ожидание лимита",
    vacancyProgress: "0 из 0",
    visualState: "limit_cooling",
  },
  {
    analytics: { done: 0, current: 0, total: 0, good: 0, meh: 0, bad: 0, errors: 0, letters: 0 },
    collection: { found: 0, aiEligible: 0, duplicateGroups: 0, duplicateVacancies: 0, duplicateSkipped: 0 },
    companion: { title: "Интерфейс готов", text: "Сессия припаркована до решения проблемы." },
    id: "parked_by_blocker",
    nextAction: "Требуется действие пользователя и verify_blocker_resolution.",
    responses: { sent24h: 0, dailyResponseLimit: 0, sent: 0, clean: 0, nuance: 0, manual: 0, impossible: 0, ruleSkipped: 0, already: 0 },
    runMode: "collect",
    sessionState: "parked_by_blocker",
    sessionStateLabel: "Проблема",
    stageLabel: "Работа на паузе",
    timing: { averageCycle: "-", eta: "-" },
    title: "Нужно действие",
    vacancyProgress: "0 из 0",
    visualState: "global_blocker",
  },
  {
    analytics: { done: 0, current: 0, total: 0, good: 0, meh: 0, bad: 0, errors: 0, letters: 0 },
    collection: { found: 0, aiEligible: 0, duplicateGroups: 0, duplicateVacancies: 0, duplicateSkipped: 0 },
    companion: { title: "Интерфейс готов", text: "Сессия завершена. Итог появится после подготовки отчета." },
    id: "done",
    nextAction: "Отчет появится после подготовки результатов.",
    responses: { sent24h: 0, dailyResponseLimit: 0, sent: 0, clean: 0, nuance: 0, manual: 0, impossible: 0, ruleSkipped: 0, already: 0 },
    runMode: "collect",
    sessionState: "done",
    sessionStateLabel: "Сессия завершена",
    stageLabel: "Готов отчет",
    timing: { averageCycle: "-", eta: "-" },
    title: "Сессия завершена",
    vacancyProgress: "0 из 0",
    visualState: "completed_ready",
  },
  {
    analytics: { done: 0, current: 0, total: 0, good: 0, meh: 0, bad: 0, errors: 0, letters: 0 },
    collection: { found: 0, aiEligible: 0, duplicateGroups: 0, duplicateVacancies: 0, duplicateSkipped: 0 },
    companion: { title: "Интерфейс готов", text: "Сессия завершилась с проблемой, которую нужно проверить." },
    id: "failed_with_unresolved_action",
    nextAction: "Продолжите работу, когда будете готовы.",
    responses: { sent24h: 0, dailyResponseLimit: 0, sent: 0, clean: 0, nuance: 0, manual: 0, impossible: 0, ruleSkipped: 0, already: 0 },
    runMode: "collect",
    sessionState: "failed_with_unresolved_action",
    sessionStateLabel: "Проблема",
    stageLabel: "Работа остановилась",
    timing: { averageCycle: "-", eta: "-" },
    title: "Нужна проверка итогов",
    vacancyProgress: "0 из 0",
    visualState: "completed_report_failed",
  },
]

export const cockpitRuntimeViewProjections: CockpitRuntimeViewProjection[] = [
  notReadyCockpitRuntimeViewProjection,
  ...zeroCockpitRuntimeViewProjectionBase.map((projection) => ({
    ...baseReadiness,
    ...projection,
    controls: defaultControls(projection.sessionState),
    deepSeekPool: { accounts: [] },
    exportReadiness: { ready: false, reason: "Данные результатов пока недоступны." },
    journalEvents: [],
    manualResponseRows: [],
    resultRows: [],
    runtimeConnectionMode: "fixture_preview" as const,
  })),
]
