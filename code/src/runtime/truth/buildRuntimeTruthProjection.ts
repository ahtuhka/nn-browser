import type { RuntimeState } from "../state/RuntimeState";
import type { RuntimeTruthProjection } from "./RuntimeTruthProjection";
import type { RuntimeTruthControls } from "./RuntimeTruthProjectionSections";
import { countOpenManualAttention } from "../manual-attention/ManualAttentionQueue";
import { sessionUnfinished } from "../session/sessionUnfinished";
import { isUnresolvedDurableUnit } from "../units/durableUnitRecovery";
import { buildAcceptanceReport } from "../acceptance/buildAcceptanceReport";
import { buildResultsProjection } from "../results/buildResultsProjection";
import { buildRuntimeTruthCollection, buildRuntimeTruthCollectionDiagnostics, buildRuntimeTruthSourceSummary } from "./buildRuntimeTruthCollectionSections";
import { authoritativeRolling24hResponseCount, buildRuntimeTruthAnalytics, buildRuntimeTruthLedgers, buildRuntimeTruthResponseSafety, buildRuntimeTruthResponses, sentResponseLedgerRecords } from "./buildRuntimeTruthResponseSections";
import { buildRuntimeTruthReportCompanion, buildRuntimeTruthStatus } from "./buildRuntimeTruthStatusSections";
import { buildRuntimeTruthCompanion, buildRuntimeTruthMarketIntelligence, buildRuntimeTruthResumeUpkeep } from "./buildRuntimeTruthOwnershipSections";
import { buildRuntimeTruthExportReadiness, buildRuntimeTruthReadiness } from "./buildRuntimeTruthReadinessSections";
import { buildRuntimeTruthTiming } from "./buildRuntimeTruthTimingSections";
import { buildJournalProjection } from "../journal/buildJournalProjection";
import { selectActiveTurboLaneRuntimes } from "../state/selectActiveTurboLanes";

export function buildRuntimeTruthProjection(state: RuntimeState, projectionGeneratedAt: string): RuntimeTruthProjection {
  return buildRuntimeProjection(state, projectionGeneratedAt, false);
}

export function buildRuntimeHotProjection(state: RuntimeState, projectionGeneratedAt: string): RuntimeTruthProjection {
  return buildRuntimeProjection(state, projectionGeneratedAt, true);
}

function buildRuntimeProjection(state: RuntimeState, projectionGeneratedAt: string, hot: boolean): RuntimeTruthProjection {
  const lastEventSeq = state.events.at(-1)?.eventSeq ?? state.events.length;
  const rolling24hSentCount = authoritativeRolling24hResponseCount(state, projectionGeneratedAt);
  const acceptanceReport = buildAcceptanceReport(state, projectionGeneratedAt);
  const sentRecords = sentResponseLedgerRecords(state);
  const currentVacancyIsTerminal = Boolean(state.currentVacancy && state.hhVacancyTerminals.some((record) => record.vacancyId === state.currentVacancy?.vacancyId));
  const turboLanes = selectActiveTurboLaneRuntimes(state);
  const activeVacancyCount = turboLanes.length || (state.currentVacancy && !currentVacancyIsTerminal ? 1 : 0);
  const resultRows = hot ? [] : buildResultsProjection(state);
  const sourceSummary = buildRuntimeTruthSourceSummary(state);
  const manualResponseRows = resultRows.filter((row) => row.response_status === "manual_response");

  return {
    identity: {
      sessionId: state.sessionId,
      mode: state.mode,
      snapshotId: runtimeProjectionSnapshotId(state),
      projectionGeneratedAt,
      lastEventSeq,
      isStale: false,
    },
    sourceSummary,
    collection: buildRuntimeTruthCollection(state),
    collectionDiagnostics: buildRuntimeTruthCollectionDiagnostics(state),
    analytics: buildRuntimeTruthAnalytics(state),
    responses: buildRuntimeTruthResponses(state, sentRecords),
    ledgers: buildRuntimeTruthLedgers(state, rolling24hSentCount, sentRecords),
    responseSafety: buildRuntimeTruthResponseSafety(state),
    statusDetails: buildRuntimeTruthStatus(state),
    timing: buildRuntimeTruthTiming(state),
    reportCompanion: buildRuntimeTruthReportCompanion(state),
    marketIntelligence: buildRuntimeTruthMarketIntelligence(state),
    companion: buildRuntimeTruthCompanion(state),
    resumeUpkeep: buildRuntimeTruthResumeUpkeep(state),
    readiness: buildRuntimeTruthReadiness(state, acceptanceReport),
    controls: buildRuntimeTruthControls(state),
    exportReadiness: buildRuntimeTruthExportReadiness(state),
    status: state.sessionState,
    queue: { cursor: state.queueCursor, items: hot ? state.queue.slice(Math.max(0, state.queueCursor - 20), state.queueCursor + 80) : state.queue },
    counters: {
      sourcesTotal: sourceSummary.totalSources,
      vacanciesQueued: state.queue.length,
      vacanciesProcessed: state.hhVacancyTerminals.length + activeVacancyCount,
      aiAcceptedStages: (turboLanes.length ? turboLanes : [state]).reduce((total, runtime) => total + [runtime.stage0PromptInjectionSanitization, runtime.stage1, runtime.stage2PlanningText, runtime.coverLetterText].filter(Boolean).length, 0),
      responsesPlanned: state.plannedActions.length,
      responsesSentRolling24h: rolling24hSentCount,
      manualAttentionCount: Math.max(countOpenManualAttention(state.manualAttentionQueue), state.responseLedger.records.filter((record) => record.outcome === "manual_response" || record.outcome === "manually_sendable").length),
      impossibleToSendCount: state.responseLedger.records.filter((record) => record.outcome === "impossible_to_send").length,
      durableUnitsTotal: state.durableUnits.length,
      unresolvedDurableUnits: state.durableUnits.filter(isUnresolvedDurableUnit).length,
      workspaceArtifacts: state.workspaceArtifactIndex.records.length,
      acceptanceEvidenceRecords: state.acceptanceEvidenceIndex.records.length,
    },
    plannedActions: hot ? state.plannedActions.slice(-100) : state.plannedActions,
    responseLedger: hot ? state.responseLedger.records.slice(-100) : state.responseLedger.records,
    marketLedger: hot ? state.marketLedger.records.slice(-100) : state.marketLedger.records,
    journalEvents: hot ? buildJournalProjection(state, { minEventSeq: lastEventSeq - 199 }).slice(-100) : buildJournalProjection(state),
    resultRows,
    manualResponseRows,
    capabilityFlags: state.capabilityFlags,
    deepSeekPool: {
      currentSpaceId: state.deepSeekSpacePool.currentSpaceId,
      accounts: state.deepSeekSpacePool.spaceIds.map((spaceId) => ({
        spaceId,
        ...state.deepSeekSpacePool.statuses[spaceId],
        processedVacancies: new Set(state.aiAttemptRecords.filter((record) => record.deepSeekSpaceId === spaceId && record.status === "accepted" && record.vacancyId).map((record) => record.vacancyId)).size,
      })),
    },
  };
}

export function runtimeProjectionSnapshotId(state: RuntimeState): string {
  const lastEventSeq = state.events.at(-1)?.eventSeq ?? state.events.length;
  return `truth_${state.sessionId}_${lastEventSeq}_${state.bridgeJobLedger.envelopes.length}_${state.bridgeJobLedger.records.length}`;
}

function buildRuntimeTruthControls(state: RuntimeState): RuntimeTruthControls {
  const unfinished = sessionUnfinished(state);
  const canResume = canResumeFrom(state.sessionState) || unfinished;
  const canStartFresh = canStartFreshFrom(state.sessionState) && !unfinished;
  const canPause = canPauseFrom(state.sessionState);
  const canRestart = canRestartFrom(state.sessionState);
  return {
    canStartFresh,
    canResume,
    canPause,
    canRestart,
    disabledReason: disabledReason({ canStartFresh, canResume, canPause, canRestart }, state.sessionState),
    pendingCommand: null,
  };
}

function canStartFreshFrom(state: RuntimeState["sessionState"]): boolean {
  return state === "planned"
    || state === "start_blocked"
    || state === "done"
    || state === "done_with_unresolved_items"
    || state === "restarted_by_user";
}

function canPauseFrom(state: RuntimeState["sessionState"]): boolean {
  return state === "checking_resumes"
    || state === "collecting"
    || state === "processing"
    || state === "scheduled_wait"
    || state === "limit_wait"
    || state === "network_wait"
    || state === "provider_unavailable_wait"
    || state === "provider_blocked"
    || state === "hh_blocked"
    || state === "workspace_blocked"
    || state === "permission_blocked"
    || state === "parked_by_blocker";
}

/*
  Сорванная сессия — не законченная, а недоделанная: очередь заморожена, курсор
  на месте, обработанные вакансии посчитаны. Продолжать нужно ее же, а не
  заводить новую с нуля. Начать заново человек по-прежнему может кнопкой сброса
  — это его решение, а не последствие сбоя.
*/
function canResumeFrom(state: RuntimeState["sessionState"]): boolean {
  return state === "failed_with_unresolved_action"
    || state === "paused_by_user"
    || state === "scheduled_wait"
    || state === "limit_wait"
    || state === "network_wait"
    || state === "provider_unavailable_wait"
    || state === "provider_blocked"
    || state === "hh_blocked"
    || state === "workspace_blocked"
    || state === "permission_blocked"
    || state === "parked_by_blocker";
}

function canRestartFrom(state: RuntimeState["sessionState"]): boolean {
  return state !== "planned" && state !== "restarted_by_user";
}

function disabledReason(
  controls: Pick<RuntimeTruthControls, "canStartFresh" | "canResume" | "canPause" | "canRestart">,
  state: RuntimeState["sessionState"],
): string | undefined {
  if (controls.canStartFresh || controls.canResume || controls.canPause || controls.canRestart) return undefined;
  if (state === "planned" || state === "start_blocked") return "Сначала завершите подготовку запуска.";
  if (state === "done" || state === "done_with_unresolved_items") return "Сессия уже завершена.";
  if (state === "restarted_by_user") return "Сессия уже сброшена.";
  return "Команда сейчас недоступна.";
}
