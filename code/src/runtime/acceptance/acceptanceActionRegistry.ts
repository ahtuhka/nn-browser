import { HH_COMMAND_IDS } from "../../adapters/hh/contracts/hhCommandIds";
import type { PromptTemplateId } from "../../prompts/PromptTemplateId";
import { RUNTIME_COMMAND_ID_MAP } from "../commands/runtimeCommandIds";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";

const promptAction = <const T extends PromptTemplateId>(id: T): T => id;

export const ACCEPTANCE_ACTION_IDS = {
  hhInspectCurrentContext: HH_COMMAND_IDS.inspectCurrentContext,
  hhCollectSearchPage: HH_COMMAND_IDS.collectSearchPage,
  hhReadNativeTest: HH_COMMAND_IDS.readNativeTest,
  hhReadResponseMatrix: HH_COMMAND_IDS.readResponseMatrix,
  hhFillNativeTestAnswers: HH_COMMAND_IDS.fillNativeTestAnswers,
  hhFillOrAttachCoverLetter: HH_COMMAND_IDS.fillOrAttachCoverLetter,
  hhScanResumes: HH_COMMAND_IDS.scanResumes,
  hhRaiseResume: HH_COMMAND_IDS.raiseResume,

  deepseekNativeTestAnswer: promptAction("deepseek.native_test_answer"),
  companionFinalSessionReport: promptAction("companion.final_session_report"),
  marketFinalMarketAnalysis: promptAction("market.final_market_analysis"),
  marketProfileVsMarket: promptAction("market.profile_vs_market"),
  exportMarketReport: "export_market_report",

  buildRuntimeTruthProjection: "buildRuntimeTruthProjection",
  decideSubmitAuthorization: "decideSubmitAuthorization",
  verifyFollowupAttachment: "verify_followup_attachment",
  commitResponseLedger: "commit_response_ledger",
  recordResumeUpkeepResult: "record_resume_upkeep_result",

  viteBuild: "vite build",
  runtimeSessionStoreReadActiveSessionId: "RuntimeSessionStore.readActiveSessionId",

  queueFreezeCompleted: RUNTIME_EVENT_TYPES.hhQueueFreezeCompleted,
  aiStage1Accepted: RUNTIME_EVENT_TYPES.aiStage1Accepted,
  aiStage2Accepted: RUNTIME_EVENT_TYPES.aiStage2Accepted,
  aiStage3Accepted: RUNTIME_EVENT_TYPES.aiStage3Accepted,
  parkProviderBlocker: "park_provider_blocker",
  verifyBlockerResolution: RUNTIME_COMMAND_ID_MAP.verifyBlockerResolution,

  planResponseActions: "plan_response_actions",
  checkDailyLimit: "check_daily_limit",
  scheduleWait: "schedule_wait",
  responsePacingDelay: "response_pacing_delay",
  responseSafetyChecked: RUNTIME_EVENT_TYPES.responseSafetyChecked,

  buildResultsProjection: "buildResultsProjection",
  exportResultsWorkbook: "exportResultsWorkbook",
  buildJournalTextExportSnapshot: "buildJournalTextExportSnapshot",
  buildFinalReport: "buildFinalReport",

  workspaceChooseFolder: "workspace.choose_folder",
  workspaceArtifactWriterWrite: "WorkspaceArtifactWriter.write",
  reconnectWorkspace: RUNTIME_COMMAND_ID_MAP.reconnectWorkspace,
  deleteLocalProductData: RUNTIME_COMMAND_ID_MAP.deleteLocalProductData,

  renderCockpit: "render_cockpit",
  checkVisibleTextTraceability: "check_visible_text_traceability",
  checkUiContractRegistry: "check_ui_contract_registry",
  a11ySmoke: "a11y_smoke",

  electronHostSmoke: "test:browser:electron",
  hhLiveSmokeBoundary: "smoke:hh-live-smoke-boundary",
  buildAcceptanceReport: "buildAcceptanceReport",
  buildReleaseVerdict: "buildReleaseVerdict",
} as const;

export type AcceptanceActionId = (typeof ACCEPTANCE_ACTION_IDS)[keyof typeof ACCEPTANCE_ACTION_IDS];
