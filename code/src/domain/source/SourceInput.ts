export type SourceInputType =
  | "hh_search_url"
  | "hh_vacancy_url"
  | "current_hh_search"
  | "current_hh_vacancy";

export type SourceResolutionBranch =
  | "active_hh_tab"
  | "fallback_open_search_tabs"
  | "fallback_open_vacancy_tabs"
  | "no_source_available";

export type SourceValidationState = "valid" | "invalid" | "disabled" | "duplicate";

export type SourceInput = {
  sourceId: string;
  type: SourceInputType;
  url: string;
  label: string;
  enabled: boolean;
  notes: string;
  tags: string[];
  importRowNumber: number | null;
  validationState: SourceValidationState;
  sourceAttributionKey: string;
  vacancyId?: string;
  originalUrl: string;
  sourceResolutionBranch?: SourceResolutionBranch;
};
