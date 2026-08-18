import type { RuntimeState } from "../state/RuntimeState";
import type { WorkflowEffect } from "./effectTypes";
import { hasHhVacancyTerminal } from "../hh-vacancy-processing/selectNextHhVacancyAfterTerminal";
import { promptInjectionSanitizationNeeded } from "../hh-ai-stages/promptInjectionSignals";
import { responseTimeVacancyRefreshNeeded } from "./responseTimeVacancyRefresh";

export function planNextEffect(state: RuntimeState): WorkflowEffect | null {
  if (String(state.sessionState) === "done") return null;
  if (state.sessionState === "paused_by_user") return null;
  if (state.hhConveyorViolation || state.hhSourceCollection?.status === "blocked") return { type: "BLOCK_HH_CONVEYOR" };
  if (!state.sourceBatch) return { type: "HH_INSPECT_CURRENT_CONTEXT" };
  if (!state.hhSourceCollection && !state.queueFreeze) return { type: "START_HH_SOURCE_COLLECTION" };
  if (state.hhSourceCollection?.status === "collecting") return { type: "HH_COLLECT_CURRENT_SOURCE" };
  if (!hasEvent(state, "HH_SOURCE_COLLECTION_COMPLETED") && !state.queueFreeze) return { type: "COMPLETE_HH_SOURCE_COLLECTION" };
  if (!hasEvent(state, "QUEUE_FREEZE_STARTED") && !state.queueFreeze) return { type: "START_HH_QUEUE_FREEZE" };
  if (!state.queueFreeze) return { type: "FREEZE_HH_QUEUE" };
  if (state.queueFreeze && state.queue.length === 0) return { type: "MARK_SESSION_DONE" };
  if (state.marketIntelligenceState.terminalProcessingRequested) {
    const marketDone = state.marketIntelligenceState.status === "ready" || state.marketIntelligenceState.status === "failed";
    const companionDone = state.companionState.finalSessionReport.status === "ready" || state.companionState.finalSessionReport.status === "failed";
    if (state.marketIntelligenceState.status === "queued") return { type: "RUN_MARKET_INTELLIGENCE_REPORT" };
    if (marketDone && state.companionState.finalSessionReport.status === "queued") return { type: "RUN_COMPANION_FINAL_SESSION_REPORT" };
    if (marketDone && companionDone) return { type: "MARK_SESSION_DONE" };
  }
  if (!state.activeVacancyUnit && !state.currentVacancy && state.queue.every((vacancy) => hasHhVacancyTerminal(state.hhVacancyTerminals, vacancy.vacancyId))) {
    return { type: "START_NEXT_HH_VACANCY_OR_FINISH" };
  }
  if (state.currentVacancy && hasHhVacancyTerminal(state.hhVacancyTerminals, state.currentVacancy.vacancyId)) return { type: "START_NEXT_HH_VACANCY_OR_FINISH" };
  if (!state.activeVacancyUnit && !state.currentVacancy) return { type: "START_HH_VACANCY_UNIT" };
  if (state.activeVacancyUnit && !state.currentVacancy) return { type: "HH_SCRAPE_VACANCY" };
  if (state.mode === "collect" && state.currentVacancy && state.activeVacancyUnit) return { type: "MARK_HH_VACANCY_TERMINAL" };
  if (state.currentVacancy && state.activeVacancyUnit && !state.stage1) {
    if (promptInjectionSanitizationNeeded(state)) return { type: "DEEPSEEK_STAGE0_PROMPT_INJECTION_SANITIZE" };
    return { type: "DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE" };
  }
  if (state.stage1?.route === "ROUTE_BAD" || (state.stage1?.route === "ROUTE_MEH" && state.routeResponsePolicy === "respond_good_only")) return { type: "MARK_HH_VACANCY_TERMINAL" };
  if (state.stage1?.route === "ROUTE_GOOD" && !state.stage2PlanningText) return { type: "DEEPSEEK_STAGE2_RESPONSE_PLAN_FIXED_RESUME" };
  if (state.stage1?.route === "ROUTE_MEH" && state.routeResponsePolicy === "respond_good_and_meh" && !state.stage2PlanningText) return { type: "DEEPSEEK_STAGE2_RESPONSE_PLAN_FIXED_RESUME" };
  if (state.stage2PlanningText && !state.coverLetterText) return { type: "DEEPSEEK_STAGE3_COVER_LETTER" };
  if (state.coverLetterText && state.mode === "collect_plus_process") return { type: "MARK_HH_VACANCY_TERMINAL" };
  if (state.coverLetterText && state.mode === "collect_plus_process_plus_respond") {
    const vacancyId = state.currentVacancy?.vacancyId;
    if (!state.plannedActions.some((action) => action.vacancyId === vacancyId)) return { type: "CREATE_PLANNED_HH_RESPONSE_ACTION" };
    if (state.responseLedger.records.some((record) => record.vacancyId === vacancyId)) return { type: "MARK_HH_VACANCY_TERMINAL" };
    if (responseTimeVacancyRefreshNeeded(state)) return { type: "HH_SCRAPE_VACANCY" };
    const nativeTest = state.currentNativeTest?.vacancyId === vacancyId ? state.currentNativeTest : undefined;
    if (state.responseAttemptState === "needs_preflight" && !nativeTest) return { type: "HH_READ_NATIVE_TEST" };
    if (nativeTest?.status === "observed") return { type: "DEEPSEEK_NATIVE_TEST_ANSWER" };
    if (nativeTest?.status === "answer_accepted") return { type: "HH_FILL_NATIVE_TEST_ANSWERS" };
    if (nativeTest?.status === "manual_required") return { type: "COMMIT_NATIVE_TEST_MANUAL_RESPONSE" };
    if (state.responseAttemptState === "needs_preflight") return { type: "CHECK_RESPONSE_SAFETY" };
    if (state.responseAttemptState === "preflight_blocked" && !state.responseLedger.records.some((record) => record.vacancyId === vacancyId)) return { type: "COMMIT_RESPONSE_LEDGER" };
    if (state.responseAttemptState === "preflight_blocked") return { type: "MARK_HH_VACANCY_TERMINAL" };
    if (state.responseAttemptState === "ready_for_submit") {
      return { type: "HH_EXECUTE_RESPONSE_FLOW" };
    }
  }
  return null;
}

function hasEvent(state: RuntimeState, type: string): boolean {
  return state.events.some((event) => event.type === type);
}
