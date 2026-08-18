export type HhUrlKind = "hh_search_url" | "hh_vacancy_url" | "unsupported_hh_url" | "not_hh_url";

export type HhUrlClassification = {
  kind: HhUrlKind;
  originalUrl: string;
  normalizedUrl: string | null;
  vacancyId: string | null;
  diagnostics: string[];
};
