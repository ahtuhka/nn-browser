import type { HhDiagnosticCode } from "../contracts/HhDiagnosticCode";
import type { HhVacancyObservationName } from "./HhVacancyObservation";
import type { HhVacancyPageSurface } from "./HhVacancyPageSurface";
import type { HhVacancyQueueAdmission } from "./HhVacancyQueueAdmission";
import type { HhVacancyResponseState } from "./HhVacancyResponseState";
import type { HhVacancyTerminalReason } from "./HhVacancyTerminalReason";

const TERMINAL = new Set<HhVacancyTerminalReason>(["already_applied", "discard_or_rejected", "invited", "archived", "deleted", "unavailable", "ordinary_response_path_absent", "unknown_response_surface", "global_blocker", "vacancy_specific_permission_or_login"]);

export function classifyHhVacancyObservation(input: {
  observationName: HhVacancyObservationName;
  pageSurface: HhVacancyPageSurface;
  vacancyId: string;
}): { responseState: HhVacancyResponseState; queueAdmission: HhVacancyQueueAdmission; terminalReason: HhVacancyTerminalReason | null; diagnostics: HhDiagnosticCode[] } {
  const responseState = toResponseState(input.observationName);
  const terminalReason = toTerminalReason(responseState);
  const diagnostics: HhDiagnosticCode[] = input.vacancyId ? [] : ["vacancy_identity_unresolved"];
  return {
    responseState,
    terminalReason,
    diagnostics,
    queueAdmission: responseState === "ordinary_response_path_present" && input.vacancyId ? "ai_route_eligible" : terminalReason ? "terminal_before_ai" : "manual_attention",
  };
}

function toResponseState(name: HhVacancyObservationName): HhVacancyResponseState {
  if (name === "global_captcha_candidate" || name === "global_login_candidate") return "global_blocker";
  return name;
}

function toTerminalReason(state: HhVacancyResponseState): HhVacancyTerminalReason | null {
  if (state === "global_blocker") return "global_blocker";
  return TERMINAL.has(state as HhVacancyTerminalReason) ? state as HhVacancyTerminalReason : null;
}
