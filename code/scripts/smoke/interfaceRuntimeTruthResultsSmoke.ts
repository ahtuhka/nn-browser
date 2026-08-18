import assert from "node:assert/strict";
import { normalizeRuntimeTruthProjection } from "../../../interface/src/adapters/runtime-connected/normalizeRuntimeTruthProjection";
import { buildRuntimeFinalReportState, buildRuntimeResultsTableProjection, selectRuntimeConnectedProjection } from "../../../interface/src/adapters/runtime-connected/runtimeTruthResults";
import { mapRuntimeTruthToCockpitRuntimeViewProjection } from "../../../interface/src/adapters/runtime-connected/mapRuntimeTruthToCockpitRuntimeViewProjection";
import { APPROVED_RESULTS_EXPORT_HEADERS, serializeResultsRow, type ResultsRow } from "../../../interface/src/model/resultsExportSchema";
import { clientExportHeaders } from "../../../interface/external-surfaces/settings-dialog/results-table/results-table.schema";
import type { RuntimeTruthProjection } from "../../../interface/src/ports/runtimeTruthProjection";
import { buildJournalTextExportSnapshot } from "../../src/runtime/journal/buildJournalTextExportSnapshot";
import { buildResultsExportSnapshot } from "../../src/runtime/results/buildResultsExportSnapshot";
import { USER_FACING_RESULTS_XLSX_COLUMNS } from "../../src/runtime/results/ResultsExportField";
import type { JournalProjectionRecord } from "../../src/runtime/journal/JournalProjectionRecord";
import type { ResultsProjectionRecord } from "../../src/runtime/results/ResultsProjectionRecord";

const resultRow = {
  ...serializeResultsRow({
    vacancy_id: "987",
    vacancy_url: "https://hh.ru/vacancy/987",
    vacancy_title: "TypeScript Workflow Engineer",
    employer_name: "Runtime Truth LLC",
    response_status: "manual_response",
    response_outcome: "manually_sendable",
    display_reason_code: "no_apply_path",
    display_reason: "На hh.ru нет обычного отклика",
    manual_response_context: "Нужно открыть форму вручную.",
  }),
  display_reason_code: "no_apply_path",
  response_outcome: "manually_sendable",
  response_status: "manual_response",
} satisfies ResultsRow;

const runtimeResultRow = {
  vacancy_id: "987",
  vacancy_url: "https://hh.ru/vacancy/987",
  vacancy_title: "TypeScript Workflow Engineer",
  employer_name: "Runtime Truth LLC",
  analysis_status: "accepted",
  route: "good",
  cover_letter_presence: "present",
  response_status: "manual_response",
  response_outcome: "manually_sendable",
  display_reason_code: "no_apply_path",
  display_reason: "На hh.ru нет обычного отклика",
  manual_response_context: "Нужно открыть форму вручную.",
  sent_without_letter: false,
  submit_uncertainty: false,
} satisfies ResultsProjectionRecord;

const journalRecord = {
  journalId: "journal_runtime_truth_results_1",
  sessionId: "runtime-session-987",
  eventSeq: 12,
  level: "info",
  kind: "COMPANION_FINAL_SESSION_REPORT_ACCEPTED",
  scope: "session",
  title: "Финальный отчет принят",
  message: "Runtime завершил сессию.",
  createdAt: "2026-01-01T00:00:00.000Z",
  evidenceRefs: ["runtime_truth_fixture"],
} satisfies JournalProjectionRecord;

const truth: RuntimeTruthProjection = {
  identity: {
    isStale: false,
    lastEventSeq: 12,
    projectionGeneratedAt: "2026-01-01T00:00:00.000Z",
    runMode: "collect_plus_process_plus_respond",
    sessionId: "runtime-session-987",
    snapshotId: "runtime-snapshot-987",
  },
  readiness: {
    releaseVerdict: {
      verdict: "ready_for_full_response",
      blockingReasons: [],
      limitedScopeReasons: [],
      evidenceRefs: ["runtime_truth_fixture"],
    },
  },
  controls: {
    canStartFresh: true,
    canResume: false,
    canPause: false,
    canRestart: false,
    pendingCommand: null,
  },
  capabilityFlagStates: [],
  deepSeekPool: { accounts: [] },
  journalEvents: [],
  resultRows: [resultRow],
  manualResponseRows: [resultRow],
  sessionState: "done",
  statusDetails: {
    mascotState: "done",
    stageLabel: "done",
    stateLabel: "done",
  },
  exportReadiness: { ready: true, reason: null },
  counters: {
    analytics: { done: 1, current: 1, total: 1, good: 1, meh: 0, bad: 0, errors: 0, letters: 1 },
    collection: { found: 1, aiEligible: 1, duplicateGroups: 0, duplicateVacancies: 0, duplicateSkipped: 0 },
    responses: { sent24h: 0, dailyResponseLimit: 20, sent: 0, clean: 0, nuance: 0, manual: 1, impossible: 0, ruleSkipped: 0, already: 0 },
  },
  companionStatus: {
    title: "Готов финальный отчет",
    text: "Сессия завершена.",
    market: "Рынок: одна сохраненная вакансия из runtime truth.",
  },
  companion: {
    sessionHealthDetailed: "Runtime завершил сессию.",
    sessionHealthShortPreview: "Сессия завершена.",
  },
  marketIntelligence: {
    marketDetailedAnalysis: "Рынок: одна сохраненная вакансия из runtime truth.",
    marketShortPreview: "Рынок: 1 вакансия.",
    profileVsMarketRecommendationTexts: [],
  },
};

const projection = mapRuntimeTruthToCockpitRuntimeViewProjection(truth);
const failedProjection = mapRuntimeTruthToCockpitRuntimeViewProjection({
  ...truth,
  companion: { finalSessionReportStatus: "failed", failureReason: "technical_error" },
  marketIntelligence: { status: "failed", failureReason: "generation_in_progress" },
});
const resultsTable = buildRuntimeResultsTableProjection(projection);
const finalReport = buildRuntimeFinalReportState(projection);
const resultsExport = buildResultsExportSnapshot([runtimeResultRow], "2026-01-01T00:00:00.000Z");
const journalExport = buildJournalTextExportSnapshot({
  sessionId: "runtime-session-987",
  generatedAt: "2026-01-01T00:00:00.000Z",
  journal: [journalRecord],
});
const unavailableProjection = selectRuntimeConnectedProjection(null);
const cooldownProjection = normalizeRuntimeTruthProjection({
  identity: { ...truth.identity, mode: truth.identity.runMode },
  readiness: truth.readiness,
  capabilityFlags: [],
  sourceSummary: {},
  collection: { collectedCandidates: 1, duplicateGroups: 0, duplicateVacancies: 0, duplicateSkippedByPolicy: 0, alreadyProcessed: 0 },
  collectionDiagnostics: {},
  analytics: { aiEligibleTotal: 1, currentAiEligibleIndex: 1, completedAiProcessingCount: 1, routeGoodCount: 1, routeMehCount: 0, routeBadCount: 0, routeErrorCount: 0, lettersReady: 1 },
  responses: { sentAutomaticTotal: 0, sentClean: 0, sentWithNuance: 0, manualQueue: 1, impossibleToSend: 0, notSentByRule: 0, alreadyApplied: 0 },
  ledgers: { rolling24hSentCount: 0 },
  responseSafety: {},
  statusDetails: truth.statusDetails,
  reportCompanion: {},
  marketIntelligence: truth.marketIntelligence,
  companion: truth.companion,
  resumeUpkeep: {},
  controls: truth.controls,
  exportReadiness: truth.exportReadiness,
  queue: {},
  counters: {},
  plannedActions: [],
  responseLedger: [],
  marketLedger: [],
  journalEvents: [],
  resultRows: [],
  manualResponseRows: [],
  deepSeekPool: { accounts: [{ spaceId: "deepseek-1", state: "cooldown", processedVacancies: 3 }] },
  status: "done",
});

assert.deepEqual([...APPROVED_RESULTS_EXPORT_HEADERS], [...USER_FACING_RESULTS_XLSX_COLUMNS]);
assert.deepEqual([...clientExportHeaders], [...USER_FACING_RESULTS_XLSX_COLUMNS]);
assert.equal(resultsTable.reloadToken, "runtime-snapshot-987");
assert.equal(resultsTable.rows.length, 1);
assert.equal(resultsTable.rows[0].vacancy_id, "987");
assert.equal(resultsTable.rows[0].employer_name, "Runtime Truth LLC");
assert.equal(resultsTable.rows[0].selected_resume_intended, "");
assert.equal(finalReport.sessionHealthDetailed, "Runtime завершил сессию.");
assert.equal(finalReport.marketDetailedAnalysis, "Рынок: одна сохраненная вакансия из runtime truth.");
assert.equal(finalReport.responseOutcomesSummary.includes("Нужно внимание: 1"), true);
assert.equal(finalReport.sessionHealthDetailed.includes("фикстур"), false);
assert.equal(failedProjection.visualState, "completed_report_failed");
assert.equal(failedProjection.stageLabel, "Итоги готовы без текста ИИ");
assert.equal(failedProjection.companion.finalReportFailureReason, "technical_error");
assert.equal(failedProjection.nextAction.includes("XLSX"), true);
assert.equal(resultsExport.delimiter, "tab");
assert.equal(resultsExport.rows.length, 1);
assert.equal(resultsExport.rows[0].vacancy_id, "987");
assert.equal(resultsExport.rows[0].cover_letter_text, "");
assert.equal(journalExport.exportKind, "Journal");
assert.equal(journalExport.fileExtension, ".txt");
assert.equal(journalExport.content.includes("Runtime завершил сессию."), true);
assert.equal(unavailableProjection.runtimeConnectionMode, "runtime_connected");
assert.equal(unavailableProjection.releaseVerdict.verdict, "not_ready");
assert.equal(unavailableProjection.resultRows.length, 0);
assert.equal(cooldownProjection.deepSeekPool.accounts[0]?.state, "cooldown");

console.log(JSON.stringify({
  smoke: "interface_runtime_truth_results",
  rows: resultsTable.rows.length,
  exportRows: resultsExport.rows.length,
  journalExport: journalExport.fileExtension,
  reloadToken: resultsTable.reloadToken,
  unavailableMode: unavailableProjection.runtimeConnectionMode,
}));
