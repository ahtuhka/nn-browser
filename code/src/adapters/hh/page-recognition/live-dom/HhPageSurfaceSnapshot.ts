export type HhPageProvider = "hh" | "unknown";

export type HhPageSurfaceKind =
  | "search"
  | "vacancy"
  | "response_form"
  | "resume_inventory"
  | "captcha"
  | "global_login"
  | "vacancy_specific_permission_or_login"
  | "archived_deleted_unavailable"
  | "already_applied_or_chat"
  | "unknown";

export type HhPageRiskState =
  | "ordinary_readable"
  | "requires_scoped_reader"
  | "global_blocker_candidate"
  | "local_unavailable"
  | "unknown";

export type HhPageGlobalSignals = {
  pageName: string | null;
  luxPageName: string | null;
  documentTitle: string | null;
  canonicalUrl: string | null;
  ogUrl: string | null;
};

export type HhDomSignalSnapshot = {
  dataQa: string[];
  forms: string[];
  buttons: string[];
  vacancyIds: string[];
  responseMarkers: string[];
  resumeMarkers: string[];
  captchaOrLoginMarkers: string[];
  modalMarkers: string[];
};

export type HhPageSurfaceSnapshot = {
  provider: HhPageProvider;
  pageKind: HhPageSurfaceKind;
  riskState: HhPageRiskState;
  observedUrl: string | null;
  title: string | null;
  signals: HhDomSignalSnapshot;
  pageGlobals: HhPageGlobalSignals;
};
