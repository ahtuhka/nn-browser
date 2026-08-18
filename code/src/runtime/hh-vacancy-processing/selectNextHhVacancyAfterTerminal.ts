import type { VacancyRef } from "../../domain/vacancy/VacancyRef";
import type { HhVacancyTerminalRecord } from "./markHhVacancyTerminal";

export function hasHhVacancyTerminal(records: readonly HhVacancyTerminalRecord[], vacancyId: string): boolean {
  return records.some((record) => record.vacancyId === vacancyId);
}

export function selectNextHhVacancyAfterTerminal(queue: readonly VacancyRef[], records: readonly HhVacancyTerminalRecord[], currentVacancyId?: string): { vacancy: VacancyRef; queueCursor: number } | null {
  if (currentVacancyId && !hasHhVacancyTerminal(records, currentVacancyId)) return null;
  const terminal = new Set(records.map((record) => record.vacancyId));
  const queueCursor = queue.findIndex((vacancy) => !terminal.has(vacancy.vacancyId));
  return queueCursor === -1 ? null : { vacancy: queue[queueCursor], queueCursor };
}
