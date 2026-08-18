import { canonicalHhUrl, hasUrlUserInfo, isHhHost, parseHhUrl, stripTrailingSlash } from "../contracts/hhUrl";

export type HhVacancyUrlNormalization = {
  ok: boolean;
  originalUrl: string;
  canonicalUrl: string | null;
  vacancyId: string | null;
  diagnostics: string[];
};

export function normalizeHhVacancyUrl(rawUrl: string): HhVacancyUrlNormalization {
  const parsed = parseHhUrl(rawUrl);
  if (!parsed) {
    return failure(rawUrl, "invalid_url");
  }
  if (hasUrlUserInfo(parsed)) {
    return failure(rawUrl, "url_userinfo_not_allowed");
  }
  if (!isHhHost(parsed.hostname)) {
    return failure(rawUrl, "not_hh_host");
  }

  const vacancyMatch = stripTrailingSlash(parsed.pathname).match(/^\/vacancy\/(\d+)$/);
  if (!vacancyMatch) {
    return failure(rawUrl, "vacancy_id_not_found");
  }

  const vacancyId = vacancyMatch[1];
  return {
    ok: true,
    originalUrl: rawUrl,
    // Vacancy URL is identity. Keep only canonical hh vacancy id URL; query/hash never define identity.
    canonicalUrl: canonicalHhUrl(`/vacancy/${vacancyId}`),
    vacancyId,
    diagnostics: parsed.search ? ["vacancy_query_dropped"] : [],
  };
}

function failure(rawUrl: string, diagnostic: string): HhVacancyUrlNormalization {
  return { ok: false, originalUrl: rawUrl, canonicalUrl: null, vacancyId: null, diagnostics: [diagnostic] };
}
