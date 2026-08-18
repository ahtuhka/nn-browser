import type { PlannedHhResponseAction } from "../../domain/response/PlannedHhResponseAction";
import type { RuntimeState } from "../state/RuntimeState";

export function plannedResponseActionForCurrentVacancy(state: RuntimeState): PlannedHhResponseAction | undefined {
  const vacancyId = state.currentVacancy?.vacancyId;
  return state.plannedActions.find((action) => action.vacancyId === vacancyId);
}

export function responseTimeVacancyRefreshNeeded(state: RuntimeState): boolean {
  if (state.mode !== "collect_plus_process_plus_respond" || state.responseAttemptState !== "needs_preflight" || !state.currentVacancy) return false;
  const plannedAction = plannedResponseActionForCurrentVacancy(state);
  if (!plannedAction) return false;
  const observedAt = Date.parse(state.currentVacancyObservation?.vacancy.observedAt ?? "");
  const plannedAt = Date.parse(plannedAction.createdAt);
  return !Number.isFinite(observedAt) || !Number.isFinite(plannedAt) || observedAt < plannedAt;
}
