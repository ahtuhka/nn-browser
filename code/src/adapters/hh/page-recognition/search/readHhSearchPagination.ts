import { HH_CURRENT_DOM_SIGNATURES } from "../../selectors/hhCurrentDomSignatures";
import { normalizeHhText } from "../live-dom/hhDomText";
import { normalizeHhSearchUrl } from "../../url/normalizeHhSearchUrl";

export type HhSearchPaginationObservation = {
  currentVisiblePageNumber: number | null;
  currentPageParam: number | null;
  nextPageUrl: string | null;
  paginationPathMode: "pager_next" | "pager_page" | "final_page";
};

export function readHhSearchPagination(document: Document): HhSearchPaginationObservation {
  const currentUrl = new URL(document.location?.href ?? HH_CURRENT_DOM_SIGNATURES.surface.defaultSearchUrl);
  const rawPage = currentUrl.searchParams.get("page");
  const currentPageParam = rawPage !== null && Number.isFinite(Number(rawPage)) ? Number(rawPage) : null;
  const selected = document.querySelector(HH_CURRENT_DOM_SIGNATURES.search.pagerSelectedPage);
  const currentVisiblePageNumber = numericText(selected) ?? (currentPageParam === null ? 1 : currentPageParam + 1);
  const directNext = document.querySelector(HH_CURRENT_DOM_SIGNATURES.search.pagerNext);
  const directNextHref = directNext?.getAttribute("href");
  if (directNextHref) return { currentVisiblePageNumber, currentPageParam, nextPageUrl: normalizedPageUrl(directNextHref, currentUrl), paginationPathMode: "pager_next" };
  const pages = [...document.querySelectorAll(HH_CURRENT_DOM_SIGNATURES.search.pagerPage)]
    .map((node) => ({ href: node.getAttribute("href"), page: Number(normalizeHhText(node.textContent)) }))
    .filter((item) => item.href && Number.isFinite(item.page));
  const nextByNumber = pages.filter((item) => currentVisiblePageNumber === null || item.page > currentVisiblePageNumber).sort((a, b) => a.page - b.page)[0];
  return nextByNumber?.href
    ? { currentVisiblePageNumber, currentPageParam, nextPageUrl: normalizedPageUrl(nextByNumber.href, currentUrl), paginationPathMode: "pager_page" }
    : { currentVisiblePageNumber, currentPageParam, nextPageUrl: null, paginationPathMode: "final_page" };
}

function numericText(node: Element | null): number | null {
  const value = Number(normalizeHhText(node?.textContent));
  return Number.isFinite(value) && value > 0 ? value : null;
}

function normalizedPageUrl(href: string, currentUrl: URL): string {
  const absolute = new URL(href, currentUrl.href).href;
  return normalizeHhSearchUrl(absolute).normalizedUrl ?? absolute;
}
