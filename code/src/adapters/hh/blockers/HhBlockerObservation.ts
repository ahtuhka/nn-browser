export type HhBlockerClass = "hh_captcha" | "hh_global_login" | "vacancy_specific_permission_or_login" | "source_unavailable_or_error" | "none" | "unknown";
export type HhBlockerScope = "global" | "source" | "vacancy" | "response" | "resume_upkeep";

export type HhBlockerObservation = {
  observationName: "captcha_observed" | "global_login_observed" | "global_captcha_candidate" | "global_login_candidate" | "vacancy_specific_permission_or_login" | "source_unavailable_or_error";
  blockerClass: HhBlockerClass;
  scope: HhBlockerScope;
  url?: string;
  checkId?: string;
  diagnostics: string[];
  evidenceRefs: string[];
  observedAt: string;
};
