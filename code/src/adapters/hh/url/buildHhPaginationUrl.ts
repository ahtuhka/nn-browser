import { normalizeHhSearchUrl } from "./normalizeHhSearchUrl";

export type HhPaginationUrlBuildResult = {
  ok: boolean;
  normalizedPageUrl: string | null;
  visiblePageNumber: number | null;
  pageParam: number | null;
  diagnostics: string[];
};

export function buildHhPaginationUrl(searchUrl: string, visiblePageNumber: number): HhPaginationUrlBuildResult {
  if (!Number.isInteger(visiblePageNumber) || visiblePageNumber < 1) {
    return failure("invalid_visible_page_number");
  }

  const normalized = normalizeHhSearchUrl(searchUrl);
  if (!normalized.ok || !normalized.normalizedUrl) {
    return failure("invalid_search_url");
  }

  const url = new URL(normalized.normalizedUrl);
  const pageParam = visiblePageNumber - 1;
  url.searchParams.set("page", String(pageParam));
  return {
    ok: true,
    normalizedPageUrl: url.toString(),
    visiblePageNumber,
    pageParam,
    diagnostics: [],
  };
}

function failure(diagnostic: string): HhPaginationUrlBuildResult {
  return { ok: false, normalizedPageUrl: null, visiblePageNumber: null, pageParam: null, diagnostics: [diagnostic] };
}
