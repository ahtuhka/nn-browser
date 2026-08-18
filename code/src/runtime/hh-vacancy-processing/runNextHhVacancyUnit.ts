import type { RuntimeState } from "../state/RuntimeState";
import { hasHhVacancyTerminal, selectNextHhVacancyAfterTerminal } from "./selectNextHhVacancyAfterTerminal";

export type HhVacancyUnitSelection =
  | { action: "scrape_next"; queueCursor: number }
  | { action: "wait_for_terminal"; vacancyId: string }
  | { action: "complete_queue" };

export function runNextHhVacancyUnit(state: RuntimeState): HhVacancyUnitSelection {
  if (state.currentVacancy && !hasHhVacancyTerminal(state.hhVacancyTerminals, state.currentVacancy.vacancyId)) return { action: "wait_for_terminal", vacancyId: state.currentVacancy.vacancyId };
  const next = selectNextHhVacancyAfterTerminal(state.queue, state.hhVacancyTerminals, state.currentVacancy?.vacancyId);
  return next ? { action: "scrape_next", queueCursor: next.queueCursor } : { action: "complete_queue" };
}
