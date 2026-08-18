import { cockpitRuntimeViewProjections, notReadyCockpitRuntimeViewProjection, type CockpitRuntimeViewProjection, type CockpitVisualState, type SessionState } from "../../model/cockpitRuntimeViewProjection"
import { missingReadinessGates, type MissingReadinessGate } from "../../model/readiness"
import type { RuntimeStatusDetails } from "../../ports/runtimeTruthProjection"
import type { RuntimeTruthProjection } from "../../ports/runtimeTruthProjection"
import { humanizeRuntimeReason } from "./runtimeReasonDisplay"

export function mapRuntimeTruthToCockpitRuntimeViewProjection(truth: RuntimeTruthProjection): CockpitRuntimeViewProjection {
  const fallback = fallbackProjectionForState(truth.sessionState)
  const analytics = truth.counters.analytics
  const statusDetails = truth.statusDetails
  const reportFailed = truth.companion?.finalSessionReportStatus === "failed" || truth.marketIntelligence?.status === "failed"
  const sessionStateLabel = sessionStateLabelFromStatus(truth.sessionState, statusDetails, fallback)
  const stageLabel = reportFailed && truth.sessionState === "done"
    ? "Итоги готовы без текста ИИ"
    : stageLabelFromStatus(truth.sessionState, statusDetails, fallback)
  const visualState = visualStateFromStatus(truth.sessionState, statusDetails, reportFailed)
  const nextAction = nextActionFromTruth(truth, fallback)
  const sessionHealthShortPreview = truth.companion?.sessionHealthShortPreview
  const sessionHealthDetailed = truth.companion?.sessionHealthDetailed
  const sessionHealthSections = truth.companion?.sessionHealthSections
  const marketShortPreview = truth.marketIntelligence?.marketShortPreview
  const marketDetailedAnalysis = truth.marketIntelligence?.marketDetailedAnalysis
  const marketReportSections = truth.marketIntelligence?.marketReportSections
  const recommendations = truth.marketIntelligence?.profileVsMarketRecommendationTexts?.join("\n")
  const companion = {
    title: userFacingCompanionLine(truth.companionStatus?.title, stageLabel),
    text: sessionHealthShortPreview ?? userFacingCompanionLine(truth.companionStatus?.text, nextAction),
    time: truth.companionStatus?.time ?? (statusDetails?.currentWorkWindow === "open" ? "Рабочее окно открыто" : fallback.companion.time),
    market: marketShortPreview,
    sessionHealthShortPreview,
    sessionHealthDetailed,
    sessionHealthSections,
    marketDetailedAnalysis,
    marketReportSections,
    marketShortPreview,
    profileVsMarket: marketDetailedAnalysis,
    recommendations,
    finalReportStatus: truth.companion?.finalSessionReportStatus,
    finalReportFailureReason: truth.companion?.failureReason,
    marketReportStatus: truth.marketIntelligence?.status,
    marketReportFailureReason: truth.marketIntelligence?.failureReason,
  }
  return {
    ...fallback,
    capabilities: truth.capabilityFlagStates,
    controls: truth.controls,
    collection: truth.counters.collection,
    companion,
    exportReadiness: truth.exportReadiness,
    id: truth.identity.snapshotId,
    identity: truth.identity,
    journalEvents: truth.journalEvents,
    manualResponseRows: truth.manualResponseRows,
    missingReadinessGates: missingGatesFromReleaseVerdict(truth),
    releaseVerdict: truth.readiness.releaseVerdict,
    responses: truth.counters.responses,
    resultRows: truth.resultRows,
    runMode: truth.identity.runMode,
    runtimeConnectionMode: "runtime_connected",
    sessionState: truth.sessionState,
    analytics,
    title: sessionStateLabel,
    sessionStateLabel,
    stageLabel,
    nextAction,
    waitProblemCategory: statusDetails?.waitProblemCategory,
    waitProblemCause: statusDetails?.waitProblemCause,
    visualState,
    deepSeekPool: truth.deepSeekPool,
    timing: {
      sessionStartedAt: truth.timing?.sessionStartedAt,
      averageCycle: formatAverageVacancyDuration(truth.timing?.averageVacancyMs),
      eta: formatEstimatedRemaining(truth.timing?.estimatedRemainingMs),
    },
    vacancyProgress: vacancyProgressLabel(analytics),
  }
}

function vacancyProgressLabel(analytics: CockpitRuntimeViewProjection["analytics"]): string {
  const total = Math.max(0, analytics.total)
  const current = analytics.current > 0 ? analytics.current : analytics.done
  return `${Math.min(Math.max(0, current), total)} из ${total}`
}

function fallbackProjectionForState(state: SessionState): CockpitRuntimeViewProjection {
  return cockpitRuntimeViewProjections.find((projection) => projection.sessionState === state) ?? notReadyCockpitRuntimeViewProjection
}

function sessionStateLabelFromStatus(
  state: SessionState,
  statusDetails: RuntimeStatusDetails | undefined,
  fallback: CockpitRuntimeViewProjection,
): string {
  const label = typeof statusDetails?.stateLabel === "string" ? statusDetails.stateLabel : state
  const labels: Record<string, string> = {
    planned: "Жду задач",
    start_blocked: "Не готово",
    checking_resumes: "Проверяем резюме",
    collecting: "Сбор вакансий",
    processing: "Работа идет",
    scheduled_wait: "Перерыв по расписанию",
    limit_wait: "Остужаем лимит откликов",
    network_wait: "Ждем сеть",
    provider_unavailable_wait: "Ждем DeepSeek",
    provider_blocked: "DeepSeek недоступен",
    hh_blocked: "Сайт требует внимания",
    workspace_blocked: "Нужно подключить рабочую папку",
    permission_blocked: "Нужно разрешение",
    parked_by_blocker: "Проблема",
    paused_by_user: "Пауза",
    restarted_by_user: "Сессия сброшена",
    done: "Сессия завершена",
    done_with_unresolved_items: "Сессия завершена с вопросами",
    failed_with_unresolved_action: "Проблема",
  }
  return labels[label] ?? fallback.sessionStateLabel
}

function stageLabelFromStatus(
  state: SessionState,
  statusDetails: RuntimeStatusDetails | undefined,
  fallback: CockpitRuntimeViewProjection,
): string {
  const raw = statusDetails?.stageLabel ?? state
  const labels: Record<string, string> = {
    planned: "Работа не идет",
    start_blocked: "Старт не готов",
    checking_resumes: "Сканируем резюме",
    collecting: "Собираем вакансии",
    processing: "Смотрим вакансию",
    scheduled_wait: "Нерабочее время",
    limit_wait: "Остужаем лимиты",
    network_wait: "Ждем интернет",
    provider_unavailable_wait: "Ждем DeepSeek",
    provider_blocked: "DeepSeek заблокирован",
    hh_blocked: "Проблема с сайтом",
    workspace_blocked: "Некуда сохранять",
    permission_blocked: "Нет полномочий",
    parked_by_blocker: "Работа на паузе",
    paused_by_user: "Работа на паузе",
    restarted_by_user: "Данные очищены",
    done: "Готов отчет",
    done_with_unresolved_items: "Не все прошло гладко",
    // Это состояние означает остановленную работу, а не испорченный отчет:
    // подпись про отчет уводила от причины — и человека, и разбор потом.
    failed_with_unresolved_action: "Работа остановилась",
    route_good: "Вакансия хорошая",
    route_meh: "Вакансия средненькая",
    route_bad: "Вакансия плохая",
    letter_accepted: "Письмо написано",
    letter_ready: "Письмо написано",
    needs_preflight: "Смотрим как откликаться",
    preflight_blocked: "Отклик заблокирован",
    opening_response_path: "Идем откликаться",
    reading_response_surface: "Жмем отклик",
    selecting_resume: "Выбираем резюме",
    filling_letter: "Вставляем сопроводительное",
    reading_native_test: "Смотрим есть ли тест",
    answering_native_test: "Проходим тест",
    filling_native_test: "Проходим тест",
    ready_for_submit: "Отклик готов к отправке",
    submitting: "Откликаемся",
    confirming: "Смотрим сработало ли",
    submit_recheck_pending: "Смотрим сработало ли",
    followup_letter_attachment: "Вставляем сопроводительное",
    sent_confirmed: "Откликнулись",
    sent_confirmed_without_letter: "Откликнулись",
    manual_response: "Оставляем человеку",
    manually_sendable: "Оставляем человеку",
    impossible: "Не можем откликнуться",
    impossible_to_send: "Не можем откликнуться",
    local_error_before_submit: "Не получается откликнуться",
    local_error_after_submit: "Непонятно",
    deepseek_stage0: "Очищаем текст вакансии",
    deepseek_stage1: "Оцениваем вакансию",
    deepseek_stage2: "Готовим план отклика",
    deepseek_stage3: "Пишем сопроводительное",
  }
  return labels[raw] ?? fallback.stageLabel
}

function visualStateFromStatus(state: SessionState, statusDetails: RuntimeStatusDetails | undefined, reportFailed: boolean): CockpitVisualState {
  if (state === "failed_with_unresolved_action" || state === "done_with_unresolved_items") return "completed_report_failed"
  if (state === "done" && reportFailed) return "completed_report_failed"
  if (statusDetails?.mascotState === "done" || state === "done") return "completed_ready"
  if (state === "paused_by_user") return "paused"
  if (state === "scheduled_wait") return "schedule_wait"
  if (state === "limit_wait") return "limit_cooling"
  if (state === "checking_resumes") return "checkpoint"
  if (statusDetails?.mascotState === "blocked" || state.endsWith("_blocked") || state === "parked_by_blocker" || state === "start_blocked" || state === "provider_unavailable_wait" || state === "network_wait") return "global_blocker"
  if (statusDetails?.mascotState === "waiting") return "schedule_wait"
  if (statusDetails?.mascotState === "working" || state === "collecting" || state === "processing") return "running"
  return "idle"
}

function nextActionFromTruth(truth: RuntimeTruthProjection, fallback: CockpitRuntimeViewProjection): string {
  const status = truth.statusDetails
  const blocker = truth.readiness.releaseVerdict.blockingReasons[0]
  if (truth.sessionState === "start_blocked" && blocker) return `Нужно закрыть блокер готовности: ${humanizeRuntimeReason(blocker)}.`
  if (status?.waitProblemCause) return `Нужно проверить: ${humanizeRuntimeReason(status.waitProblemCause)}.`
  if (status?.nextWakeReasonId) return `Ожидаем: ${humanizeRuntimeReason(status.nextWakeReasonId)}.`
  if (truth.sessionState === "done" && (truth.companion?.finalSessionReportStatus === "failed" || truth.marketIntelligence?.status === "failed")) return "Результаты и XLSX готовы. Текст ИИ не создался."
  if (truth.sessionState === "done" && truth.exportReadiness.ready) return "Можно скачать результаты и журнал."
  if (truth.sessionState === "done") return "Сессия завершена. Откройте итоги."
  return fallback.nextAction
}

function userFacingCompanionLine(value: string | undefined, fallback: string): string {
  const text = value?.trim()
  if (!text || looksLikeInternalToken(text)) return fallback
  return text
}

function looksLikeInternalToken(value: string): boolean {
  return /\b[a-z0-9]+(?:_[a-z0-9]+)+\b/i.test(value) || /^[A-Z0-9_]{3,}$/.test(value.trim())
}

function formatAverageVacancyDuration(valueMs: number | undefined): string {
  if (valueMs === undefined) return "-"
  const seconds = Math.max(0, Math.round(valueMs / 1000))
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return `${minutes}:${String(rest).padStart(2, "0")}`
}

function formatEstimatedRemaining(valueMs: number | undefined): string {
  if (valueMs === undefined) return "-"
  const low = formatHoursMinutes(valueMs * 0.9)
  const high = formatHoursMinutes(valueMs * 1.15)
  return low === high ? low : `${low} - ${high}`
}

function formatHoursMinutes(valueMs: number): string {
  const totalMinutes = Math.max(1, Math.round(valueMs / 60_000))
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours === 0) return `${minutes} мин`
  return minutes ? `${hours} ч ${minutes} мин` : `${hours} ч`
}

function missingGatesFromReleaseVerdict(truth: RuntimeTruthProjection): readonly MissingReadinessGate[] {
  const known = new Set<string>(missingReadinessGates)
  return truth.readiness.releaseVerdict.blockingReasons.filter((reason): reason is MissingReadinessGate => known.has(reason))
}
