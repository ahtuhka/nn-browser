import type { VacancySnapshot } from "../../../domain/vacancy/VacancySnapshot";
import type { HhDiagnosticCode } from "../contracts/HhDiagnosticCode";
import type { HhOrdinaryResponsePathEvidence } from "../contracts/HhOrdinaryResponsePathEvidence";
import type { HhVacancyPageSurface } from "./HhVacancyPageSurface";
import type { HhVacancyQueueAdmission } from "./HhVacancyQueueAdmission";
import type { HhVacancyResponseState } from "./HhVacancyResponseState";
import type { HhVacancyTerminalReason } from "./HhVacancyTerminalReason";

export type HhVacancyObservationName =
  | "ordinary_response_path_present"
  | "ordinary_response_path_absent"
  | "already_applied"
  | "discard_or_rejected"
  | "invited"
  | "archived"
  | "deleted"
  | "unavailable"
  | "global_captcha_candidate"
  | "global_login_candidate"
  | "vacancy_specific_permission_or_login"
  | "unknown_response_surface";

export type HhVacancyObservation = {
  observationName: HhVacancyObservationName;
  vacancy: VacancySnapshot;
  responseAvailable: boolean;
  ordinaryResponsePath: HhOrdinaryResponsePathEvidence;
  hasNativeTest: boolean;
  pageSurface: HhVacancyPageSurface;
  responseState: HhVacancyResponseState;
  queueAdmission: HhVacancyQueueAdmission;
  terminalReason: HhVacancyTerminalReason | null;
  diagnostics: HhDiagnosticCode[];
};
