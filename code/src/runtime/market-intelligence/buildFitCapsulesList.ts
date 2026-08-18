import type { FitCapsulesList } from "../../domain/market/FitCapsulesList";
import { routeOutcomeLabel, type FitCapsule, type RouteOutcome } from "../../domain/ai/RouteOutcome";
import type { RuntimeState } from "../state/RuntimeState";

export function buildFitCapsulesList(state: RuntimeState, builtAt = new Date().toISOString()): FitCapsulesList {
  const byVacancyId = new Map<string, FitCapsulesList["items"][number]>();
  for (const terminal of state.hhVacancyTerminals) {
    if (!terminal.fitCapsule) continue;
    byVacancyId.set(terminal.vacancyId, {
      vacancyId: terminal.vacancyId,
      route: terminal.route,
      fitCapsule: withRouteLabel(terminal.fitCapsule, terminal.route),
      sourceRef: terminal.terminalRecordId,
    });
  }

  if (state.currentVacancy && state.stage1?.fitCapsule && !byVacancyId.has(state.currentVacancy.vacancyId)) {
    byVacancyId.set(state.currentVacancy.vacancyId, {
      vacancyId: state.currentVacancy.vacancyId,
      route: state.stage1.route,
      fitCapsule: withRouteLabel(state.stage1.fitCapsule, state.stage1.route),
      sourceRef: "runtime_current_stage1",
    });
  }

  return {
    sessionId: state.sessionId,
    items: [...byVacancyId.values()],
    builtAt,
    sourceOfTruthEventSeq: state.events.length,
  };
}

function withRouteLabel(fitCapsule: FitCapsule, route?: RouteOutcome): FitCapsule {
  return route ? { ...fitCapsule, routeLabel: routeOutcomeLabel(route) } : fitCapsule;
}
