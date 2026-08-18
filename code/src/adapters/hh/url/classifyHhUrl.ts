import type { HhUrlClassification } from "./HhUrlClassification";
import { normalizeHhSearchUrl } from "./normalizeHhSearchUrl";
import { normalizeHhVacancyUrl } from "./normalizeHhVacancyUrl";
import { isHhHost, parseHhUrl } from "../contracts/hhUrl";

export function classifyHhUrl(rawUrl: string): HhUrlClassification {
  const vacancy = normalizeHhVacancyUrl(rawUrl);
  if (vacancy.ok) {
    return {
      kind: "hh_vacancy_url",
      originalUrl: rawUrl,
      normalizedUrl: vacancy.canonicalUrl,
      vacancyId: vacancy.vacancyId,
      diagnostics: vacancy.diagnostics,
    };
  }

  const search = normalizeHhSearchUrl(rawUrl);
  if (search.ok) {
    return {
      kind: "hh_search_url",
      originalUrl: rawUrl,
      normalizedUrl: search.normalizedUrl,
      vacancyId: null,
      diagnostics: search.diagnostics,
    };
  }

  const parsed = parseHhUrl(rawUrl);
  const kind = parsed && isHhHost(parsed.hostname) ? "unsupported_hh_url" : "not_hh_url";
  return {
    kind,
    originalUrl: rawUrl,
    normalizedUrl: null,
    vacancyId: null,
    diagnostics: [...vacancy.diagnostics, ...search.diagnostics],
  };
}
