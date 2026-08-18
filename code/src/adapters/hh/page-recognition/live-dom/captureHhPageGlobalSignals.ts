import { HH_CURRENT_DOM_SIGNATURES as S } from "../../dom-signatures/hhCurrentDomSignatures";
import type { HhPageGlobalSignals } from "./HhPageSurfaceSnapshot";
import { normalizeHhText } from "./hhDomText";

type HhGlobalVarsCarrier = Window & { globalVars?: { pageName?: unknown; luxPageName?: unknown } };

export function captureHhPageGlobalSignals(document: Document): HhPageGlobalSignals {
  const globalVars = (document.defaultView as HhGlobalVarsCarrier | null)?.globalVars;
  return {
    pageName: typeof globalVars?.pageName === "string" ? globalVars.pageName : null,
    luxPageName: typeof globalVars?.luxPageName === "string" ? globalVars.luxPageName : null,
    documentTitle: normalizeHhText(document.title) || null,
    canonicalUrl: document.querySelector(S.pageSignals.canonicalLink)?.getAttribute("href") ?? null,
    ogUrl: document.querySelector(S.pageSignals.socialUrlMeta)?.getAttribute("content") ?? null,
  };
}
