import type { HhDiagnosticCode } from "../contracts/HhDiagnosticCode";
import type { HhSearchPaginationState } from "./HhSearchPaginationState";
import type { HhSearchSourcePageObservation } from "./HhSearchSourceState";
import { normalizeHhSearchUrl } from "../url/normalizeHhSearchUrl";

export function advanceHhSearchPaginationState(input: {
  current: HhSearchPaginationState;
  page: HhSearchSourcePageObservation;
}): HhSearchPaginationState {
  const visited = new Set(input.current.visitedNormalizedPageUrls);
  visited.add(normalized(input.page.normalizedPageUrl));
  const diagnostics = new Set<HhDiagnosticCode>([...input.current.diagnostics, ...input.page.diagnostics]);
  const nextPageUrl = input.page.pagination.nextPageUrl ? normalized(input.page.pagination.nextPageUrl) : null;

  if (!nextPageUrl) {
    return { visitedNormalizedPageUrls: [...visited], nextPageUrl: null, terminal: true, diagnostics: [...diagnostics] };
  }

  if (visited.has(nextPageUrl)) {
    diagnostics.add("pagination_loop_guard");
    return { visitedNormalizedPageUrls: [...visited], nextPageUrl: null, terminal: true, diagnostics: [...diagnostics] };
  }

  return { visitedNormalizedPageUrls: [...visited], nextPageUrl, terminal: false, diagnostics: [...diagnostics] };
}

function normalized(url: string): string {
  return normalizeHhSearchUrl(url).normalizedUrl ?? url;
}
