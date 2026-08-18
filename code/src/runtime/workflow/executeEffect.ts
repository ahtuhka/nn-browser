import type { AiProviderPort } from "../ports/AiProviderPort";
import type { HhPort } from "../ports/HhPort";
import type { NetworkHealthPort } from "../ports/NetworkHealthPort";
import type { RuntimeState } from "../state/RuntimeState";
import type { RuntimeEventRecord } from "../contracts/RuntimeEventRecord";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import { hhRuntimeEffectChronologyViolation } from "./assertHhRuntimeEffectChronology";
import type { WorkflowEffect } from "./effectTypes";
import {
  effectEvent,
  hhAiStageEffects,
  hhCollectionEffects,
  hhResponseEffects,
  sessionReportEffects,
  type CandidatePriorWorkPort,
} from "./effectHandlers";

export type { CandidatePriorWorkPort } from "./effectHandlers";

export type RuntimeTraceRecord = {
  event:
    | "turbo_scheduler_started"
    | "turbo_lane_effect_started"
    | "turbo_lane_effect_finished"
    | "turbo_scheduler_stopped"
     | "runtime_store_write"
     | "candidate_crm_collection_started"
     | "candidate_crm_collection_progress"
     | "candidate_crm_collection_completed"
     | "candidate_crm_company_research_started"
     | "candidate_crm_company_research_completed"
     | "candidate_crm_company_research_failed"
     | "workflow_effect_heartbeat"
     | "resume_upkeep_finished"
     | "account_health_checked";
  occurredAt: string;
  sessionId: string;
  correlationId: string;
  collectionKind?: "activity" | "full";
  stage?: "starting" | "profile" | "resumes" | "resume_history" | "negotiations" | "chat_index" | "chat_history" | "enrichment" | "committing";
  collectionStatus?: "completed" | "partial" | "failed" | "skipped";
  accountCount?: number;
  completedUnits?: number;
  totalUnits?: number;
  observedEntities?: number;
  errorCount?: number;
  visitedChats?: number;
  messagesRead?: number;
  turboLaneId?: string;
  deepSeekSpaceId?: string;
  vacancyId?: string;
  effectType?: WorkflowEffect["type"];
  mutationLeaseRequired?: boolean;
  outcome?: "fulfilled" | "rejected";
  durationMs?: number;
  completedEffectCount?: number;
  activeLaneCount?: number;
  inFlightLaneCount?: number;
  terminalVacancyCount?: number;
  queueVacancyCount?: number;
  reasonCode?: string;
  resumesSeen?: number;
  raisedCount?: number;
  cooldownSkippedCount?: number;
  diagnosticCount?: number;
  diagnostics?: string[];
  pageKind?: string;
  accountKind?: "hh" | "deepseek";
  accountStatus?: string;
  revision?: number;
  changedRowCount?: number;
  payloadBytes?: number;
  decomposeMs?: number;
  encryptMs?: number;
  sqliteMs?: number;
  sqliteOffMainThread?: boolean;
  totalMs?: number;
};

export type RuntimeTraceSink = (record: RuntimeTraceRecord) => void;

export type RuntimePorts = {
  hh: HhPort;
  ai: AiProviderPort;
  network?: NetworkHealthPort;
  candidatePriorWork?: CandidatePriorWorkPort;
  runtimeTrace?: RuntimeTraceSink;
  cancelInFlight?: (input: { sessionId: string; controlEpoch: number }) => Promise<void>;
};

export async function executeEffect(state: RuntimeState, effect: WorkflowEffect, ports: RuntimePorts): Promise<RuntimeEventRecord> {
  const violation = hhRuntimeEffectChronologyViolation(state, effect);
  if (violation) return effectEvent(state, RUNTIME_EVENT_TYPES.runtimeBlocked, { reason: violation });

  switch (effect.type) {
    case "HH_INSPECT_CURRENT_CONTEXT": return hhCollectionEffects.inspectCurrentContext(state, ports.hh);
    case "START_HH_SOURCE_COLLECTION": return hhCollectionEffects.startSourceCollection(state);
    case "HH_COLLECT_CURRENT_SOURCE": return hhCollectionEffects.collectCurrentSource(state, ports.hh);
    case "COMPLETE_HH_SOURCE_COLLECTION": return effectEvent(state, RUNTIME_EVENT_TYPES.hhSourceCollectionCompleted, hhCollectionEffects.sourceCollectionCompletedPayload(state.hhSourceCollection));
    case "START_HH_QUEUE_FREEZE": return effectEvent(state, RUNTIME_EVENT_TYPES.hhQueueFreezeStarted, { sourceBatchId: state.sourceBatch?.sourceBatchId });
    case "FREEZE_HH_QUEUE": return hhCollectionEffects.freezeHhQueue(state, ports.candidatePriorWork);
    case "START_HH_VACANCY_UNIT": return hhCollectionEffects.startVacancyUnit(state);
    case "HH_SCRAPE_VACANCY": return hhCollectionEffects.scrapeVacancy(state, ports.hh);
    case "MARK_HH_VACANCY_TERMINAL": return hhCollectionEffects.markVacancyTerminal(state);
    case "START_NEXT_HH_VACANCY_OR_FINISH": return hhCollectionEffects.startNextVacancyOrFinish(state);
    case "DEEPSEEK_STAGE0_PROMPT_INJECTION_SANITIZE": return hhAiStageEffects.runStage0(state, ports.ai);
    case "DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE": return hhAiStageEffects.runStage1(state, ports.ai);
    case "DEEPSEEK_STAGE2_RESPONSE_PLAN_FIXED_RESUME": return hhAiStageEffects.runStage2(state, ports.ai);
    case "DEEPSEEK_STAGE3_COVER_LETTER": return hhAiStageEffects.runStage3(state, ports.ai);
    case "CREATE_PLANNED_HH_RESPONSE_ACTION": return hhResponseEffects.createPlannedAction(state);
    case "HH_READ_NATIVE_TEST": return hhResponseEffects.readNativeTest(state, ports.hh);
    case "DEEPSEEK_NATIVE_TEST_ANSWER": return hhResponseEffects.runNativeTestAnswer(state, ports.ai);
    case "HH_FILL_NATIVE_TEST_ANSWERS": return hhResponseEffects.fillNativeTestAnswers(state, ports.hh);
    case "COMMIT_NATIVE_TEST_MANUAL_RESPONSE": return hhResponseEffects.commitNativeTestManualResponse(state);
    case "HH_EXECUTE_RESPONSE_FLOW": return hhResponseEffects.executeResponseFlow(state, ports.hh);
    case "CHECK_RESPONSE_SAFETY": return hhResponseEffects.checkResponseSafety(state);
    case "COMMIT_RESPONSE_LEDGER": return hhResponseEffects.commitResponseLedger(state);
    case "RUN_MARKET_INTELLIGENCE_REPORT": return sessionReportEffects.runMarketIntelligenceReport(state, ports.ai);
    case "RUN_COMPANION_FINAL_SESSION_REPORT": return sessionReportEffects.runCompanionFinalSessionReport(state, ports.ai);
    case "BLOCK_HH_CONVEYOR": return effectEvent(state, RUNTIME_EVENT_TYPES.runtimeBlocked, { reason: state.hhConveyorViolation ?? state.hhSourceCollection?.blockedReason ?? "hh_conveyor_blocked" });
    case "MARK_SESSION_DONE": return effectEvent(state, RUNTIME_EVENT_TYPES.sessionDone, hhCollectionEffects.sessionDonePayload(state));
  }
}
