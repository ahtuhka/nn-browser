import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import type { RuntimeState } from "../state/RuntimeState";
import type { RuntimeTruthTiming } from "./RuntimeTruthProjectionSections";

export function buildRuntimeTruthTiming(state: RuntimeState): RuntimeTruthTiming {
  const sessionStartedAt = state.events.find((event) => event.type === RUNTIME_EVENT_TYPES.sessionStarted)?.occurredAt;
  const vacancyStartedAtById = new Map<string, string>();
  for (const event of state.events) {
    if (event.type !== RUNTIME_EVENT_TYPES.hhVacancyUnitStarted) continue;
    const vacancyId = typeof event.payload?.vacancyId === "string" ? event.payload.vacancyId : undefined;
    if (vacancyId && !vacancyStartedAtById.has(vacancyId)) vacancyStartedAtById.set(vacancyId, event.occurredAt);
  }

  const completedDurations = state.hhVacancyTerminals
    .map((record) => durationMs(vacancyStartedAtById.get(record.vacancyId), record.recordedAt))
    .filter((value): value is number => typeof value === "number");
  const averageVacancyMs = completedDurations.length
    ? Math.round(completedDurations.reduce((sum, value) => sum + value, 0) / completedDurations.length)
    : undefined;
  const remainingVacancyCount = Math.max(0, state.queue.length - state.hhVacancyTerminals.length);
  const healthyTurboCapacity = state.turboRuntime?.lanes.filter((lane) => lane.status !== "disabled").length ?? 0;
  const capacity = state.sessionSnapshot?.turboModeEnabled ? healthyTurboCapacity : 1;

  return {
    sessionStartedAt,
    completedVacancyCount: completedDurations.length,
    averageVacancyMs,
    estimatedRemainingMs: averageVacancyMs === undefined || capacity < 1 ? undefined : averageVacancyMs * Math.ceil(remainingVacancyCount / capacity),
  };
}

function durationMs(startedAt: string | undefined, finishedAt: string): number | undefined {
  const started = startedAt ? Date.parse(startedAt) : NaN;
  const finished = Date.parse(finishedAt);
  if (!Number.isFinite(started) || !Number.isFinite(finished) || finished < started) return undefined;
  return finished - started;
}
