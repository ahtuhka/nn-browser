import type { RuntimeState } from "../state/RuntimeState";
import { hasHhVacancyTerminal } from "../hh-vacancy-processing/selectNextHhVacancyAfterTerminal";

/*
  Сессию узнают по работе, а не по ярлыку состояния. Замороженная очередь, в
  которой остались необработанные вакансии, — это недоделанная сессия, каким бы
  словом ни было названо ее состояние.

  Раньше решение принималось только по названию состояния, и стоило работе
  остановиться под ярлыком, который считался итоговым, как кнопка предлагала
  начать заново поверх полутора тысяч необработанных вакансий.
*/
function hasUnfinishedFrozenWork(state: RuntimeState): boolean {
  if (!state.queueFreeze || state.queue.length === 0) return false;
  return state.queue.some((vacancy) => !hasHhVacancyTerminal(state.hhVacancyTerminals, vacancy.vacancyId));
}

export function sessionWorking(sessionState: RuntimeState["sessionState"]): boolean {
  return sessionState === "checking_resumes" || sessionState === "collecting" || sessionState === "processing";
}

export function sessionUnfinished(state: RuntimeState): boolean {
  return !sessionWorking(state.sessionState) && state.sessionState !== "restarted_by_user" && hasUnfinishedFrozenWork(state);
}
