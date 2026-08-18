import { HH_CURRENT_DOM_SIGNATURES as S } from "../../dom-signatures/hhCurrentDomSignatures";

export function hhSearchHydrationMutationAttributeFilter(): string[] {
  return [...S.searchHydration.mutationAttributeFilter];
}

export function countHhSearchHydrationLinks(documentRef: Document): number {
  return documentRef.querySelectorAll(S.searchHydration.link).length;
}

export function readHhSearchHydrationSignature(documentRef: Document): string {
  const ids = [...documentRef.querySelectorAll(S.searchHydration.link)]
    .map((node) => node.getAttribute("href") ?? "")
    .filter(Boolean)
    .join("|");
  const responses = documentRef.querySelectorAll(S.searchHydration.response).length;
  return `${ids}::responses:${responses}`;
}

export function isHhReliableEmptyOrBlockedSearch(documentRef: Document): boolean {
  const text = normalizeHhHydrationText(documentRef.body?.textContent ?? "");
  return Boolean(documentRef.querySelector(S.searchHydration.reliableEmptyBlock))
    || S.searchHydration.reliableEmptyFallbackTextPattern.test(text)
    || Boolean(documentRef.querySelector(S.searchHydration.blockedPage));
}

function normalizeHhHydrationText(value: string): string {
  return value.replace(/\s+/g, " ").toLowerCase();
}
