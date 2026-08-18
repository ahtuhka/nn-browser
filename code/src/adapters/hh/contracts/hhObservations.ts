import type { VacancyRef } from "../../../domain/vacancy/VacancyRef";
import type { HhDiagnosticCode } from "./HhDiagnosticCode";
import type { HhEvidenceKind } from "./HhEvidenceKind";
import type { HhObservationKind } from "./HhObservationKind";
import type { HhQueueCandidate } from "../queue/HhQueueCandidate";
export type { HhVacancyObservation } from "../vacancy/HhVacancyObservation";
export type { HhResumeInventoryObservation } from "../resume/HhResumeInventoryObservation";
export type { HhResumeUpkeepObservation } from "../resume/HhResumeUpkeepObservation";
export type { HhBlockerObservation } from "../blockers/HhBlockerObservation";

export const HH_OBSERVATION_NAMES = [
  "ordinary_response_path_present",
  "ordinary_response_path_absent",
  "already_applied",
  "discard_or_rejected",
  "invited",
  "archived",
  "deleted",
  "unavailable",
  "captcha_observed",
  "global_login_observed",
  "global_captcha_candidate",
  "global_login_candidate",
  "vacancy_specific_permission_or_login",
  "source_unavailable_or_error",
  "resume_upkeep_auth_or_captcha_observed",
  "resume_upkeep_completed",
  "resume_upkeep_blocked",
  "resume_inventory_observed",
  "zero_resume_wizard",
  "resume_inventory_unusable",
  "candidate_crm_observed",
  "resume_inventory_auth_or_captcha_observed",
  "unknown_response_surface",
] as const;

export type HhObservationName = (typeof HH_OBSERVATION_NAMES)[number];


export type HhCurrentContextResolution =
  | "active_hh_tab"
  | "fallback_open_search_tabs"
  | "fallback_open_vacancy_tabs"
  | "no_source_available";

export type HhCurrentContextObservation = {
  observationName: "source_unavailable_or_error" | "ordinary_response_path_present" | "ordinary_response_path_absent";
  resolution: HhCurrentContextResolution;
  sourceType?: "hh_search" | "hh_vacancy";
  sourceBatchId?: string;
  url?: string;
  diagnostics: { unusableActiveTab?: boolean; inspectedOpenSearchTabs: number; inspectedOpenVacancyTabs: number };
};

export type HhSearchPageObservation = {
  observationName: "ordinary_response_path_present" | "ordinary_response_path_absent" | "source_unavailable_or_error";
  candidates: VacancyRef[];
  ignoredCandidates: Array<{ vacancyId?: string; reason: string }>;
  queueCandidates?: HhQueueCandidate[];
  normalizedPageUrl: string;
  hydrationReadiness: "hydrated" | "empty_verified" | "parser_drift_or_hydration_timeout";
  pagination: {
    currentVisiblePageNumber: number | null;
    currentPageParam: number | null;
    nextPageUrl: string | null;
    paginationPathMode: "pager_next" | "pager_page" | "final_page" | "not_observed";
  };
  diagnostics: HhDiagnosticCode[];
};

export type HhEvidenceRef = {
  evidenceKind: HhEvidenceKind;
  evidenceRef: string;
};

export type HhDiagnosticRef = {
  code: HhDiagnosticCode;
  message: string;
};

export type HhTypedObservationEnvelope<TObservation> = {
  observationKind: HhObservationKind;
  observation: TObservation;
  evidence: HhEvidenceRef[];
  diagnostics: HhDiagnosticRef[];
};
