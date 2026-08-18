import type { RuntimeState } from "../state/RuntimeState";
import type { WorkflowEffect } from "./effectTypes";
import { promptInjectionSanitizationNeeded } from "../hh-ai-stages/promptInjectionSignals";
import { responseTimeVacancyRefreshNeeded } from "./responseTimeVacancyRefresh";

export function hhRuntimeEffectChronologyViolation(state: RuntimeState, effect: WorkflowEffect): string | null {
  const has = (type: string) => state.events.some((event) => event.type === type);
  switch (effect.type) {
    case "START_HH_SOURCE_COLLECTION":
      return state.sourceBatch && !state.hhSourceCollection && !state.queueFreeze ? null : "source_collection_start_out_of_order";
    case "HH_COLLECT_CURRENT_SOURCE":
      return state.hhSourceCollection?.status === "collecting" && !state.queueFreeze ? null : "source_collection_not_active";
    case "COMPLETE_HH_SOURCE_COLLECTION":
      return state.hhSourceCollection?.status === "completed" && !has("HH_SOURCE_COLLECTION_COMPLETED") ? null : "source_collection_not_terminal";
    case "START_HH_QUEUE_FREEZE":
      return has("HH_SOURCE_COLLECTION_COMPLETED") && !has("QUEUE_FREEZE_STARTED") ? null : "queue_freeze_start_before_source_completion";
    case "FREEZE_HH_QUEUE":
      return has("HH_SOURCE_COLLECTION_COMPLETED") && has("QUEUE_FREEZE_STARTED") && !state.queueFreeze ? null : "queue_freeze_before_source_completion";
    case "START_HH_VACANCY_UNIT":
      return state.queueFreeze && has("QUEUE_FREEZE_COMPLETED") && !state.activeVacancyUnit && !state.currentVacancy ? null : "vacancy_unit_start_before_queue_freeze_or_terminal";
    case "HH_SCRAPE_VACANCY":
      return state.queueFreeze && state.activeVacancyUnit && hasVacancyUnitStart(state, state.activeVacancyUnit.vacancyId) && (!state.currentVacancy || responseTimeVacancyRefreshNeeded(state)) ? null : "vacancy_scrape_before_vacancy_unit_start";
    case "DEEPSEEK_STAGE0_PROMPT_INJECTION_SANITIZE":
      return state.activeVacancyUnit && state.currentVacancy?.vacancyId === state.activeVacancyUnit.vacancyId && state.vacancyUnitState === "queued_for_ai" && promptInjectionSanitizationNeeded(state) ? null : "prompt_injection_sanitize_without_signal";
    case "DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE":
      return state.activeVacancyUnit && state.currentVacancy?.vacancyId === state.activeVacancyUnit.vacancyId && state.vacancyUnitState === "queued_for_ai" && !promptInjectionSanitizationNeeded(state) ? null : "ai_route_before_prompt_injection_sanitize";
    case "DEEPSEEK_STAGE2_RESPONSE_PLAN_FIXED_RESUME":
      return state.currentVacancy && state.stage1 && !state.stage2PlanningText ? null : "ai_stage2_before_route";
    case "DEEPSEEK_STAGE3_COVER_LETTER":
      return state.currentVacancy && state.stage2PlanningText && !state.coverLetterText ? null : "ai_stage3_before_stage2";
    case "CREATE_PLANNED_HH_RESPONSE_ACTION":
      return state.mode === "collect_plus_process_plus_respond" && state.currentVacancy && state.activeVacancyUnit?.vacancyId === state.currentVacancy.vacancyId && Boolean(state.coverLetterText) && !state.plannedActions.some((action) => action.vacancyId === state.currentVacancy?.vacancyId) ? null : "response_action_planned_out_of_order";
    case "HH_READ_NATIVE_TEST":
      return state.mode === "collect_plus_process_plus_respond" && state.currentVacancy && Boolean(state.coverLetterText) && state.plannedActions.some((action) => action.vacancyId === state.currentVacancy?.vacancyId) && !state.currentNativeTest ? null : "native_test_read_out_of_order";
    case "DEEPSEEK_NATIVE_TEST_ANSWER":
      return state.currentVacancy && state.currentNativeTest?.vacancyId === state.currentVacancy.vacancyId && state.currentNativeTest.status === "observed" ? null : "native_test_answer_out_of_order";
    case "HH_FILL_NATIVE_TEST_ANSWERS":
      return state.currentVacancy && state.currentNativeTest?.vacancyId === state.currentVacancy.vacancyId && state.currentNativeTest.status === "answer_accepted" ? null : "native_test_fill_out_of_order";
    case "COMMIT_NATIVE_TEST_MANUAL_RESPONSE":
      return state.currentVacancy && state.currentNativeTest?.vacancyId === state.currentVacancy.vacancyId && state.currentNativeTest.status === "manual_required" && !state.responseLedger.records.some((record) => record.vacancyId === state.currentVacancy?.vacancyId) ? null : "native_test_manual_commit_out_of_order";
    case "CHECK_RESPONSE_SAFETY":
      return state.currentVacancy && state.responseAttemptState === "needs_preflight" && state.plannedActions.some((action) => action.vacancyId === state.currentVacancy?.vacancyId) ? null : "response_safety_checked_out_of_order";
    case "HH_EXECUTE_RESPONSE_FLOW":
      return state.mode === "collect_plus_process_plus_respond" && state.currentVacancy && state.responseAttemptState === "ready_for_submit" && Boolean(state.coverLetterText) && state.plannedActions.some((action) => action.vacancyId === state.currentVacancy?.vacancyId) && state.responseSafetyLedger.responseGateRecords.some((record) => record.vacancyId === state.currentVacancy?.vacancyId && record.allowed) && !state.responseLedger.records.some((record) => record.vacancyId === state.currentVacancy?.vacancyId) ? null : "response_flow_out_of_order";
    case "COMMIT_RESPONSE_LEDGER":
      return state.currentVacancy && state.responseAttemptState === "preflight_blocked" && state.responseSafetyLedger.responseGateRecords.some((record) => record.vacancyId === state.currentVacancy?.vacancyId) && !state.responseLedger.records.some((record) => record.vacancyId === state.currentVacancy?.vacancyId) ? null : "response_ledger_committed_out_of_order";
    case "RUN_MARKET_INTELLIGENCE_REPORT":
      return state.marketIntelligenceState.terminalProcessingRequested && state.marketIntelligenceState.status === "queued" ? null : "market_intelligence_report_out_of_order";
    case "RUN_COMPANION_FINAL_SESSION_REPORT":
      return state.marketIntelligenceState.terminalProcessingRequested && (state.marketIntelligenceState.status === "ready" || state.marketIntelligenceState.status === "failed") && state.companionState.finalSessionReport.status === "queued" ? null : "companion_final_report_out_of_order";
    case "MARK_HH_VACANCY_TERMINAL":
      return state.activeVacancyUnit && state.currentVacancy?.vacancyId === state.activeVacancyUnit.vacancyId ? null : "vacancy_terminal_without_active_unit";
    case "START_NEXT_HH_VACANCY_OR_FINISH":
      return (state.currentVacancy && state.hhVacancyTerminals.some((record) => record.vacancyId === state.currentVacancy?.vacancyId))
        || (!state.currentVacancy && !state.activeVacancyUnit && state.queue.every((vacancy) => state.hhVacancyTerminals.some((record) => record.vacancyId === vacancy.vacancyId)))
        ? null
        : "next_vacancy_before_current_terminal";
    case "MARK_SESSION_DONE":
      return has("QUEUE_FREEZE_COMPLETED") && (state.mode === "collect" || state.queue.every((vacancy) => state.hhVacancyTerminals.some((record) => record.vacancyId === vacancy.vacancyId))) ? null : "session_done_before_conveyor_terminal";
    case "BLOCK_HH_CONVEYOR":
      return state.hhSourceCollection?.status === "blocked" || Boolean(state.hhConveyorViolation) ? null : "conveyor_block_without_violation";
    default:
      return null;
  }
}

function hasVacancyUnitStart(state: RuntimeState, vacancyId: string): boolean {
  return state.events.some((event) => event.type === "VACANCY_UNIT_STARTED" && event.payload.vacancyId === vacancyId);
}
