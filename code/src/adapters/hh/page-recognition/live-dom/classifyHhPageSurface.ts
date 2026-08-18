import { HH_CURRENT_DOM_SIGNATURES } from "../../dom-signatures/hhCurrentDomSignatures";
import type { HhPageRiskState, HhPageSurfaceKind, HhPageSurfaceSnapshot } from "./HhPageSurfaceSnapshot";
import { hasHhNode, normalizeHhText } from "./hhDomText";

export function classifyHhPageSurface(document: Document): Pick<HhPageSurfaceSnapshot, "provider" | "pageKind" | "riskState"> {
  const href = document.location?.href ?? document.querySelector(HH_CURRENT_DOM_SIGNATURES.pageSignals.canonicalLink)?.getAttribute("href") ?? document.querySelector(HH_CURRENT_DOM_SIGNATURES.pageSignals.socialUrlMeta)?.getAttribute("content") ?? "";
  const text = normalizeHhText(document.body?.textContent);
  const globals = `${document.title} ${(document.defaultView as Window & { globalVars?: { pageName?: string; luxPageName?: string } })?.globalVars?.pageName ?? ""} ${(document.defaultView as Window & { globalVars?: { pageName?: string; luxPageName?: string } })?.globalVars?.luxPageName ?? ""}`;
  const pageKind = detectHhPageSurfaceKind(document, href, text, globals);
  return { provider: href.includes(HH_CURRENT_DOM_SIGNATURES.surface.hhHostNeedle) ? "hh" : "unknown", pageKind, riskState: riskFor(pageKind) };
}

function detectHhPageSurfaceKind(document: Document, href: string, text: string, globals: string): HhPageSurfaceKind {
  if (hasHhNode(document, [HH_CURRENT_DOM_SIGNATURES.blocker.captchaPicture, HH_CURRENT_DOM_SIGNATURES.blocker.captchaInput, HH_CURRENT_DOM_SIGNATURES.blocker.captchaSubmit]) || HH_CURRENT_DOM_SIGNATURES.surface.captchaGlobalPattern.test(globals)) return "captcha";
  if (HH_CURRENT_DOM_SIGNATURES.surface.vacancyPathPattern.test(href) && isVacancySpecificAccess(text)) return "vacancy_specific_permission_or_login";
  if (hasHhNode(document, [HH_CURRENT_DOM_SIGNATURES.blocker.loginForm]) || HH_CURRENT_DOM_SIGNATURES.surface.accountLoginPattern.test(href + globals)) return "global_login";
  if (hasHhNode(document, [
    HH_CURRENT_DOM_SIGNATURES.response.form,
    HH_CURRENT_DOM_SIGNATURES.response.modal,
  ]) || hasHhNode(document, [
    HH_CURRENT_DOM_SIGNATURES.response.relocationTitle,
    HH_CURRENT_DOM_SIGNATURES.response.relocationConfirm,
  ])) return "response_form";
  if (HH_CURRENT_DOM_SIGNATURES.surface.resumeInventoryPaths.some((path) => href.includes(path)) || hasHhNode(document, [HH_CURRENT_DOM_SIGNATURES.resume.card])) return "resume_inventory";
  if (HH_CURRENT_DOM_SIGNATURES.surface.vacancyPathPattern.test(href) || hasHhNode(document, [HH_CURRENT_DOM_SIGNATURES.vacancy.title, HH_CURRENT_DOM_SIGNATURES.vacancy.description])) {
    if (hasHhNode(document, [HH_CURRENT_DOM_SIGNATURES.vacancy.viewTopic, HH_CURRENT_DOM_SIGNATURES.vacancy.respondAgain])) return "already_applied_or_chat";
    if (hasHhNode(document, [HH_CURRENT_DOM_SIGNATURES.vacancy.ordinaryResponseTop])) return "vacancy";
    if (HH_CURRENT_DOM_SIGNATURES.vacancy.statusTextPatterns.archivedDeletedUnavailable.test(text)) return "archived_deleted_unavailable";
    return "vacancy";
  }
  if (href.includes(HH_CURRENT_DOM_SIGNATURES.surface.searchPath) || hasHhNode(document, [HH_CURRENT_DOM_SIGNATURES.search.realCardRoot, HH_CURRENT_DOM_SIGNATURES.search.compoundCardRoot])) return "search";
  return "unknown";
}

function isVacancySpecificAccess(text: string): boolean {
  const normalized = text.toLowerCase();
  return HH_CURRENT_DOM_SIGNATURES.vacancy.statusTextPatterns.vacancySpecificAccess.some((pattern) => pattern.test(normalized));
}

function riskFor(pageKind: HhPageSurfaceKind): HhPageRiskState {
  if (pageKind === "captcha" || pageKind === "global_login") return "global_blocker_candidate";
  if (pageKind === "archived_deleted_unavailable" || pageKind === "vacancy_specific_permission_or_login") return "local_unavailable";
  if (pageKind === "unknown") return "unknown";
  return "ordinary_readable";
}
