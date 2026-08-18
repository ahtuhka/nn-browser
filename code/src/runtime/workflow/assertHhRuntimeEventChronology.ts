import type { RuntimeEventRecord } from "../contracts/RuntimeEventRecord";
import type { RuntimeState } from "../state/RuntimeState";
import { promptInjectionSanitizationNeeded } from "../hh-ai-stages/promptInjectionSignals";

const CRITICAL = new Set([
  "HH_SOURCE_COLLECTION_STARTED",
  "HH_SOURCE_COLLECTION_ADVANCED",
  "HH_SOURCE_COLLECTION_COMPLETED",
  "QUEUE_FREEZE_STARTED",
  "QUEUE_FREEZE_COMPLETED",
  "VACANCY_UNIT_STARTED",
  "VACANCY_OBSERVATION_READY",
  "AI_STAGE0_ACCEPTED",
  "AI_STAGE1_ACCEPTED",
  "AI_STAGE2_ACCEPTED",
  "AI_STAGE3_ACCEPTED",
  "NATIVE_TEST_READ",
  "NATIVE_TEST_ANSWER_ACCEPTED",
  "NATIVE_TEST_ANSWER_REJECTED",
  "NATIVE_TEST_FILL_COMPLETED",
  "PLANNED_HH_RESPONSE_ACTION_CREATED",
  "ResponseSafetyChecked",
  "ResponseLedgerCommitted",
  "HH_VACANCY_TERMINAL_RECORDED",
  "HH_NEXT_VACANCY_SELECTED",
  "SESSION_DONE",
]);

export function hhRuntimeEventChronologyViolation(state: RuntimeState, event: RuntimeEventRecord): string | null {
  if (!CRITICAL.has(event.type)) return null;
  const has = (type: string) => state.events.some((record) => record.type === type);
  const vacancyId = event.payload.vacancyId ?? (event.payload.vacancy as { vacancyId?: string } | undefined)?.vacancyId;
  switch (event.type) {
    case "HH_SOURCE_COLLECTION_STARTED":
      return state.sourceBatch && !state.hhSourceCollection ? null : "source_collection_started_without_source_batch";
    case "HH_SOURCE_COLLECTION_ADVANCED":
      return state.hhSourceCollection?.status === "collecting" ? null : "source_advanced_without_active_collection";
    case "HH_SOURCE_COLLECTION_COMPLETED":
      return state.hhSourceCollection?.status === "completed" ? null : "source_collection_completed_before_all_sources_terminal";
    case "QUEUE_FREEZE_STARTED":
      return has("HH_SOURCE_COLLECTION_COMPLETED") ? null : "queue_freeze_started_before_source_completion";
    case "QUEUE_FREEZE_COMPLETED":
      return has("HH_SOURCE_COLLECTION_COMPLETED") && has("QUEUE_FREEZE_STARTED") && !state.queueFreeze ? null : "queue_frozen_out_of_order";
    case "VACANCY_UNIT_STARTED":
      return state.queueFreeze && has("QUEUE_FREEZE_COMPLETED") && !state.activeVacancyUnit && !state.currentVacancy ? null : "vacancy_unit_started_out_of_order";
    case "VACANCY_OBSERVATION_READY":
      return state.activeVacancyUnit?.vacancyId === vacancyId && hasVacancyUnitStart(state, String(vacancyId)) ? null : "vacancy_observation_before_unit_start";
    case "AI_STAGE0_ACCEPTED":
      return vacancyId === state.currentVacancy?.vacancyId && state.activeVacancyUnit?.vacancyId === vacancyId && state.vacancyUnitState === "queued_for_ai" && hasVacancyObservation(state, String(vacancyId)) && promptInjectionSanitizationNeeded(state) ? null : "prompt_injection_sanitize_without_signal";
    case "AI_STAGE1_ACCEPTED":
      return vacancyId === state.currentVacancy?.vacancyId && state.activeVacancyUnit?.vacancyId === vacancyId && state.vacancyUnitState === "queued_for_ai" && hasVacancyObservation(state, String(vacancyId)) && !promptInjectionSanitizationNeeded(state) ? null : "ai_route_before_prompt_injection_sanitize";
    case "AI_STAGE2_ACCEPTED":
      return vacancyId === state.currentVacancy?.vacancyId && state.stage1 && (hasVacancyEvent(state, "AI_STAGE1_ACCEPTED", String(vacancyId)) || hasLinkedAiArtifact(state, String(vacancyId), "stage1")) ? null : "ai_stage2_before_route";
    case "AI_STAGE3_ACCEPTED":
      return vacancyId === state.currentVacancy?.vacancyId && state.stage2PlanningText && (hasVacancyEvent(state, "AI_STAGE2_ACCEPTED", String(vacancyId)) || hasLinkedAiArtifact(state, String(vacancyId), "stage2PlanningText")) ? null : "ai_stage3_before_stage2";
    case "PLANNED_HH_RESPONSE_ACTION_CREATED": {
      const action = event.payload.action as { vacancyId?: string } | undefined;
      if (!action) return "response_action_planned_out_of_order";
      return state.mode === "collect_plus_process_plus_respond" && action.vacancyId === state.currentVacancy?.vacancyId && Boolean(state.coverLetterText) && !state.plannedActions.some((item) => item.vacancyId === action.vacancyId) ? null : "response_action_planned_out_of_order";
    }
    case "NATIVE_TEST_READ":
      return vacancyId === state.currentVacancy?.vacancyId && Boolean(state.coverLetterText) && state.plannedActions.some((action) => action.vacancyId === vacancyId) ? null : "native_test_read_out_of_order";
    case "NATIVE_TEST_ANSWER_ACCEPTED":
    case "NATIVE_TEST_ANSWER_REJECTED":
      return vacancyId === state.currentVacancy?.vacancyId && state.currentNativeTest?.status === "observed" ? null : "native_test_answer_out_of_order";
    case "NATIVE_TEST_FILL_COMPLETED":
      return vacancyId === state.currentVacancy?.vacancyId && state.currentNativeTest?.status === "answer_accepted" ? null : "native_test_fill_out_of_order";
    case "ResponseSafetyChecked": {
      const gate = event.payload.gate as { vacancyId?: string } | undefined;
      if (!gate) return "response_safety_checked_out_of_order";
      return state.responseAttemptState === "needs_preflight" && gate.vacancyId === state.currentVacancy?.vacancyId && state.plannedActions.some((action) => action.vacancyId === gate.vacancyId) ? null : "response_safety_checked_out_of_order";
    }
    case "ResponseLedgerCommitted": {
      const record = event.payload.record as { vacancyId?: string } | undefined;
      if (!record) return "response_ledger_committed_out_of_order";
      const stateAllowsLedger = state.responseAttemptState === "preflight_blocked" || state.responseAttemptState === "ready_for_submit" || state.responseAttemptState === "needs_preflight" || state.responseAttemptState === "manual_response";
      const hasGate = state.responseSafetyLedger.responseGateRecords.some((gate) => gate.vacancyId === record.vacancyId);
      const isManualPreSubmitOutcome = state.responseAttemptState === "manual_response" && (record as { outcome?: string }).outcome === "manual_response";
      return stateAllowsLedger && record.vacancyId === state.currentVacancy?.vacancyId && (hasGate || isManualPreSubmitOutcome) && !state.responseLedger.records.some((item) => item.vacancyId === record.vacancyId) ? null : "response_ledger_committed_out_of_order";
    }
    case "HH_VACANCY_TERMINAL_RECORDED":
      return state.currentVacancy && state.activeVacancyUnit?.vacancyId === state.currentVacancy.vacancyId ? null : "vacancy_terminal_without_active_unit";
    case "HH_NEXT_VACANCY_SELECTED":
      return state.currentVacancy && state.hhVacancyTerminals.some((record) => record.vacancyId === state.currentVacancy?.vacancyId) ? null : "next_vacancy_before_terminal";
    case "SESSION_DONE":
      return has("QUEUE_FREEZE_COMPLETED") && (state.mode === "collect" || state.queue.every((vacancy) => state.hhVacancyTerminals.some((record) => record.vacancyId === vacancy.vacancyId))) ? null : "session_done_before_queue_terminal";
    default:
      return null;
  }
}

function hasVacancyUnitStart(state: RuntimeState, vacancyId: string): boolean {
  return hasVacancyEvent(state, "VACANCY_UNIT_STARTED", vacancyId);
}

function hasVacancyObservation(state: RuntimeState, vacancyId: string): boolean {
  return state.events.some((event) => event.type === "VACANCY_OBSERVATION_READY" && (event.payload.vacancy as { vacancyId?: string } | undefined)?.vacancyId === vacancyId);
}

function hasVacancyEvent(state: RuntimeState, type: string, vacancyId: string): boolean {
  return state.events.some((event) => event.type === type && event.payload.vacancyId === vacancyId);
}

function hasLinkedAiArtifact(state: RuntimeState, vacancyId: string, field: "stage1" | "stage2PlanningText"): boolean {
  const started = [...state.events].reverse().find((event) => event.type === "VACANCY_UNIT_STARTED" && event.payload.vacancyId === vacancyId);
  if (!started) return false;
  const artifact = record(started.payload.priorWorkArtifact) ?? record(started.payload.sharedDuplicateArtifact);
  return field === "stage1" ? Boolean(record(artifact?.stage1)) : typeof artifact?.stage2PlanningText === "string" && artifact.stage2PlanningText.trim().length > 0;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
