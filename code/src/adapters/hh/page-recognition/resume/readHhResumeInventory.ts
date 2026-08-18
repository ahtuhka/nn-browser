import { HH_CURRENT_DOM_SIGNATURES } from "../../dom-signatures/hhCurrentDomSignatures";
import { classifyHhPageSurface } from "../live-dom/classifyHhPageSurface";
import type { HhResumeInventoryObservation } from "../../resume/HhResumeInventoryObservation";
import type { HhResumeOption, HhResumeUpkeepState } from "../../resume/HhResumeOption";
import type { HhResumeUsabilityState } from "../../resume/HhResumeUsabilityState";

export function readHhResumeInventory(document: Document): HhResumeInventoryObservation {
  const surface = classifyHhPageSurface(document);
  if (surface.pageKind === "captcha" || surface.pageKind === "global_login") return blocked(surface.pageKind);
  const s = HH_CURRENT_DOM_SIGNATURES.resume;
  const cards = Array.from(document.querySelectorAll<HTMLElement>(s.card));
  const zero = cards.length === 0 && document.querySelector(HH_CURRENT_DOM_SIGNATURES.response.zeroResumeWizard) !== null;
  const seen = new Set<string>();
  const resumeOptions = cards.flatMap((card, index) => {
    const option = resumeOption(card, index);
    const key = option.resumeId ?? option.url ?? option.title;
    if (!key || !option.title || seen.has(key)) return [];
    seen.add(key);
    return [option];
  });
  const usableForResponseCount = resumeOptions.filter((option) => option.usabilityState === "usable_for_response").length;
  return {
    observationName: zero ? "zero_resume_wizard" : usableForResponseCount ? "resume_inventory_observed" : "resume_inventory_unusable",
    pageKind: zero ? "zero_resume_wizard" : "resume_inventory",
    resumeOptions,
    totalCount: resumeOptions.length,
    usableForResponseCount,
    diagnostics: resumeOptions.flatMap((option) => option.diagnostics),
    evidenceRefs: resumeOptions.flatMap((option) => option.evidenceRefs),
  };
}

function blocked(pageKind: "captcha" | "global_login"): HhResumeInventoryObservation {
  return { observationName: "resume_inventory_auth_or_captcha_observed", pageKind: "auth_or_captcha", resumeOptions: [], totalCount: 0, usableForResponseCount: 0, diagnostics: [`resume_inventory_${pageKind}`], evidenceRefs: [pageKind] };
}

function resumeOption(card: HTMLElement, index: number): HhResumeOption {
  const s = HH_CURRENT_DOM_SIGNATURES.resume;
  const link = card.querySelector<HTMLAnchorElement>(s.cardLink);
  const title = text(card.querySelector(s.title)) ?? text(link);
  const url = link?.href ?? null;
  const resumeId = idFromDataQa(link?.getAttribute("data-qa") ?? null) ?? idFromUrl(url) ?? card.getAttribute(s.dataResumeIdAttribute) ?? null;
  const body = text(card) ?? "";
  const unusable = Boolean(card.querySelector(s.blocked))
    || card.getAttribute(s.ariaDisabledAttribute) === "true"
    || link?.getAttribute(s.ariaDisabledAttribute) === "true"
    || card.classList.contains(s.disabledCardClass)
    || s.unusableTextPattern.test(body);
  const upkeepState = upkeep(card, body);
  const usabilityState: HhResumeUsabilityState = unusable ? (s.incompleteTextPattern.test(body) ? "incomplete" : s.blockedByModeratorTextPattern.test(body) ? "blocked_by_moderator" : "unusable") : "usable_for_response";
  return { resumeId, title, url, usabilityState, upkeepState, diagnostics: unusable ? [`resume_${usabilityState}`] : [], evidenceRefs: [`resume_option:${resumeId ?? index}`] };
}

function upkeep(card: HTMLElement, body: string): HhResumeUpkeepState {
  const s = HH_CURRENT_DOM_SIGNATURES.resume;
  if (card.querySelector(s.updateButton) && s.raiseAvailableTextPattern.test(body)) return "raise_available";
  if (s.cooldownAnyTextPattern.test(body)) return "cooldown";
  return body ? "not_available" : "unknown";
}

function idFromUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const hash = parsed.searchParams.get(HH_CURRENT_DOM_SIGNATURES.resume.resumeHashQueryParam);
    if (hash) return hash;
  } catch {
    // Fall through to path matching for relative or malformed hrefs captured from fixtures.
  }
  return url.match(HH_CURRENT_DOM_SIGNATURES.resume.resumePathIdPattern)?.[1] ?? null;
}

function idFromDataQa(dataQa: string | null): string | null {
  return dataQa?.match(HH_CURRENT_DOM_SIGNATURES.resume.cardLinkDataQaIdPattern)?.[1] ?? null;
}

function text(node: Element | null): string | null {
  return node?.textContent?.trim() || null;
}
