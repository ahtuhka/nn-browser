import type { VacancySnapshot } from "../../domain/vacancy/VacancySnapshot";
import type { RuntimeState } from "../state/RuntimeState";

export type HhVacancyAiInput = {
  vacancy: VacancySnapshot;
  queueFreezeEvent: "QUEUE_FREEZE_COMPLETED";
  vacancyObservationEvent: "VACANCY_OBSERVATION_READY";
  sourceAttributionRefs: readonly string[];
};

export function buildVacancyAiInput(state: RuntimeState): HhVacancyAiInput | null {
  if (!state.queueFreeze || !state.currentVacancy || state.vacancyUnitState !== "queued_for_ai") return null;
  const refs = state.queueFreeze.sourceAttributionRefsByVacancyId.find((item) => item.vacancyId === state.currentVacancy?.vacancyId)?.refs ?? [];
  return { vacancy: state.currentVacancy, queueFreezeEvent: "QUEUE_FREEZE_COMPLETED", vacancyObservationEvent: "VACANCY_OBSERVATION_READY", sourceAttributionRefs: refs.map((ref) => `${ref.sourceId}:${ref.sourceAttributionKey}`) };
}
