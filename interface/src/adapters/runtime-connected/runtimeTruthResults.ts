import type { SettingsResultsTableProjection } from "../../../external-surfaces/settings-dialog/SettingsDialogContent"
import { exportCockpitRows } from "../export/exportCockpitRows"
import { emptyFinalReportState, type FinalReportState } from "../../model/finalReportState"
import { notReadyCockpitRuntimeViewProjection, type CockpitRuntimeViewProjection } from "../../model/cockpitRuntimeViewProjection"
import { APPROVED_RESULTS_EXPORT_HEADERS } from "../../model/resultsExportSchema"

export const runtimeUnavailableCockpitRuntimeViewProjection: CockpitRuntimeViewProjection = {
  ...notReadyCockpitRuntimeViewProjection,
  id: "runtime_unavailable",
  companion: {
    title: "NN недоступен",
    text: "NN пока не вернул данные для интерфейса.",
    time: "Нет связи с NN",
  },
  nextAction: "Нужно восстановить подключение к NN и заново получить состояние сессии.",
  runtimeConnectionMode: "runtime_connected",
  stageLabel: "NN недоступен",
  title: "NN недоступен",
}

export function selectRuntimeConnectedProjection(runtimeProjection: CockpitRuntimeViewProjection | null): CockpitRuntimeViewProjection {
  return runtimeProjection ?? runtimeUnavailableCockpitRuntimeViewProjection
}

export function buildRuntimeResultsTableProjection(projection: CockpitRuntimeViewProjection): SettingsResultsTableProjection {
  return {
    errorMessage: "",
    headers: [...APPROVED_RESULTS_EXPORT_HEADERS],
    reloadToken: projection.identity?.snapshotId ?? projection.id,
    rows: exportCockpitRows(projection.resultRows),
    sessionId: projection.identity?.sessionId,
    state: "ready",
    title: projection.exportReadiness.ready
      ? "Результаты текущей сессии"
      : projection.exportReadiness.reason ?? "Результаты появятся после завершения сессии",
  }
}

export function buildRuntimeFinalReportState(projection: CockpitRuntimeViewProjection): FinalReportState {
  const responseOutcomesSummary = [
    `Отправлено автоматически: ${projection.responses.sent}`,
    `Уже откликались: ${projection.responses.already}`,
    `Нужно внимание: ${projection.responses.manual}`,
    `Невозможно отправить: ${projection.responses.impossible}`,
    `Пропущено правилом: ${projection.responses.ruleSkipped}`,
    `С нюансом: ${projection.responses.nuance}`,
  ].join("; ")

  return {
    ...emptyFinalReportState,
    sessionHealthShortPreview: projection.companion.sessionHealthShortPreview || emptyFinalReportState.sessionHealthShortPreview,
    sessionHealthDetailed: projection.companion.sessionHealthDetailed || emptyFinalReportState.sessionHealthDetailed,
    responseOutcomesSummary,
    marketShortPreview: projection.companion.marketShortPreview ?? emptyFinalReportState.marketShortPreview,
    marketDetailedAnalysis: projection.companion.marketDetailedAnalysis ?? emptyFinalReportState.marketDetailedAnalysis,
    profileVsMarket: projection.companion.profileVsMarket ?? emptyFinalReportState.profileVsMarket,
    recommendations: projection.companion.recommendations ?? emptyFinalReportState.recommendations,
  }
}
