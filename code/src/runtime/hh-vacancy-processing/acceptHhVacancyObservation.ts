import type { HhVacancyObservation } from "../../adapters/hh/contracts/hhObservations";
import type { HhVacancyTerminalKind } from "./markHhVacancyTerminal";

export type HhVacancyObservationDecision =
  | { kind: "ai_ready"; vacancyId: string; unitState: "queued_for_ai"; diagnostics: readonly string[]; evidenceRefs: readonly string[] }
  | { kind: "terminal"; vacancyId: string; terminalKind: HhVacancyTerminalKind; reasonCode: string; diagnostics: readonly string[]; evidenceRefs: readonly string[] };

export function acceptHhVacancyObservation(observation: HhVacancyObservation): HhVacancyObservationDecision {
  const vacancyId = observation.vacancy.vacancyId;
  if (observation.queueAdmission === "ai_route_eligible" && observation.responseState === "ordinary_response_path_present") {
    return { kind: "ai_ready", vacancyId, unitState: "queued_for_ai", diagnostics: observation.diagnostics, evidenceRefs: [observation.observationName, vacancyId] };
  }
  const reasonCode = observation.terminalReason ?? observation.responseState ?? observation.observationName;
  return { kind: "terminal", vacancyId, terminalKind: terminalKind(observation), reasonCode, diagnostics: observation.diagnostics, evidenceRefs: [observation.observationName, vacancyId] };
}

function terminalKind(observation: HhVacancyObservation): HhVacancyTerminalKind {
  if (observation.observationName === "already_applied") return "already_applied";
  if (observation.hasNativeTest || observation.observationName === "unknown_response_surface") return "manually_sendable";
  if (observation.observationName === "discard_or_rejected" || observation.observationName === "invited" || observation.responseState === "ordinary_response_path_absent") return "impossible_to_send";
  if (observation.observationName === "archived" || observation.observationName === "deleted" || observation.observationName === "unavailable" || observation.observationName === "vacancy_specific_permission_or_login") return "local_error_before_submit";
  return "terminal_before_ai";
}
