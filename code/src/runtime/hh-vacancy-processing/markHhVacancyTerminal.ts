import type { FitCapsule, RouteOutcome, Stage1RouteFitCapsule } from "../../domain/ai/RouteOutcome";
import type { VacancySnapshot } from "../../domain/vacancy/VacancySnapshot";
import type { HhEmployerObservation } from "../../adapters/hh/candidate-crm/HhCandidateCrmObservation";

export type HhVacancyTerminalKind = "terminal_before_ai" | "route_bad" | "route_meh_excluded" | "letter_ready" | "sent_confirmed" | "sent_confirmed_without_letter" | "manually_sendable" | "impossible_to_send" | "already_applied" | "local_error_before_submit" | "local_error_after_submit";

export type HhVacancyTerminalRecord = {
  terminalRecordId: string;
  sessionId: string;
  vacancyId: string;
  terminalKind: HhVacancyTerminalKind;
  reasonCode: string;
  recordedAt: string;
  evidenceRefs: readonly string[];
  route?: RouteOutcome;
  fitCapsule?: FitCapsule;
  stage1?: Stage1RouteFitCapsule;
  vacancySnapshot?: VacancySnapshot;
  companySnapshot?: HhEmployerObservation;
  coverLetterText?: string;
  stage2PlanningText?: string;
  selectedResumeId?: string;
  duplicateGroupId?: string;
  duplicateRepresentativeVacancyId?: string;
};

export function markHhVacancyTerminal(records: readonly HhVacancyTerminalRecord[], record: HhVacancyTerminalRecord): readonly HhVacancyTerminalRecord[] {
  return records.some((current) => current.terminalRecordId === record.terminalRecordId || current.vacancyId === record.vacancyId) ? records : [...records, record];
}

export function buildHhVacancyTerminalRecord(input: Omit<HhVacancyTerminalRecord, "terminalRecordId">): HhVacancyTerminalRecord {
  return { ...input, terminalRecordId: `hh_vacancy_terminal_${input.sessionId}_${input.vacancyId}_${input.recordedAt.replace(/[-:.]/g, "")}` };
}
