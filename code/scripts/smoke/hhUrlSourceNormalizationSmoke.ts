import { buildHhSourceBatch } from "../../src/adapters/hh/source/buildHhSourceBatch";
import { buildHhPaginationUrl } from "../../src/adapters/hh/url/buildHhPaginationUrl";
import { classifyHhUrl } from "../../src/adapters/hh/url/classifyHhUrl";
import { normalizeHhSearchUrl } from "../../src/adapters/hh/url/normalizeHhSearchUrl";
import { normalizeHhVacancyUrl } from "../../src/adapters/hh/url/normalizeHhVacancyUrl";

const vacancy = normalizeHhVacancyUrl("https://bugulma.hh.ru/vacancy/130871893?hhtmFrom=main&utm_source=x");
if (!vacancy.ok || vacancy.canonicalUrl !== "https://hh.ru/vacancy/130871893" || vacancy.vacancyId !== "130871893") {
  throw new Error("vacancy URL normalization failed");
}

const search = normalizeHhSearchUrl("https://spb.hh.ru/search/vacancy?text=qa&area=1&professional_role=156&professional_role=10&utm_source=x&unknown=value&hhtmFrom=main");
if (!search.ok || !search.normalizedUrl?.startsWith("https://hh.ru/search/vacancy?")) {
  throw new Error("search URL normalization failed");
}
if (!search.normalizedUrl.includes("professional_role=156") || !search.normalizedUrl.includes("professional_role=10")) {
  throw new Error("repeated search params were not preserved");
}
if (!search.normalizedUrl.includes("unknown=value") || search.normalizedUrl.includes("utm_source")) {
  throw new Error("search query preservation/removal rule failed");
}

const fragileSearch = normalizeHhSearchUrl("/search/vacancy?text=C%2B%2B&area=1&unknown=a&unknown=b&HHTMFrom=x&UTM_Source=y&search_session_id=z#ignore");
if (!fragileSearch.ok || fragileSearch.normalizedUrl !== "https://hh.ru/search/vacancy?text=C%2B%2B&area=1&unknown=a&unknown=b") {
  throw new Error("fragile search normalization failed");
}

const spoofedHost = normalizeHhSearchUrl("https://hh.ru.evil.test/search/vacancy?text=qa");
const spoofedUserInfo = normalizeHhSearchUrl("https://evil.test@hh.ru/search/vacancy?text=qa");
const vacancyAsSearch = normalizeHhSearchUrl("https://hh.ru/vacancy/130871893?text=qa");
if (spoofedHost.ok || !spoofedHost.diagnostics.includes("not_hh_host") || spoofedUserInfo.ok || !spoofedUserInfo.diagnostics.includes("url_userinfo_not_allowed") || vacancyAsSearch.ok) {
  throw new Error("unsafe search URL rejection failed");
}

const page = buildHhPaginationUrl(search.normalizedUrl, 3);
if (!page.ok || !page.normalizedPageUrl?.includes("page=2")) {
  throw new Error("visible page to hh page param conversion failed");
}

const paged = buildHhPaginationUrl("/search/vacancy?area=1&page=0&professional_role=156&professional_role=10&utm_medium=x", 4);
if (!paged.ok || !paged.normalizedPageUrl?.includes("page=3") || paged.normalizedPageUrl.includes("page=0") || paged.normalizedPageUrl.includes("utm_medium") || !paged.normalizedPageUrl.includes("professional_role=156") || !paged.normalizedPageUrl.includes("professional_role=10")) {
  throw new Error("fragile pagination preservation failed");
}

const batch = buildHhSourceBatch({
  sourceBatchId: "source_batch_smoke",
  createdAt: "2026-06-05T00:00:00.000Z",
  drafts: [
    { rawUrl: "https://hh.ru/search/vacancy?text=qa&area=1" },
    { rawUrl: "https://hh.ru/search/vacancy?text=qa&area=1&UTM_Source=tracking" },
    { rawUrl: "https://hh.ru/search/vacancy?area=1&text=qa" },
    { rawUrl: "https://hh.ru/vacancy/130871893?from=ignored" },
    { rawUrl: "https://example.com/nope" },
  ],
});

const validSources = batch.sourceBatch.sources.filter((source) => source.validationState === "valid");
const invalidSources = batch.sourceBatch.sources.filter((source) => source.validationState === "invalid");
const duplicateSources = batch.sourceBatch.sources.filter((source) => source.validationState === "duplicate");
if (validSources.length !== 3 || duplicateSources.length !== 1 || invalidSources.length !== 1) {
  throw new Error("source batch validation states failed");
}

const classified = classifyHhUrl("https://kazan.hh.ru/vacancy/42?x=y");
if (classified.kind !== "hh_vacancy_url" || classified.normalizedUrl !== "https://hh.ru/vacancy/42") {
  throw new Error("classifyHhUrl failed for third-level hh vacancy");
}

console.log(JSON.stringify({
  hhUrlSourceNormalization: "passed",
  vacancyCanonicalUrl: vacancy.canonicalUrl,
  searchNormalizedUrl: search.normalizedUrl,
  visiblePageNumber: page.visiblePageNumber,
  pageParam: page.pageParam,
  fragileSearchNormalizedUrl: fragileSearch.normalizedUrl,
  fragilePageUrl: paged.normalizedPageUrl,
  sourceCount: batch.sourceBatch.sources.length,
  duplicateSourceCount: duplicateSources.length,
  invalidSourceCount: invalidSources.length,
}, null, 2));
