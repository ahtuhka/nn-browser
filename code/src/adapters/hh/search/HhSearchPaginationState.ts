import type { HhDiagnosticCode } from "../contracts/HhDiagnosticCode";

export type HhSearchPaginationPathMode = "pager_next" | "pager_page" | "final_page" | "not_observed";

export type HhSearchSourcePaginationObservation = {
  currentVisiblePageNumber: number | null;
  currentPageParam: number | null;
  nextPageUrl: string | null;
  paginationPathMode: HhSearchPaginationPathMode;
};

export type HhSearchPaginationState = {
  visitedNormalizedPageUrls: string[];
  nextPageUrl: string | null;
  terminal: boolean;
  diagnostics: HhDiagnosticCode[];
};

export function emptyHhSearchPaginationState(): HhSearchPaginationState {
  return { visitedNormalizedPageUrls: [], nextPageUrl: null, terminal: false, diagnostics: [] };
}
