import { HH_CURRENT_DOM_SIGNATURES, HH_SELECTOR_INTENTS } from "../../src/adapters/hh/dom-signatures/hhCurrentDomSignatures";
import type { HhPageSurfaceSnapshot } from "../../src/adapters/hh/page-recognition/live-dom/HhPageSurfaceSnapshot";

const requiredSearchSelectors = [
  HH_CURRENT_DOM_SIGNATURES.search.realCardRoot,
  HH_CURRENT_DOM_SIGNATURES.search.titleLink,
  HH_CURRENT_DOM_SIGNATURES.search.ordinaryResponse,
  HH_CURRENT_DOM_SIGNATURES.search.pagerNext,
  HH_CURRENT_DOM_SIGNATURES.search.pagerPage,
];
const requiredVacancySelectors = [
  HH_CURRENT_DOM_SIGNATURES.vacancy.title,
  HH_CURRENT_DOM_SIGNATURES.vacancy.description,
  HH_CURRENT_DOM_SIGNATURES.vacancy.ordinaryResponseTop,
];
const requiredResponseSelectors = [
  HH_CURRENT_DOM_SIGNATURES.response.form,
  HH_CURRENT_DOM_SIGNATURES.response.requiredLetterTextarea,
  HH_CURRENT_DOM_SIGNATURES.response.finalSubmit,
  HH_CURRENT_DOM_SIGNATURES.response.followupSubmit,
];
const requiredResumeSelectors = [
  HH_CURRENT_DOM_SIGNATURES.resume.card,
  HH_CURRENT_DOM_SIGNATURES.resume.title,
  HH_CURRENT_DOM_SIGNATURES.resume.updateButton,
];
const requiredBlockerSelectors = [
  HH_CURRENT_DOM_SIGNATURES.blocker.captchaPicture,
  HH_CURRENT_DOM_SIGNATURES.blocker.loginForm,
];

const allRequired = [
  ...requiredSearchSelectors,
  ...requiredVacancySelectors,
  ...requiredResponseSelectors,
  ...requiredResumeSelectors,
  ...requiredBlockerSelectors,
];
if (allRequired.some((selector) => !selector || selector.length < 3)) {
  throw new Error("expected HH live DOM signatures to be concrete current-site selectors");
}
if (!HH_SELECTOR_INTENTS.some((intent) => intent.selectorKey === "search.real_card_root" && intent.negativeContexts.includes("related_vacancy"))) {
  throw new Error("expected intent-based selector registry for scoped search cards");
}
if (!HH_SELECTOR_INTENTS.every((intent) => intent.patchability === "current_hh_dom_signature")) {
  throw new Error("expected current HH DOM signatures to remain patchable");
}

const surfaceSnapshotShape: HhPageSurfaceSnapshot = {
  provider: "hh",
  pageKind: "search",
  riskState: "ordinary_readable",
  observedUrl: "https://hh.ru/search/vacancy?text=typescript",
  title: "search",
  signals: {
    dataQa: ["vacancy-serp__vacancy", "pager-next"],
    forms: [],
    buttons: ["Откликнуться"],
    vacancyIds: ["123"],
    responseMarkers: ["vacancy-serp__vacancy_response"],
    resumeMarkers: [],
    captchaOrLoginMarkers: [],
    modalMarkers: [],
  },
  pageGlobals: { pageName: null, luxPageName: null, documentTitle: "search", canonicalUrl: null, ogUrl: null },
};

console.log(JSON.stringify({
  hhLiveDomSignatures: "passed",
  selectorCount: allRequired.length,
  intentCount: HH_SELECTOR_INTENTS.length,
  surfaceSnapshotPageKind: surfaceSnapshotShape.pageKind,
  patchability: "current_hh_dom_signature",
}, null, 2));
