export const HH_SOURCE_INPUT_SIGNATURES = {
  canonicalOrigin: "https://hh.ru",
  hostWithPathPattern: /^([a-z0-9-]+\.)?hh\.ru\//i,
  sourceUrlLikePattern: /(^https?:\/\/)?([a-z0-9-]+\.)?hh\.ru\/(vacancy\/\d+|search\/vacancy)/i,
  relativeSourceUrlLikePattern: /^\/(vacancy\/\d+|search\/vacancy)/i,
  vacancyPathPattern: /^\/vacancy\/(\d+)/,
  employerPathPattern: /^\/employer\/(\d+)/,
  searchVacancyPath: "/search/vacancy",
  trackingQueryParamPrefixPattern: /^utm_/i,
  trackingQueryKeys: new Set(["hhtmFrom", "hhtmFromLabel", "search_session_id"]),
} as const
