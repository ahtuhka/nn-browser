import { HH_CURRENT_DOM_SIGNATURES as S } from "../../dom-signatures/hhCurrentDomSignatures";
import type { HhDomSignalSnapshot } from "./HhPageSurfaceSnapshot";
import { collectUniqueHhValues, extractHhVacancyId, normalizeHhText } from "./hhDomText";

export function captureHhDomSignalSnapshot(document: Document): HhDomSignalSnapshot {
  const dataQa = collectUniqueHhValues([...document.querySelectorAll(S.pageSignals.allDataQa)].map((node) => node.getAttribute("data-qa")));
  const forms = collectUniqueHhValues([...document.querySelectorAll(S.pageSignals.form)].map((form) => form.id || form.getAttribute("name") || form.getAttribute("action")));
  const buttons = collectUniqueHhValues([...document.querySelectorAll(S.pageSignals.buttonLike)]
    .map((node) => normalizeHhText(node.textContent) || node.getAttribute("value") || node.getAttribute("data-qa")));
  const vacancyIds = collectUniqueHhValues([...document.querySelectorAll(S.pageSignals.vacancyLink)]
    .map((node) => extractHhVacancyId(node.getAttribute("href"))));
  const markerPatterns = S.pageSignals.markerPatterns;
  return {
    dataQa,
    forms,
    buttons,
    vacancyIds,
    responseMarkers: dataQa.filter((value) => markerPatterns.response.test(value)),
    resumeMarkers: dataQa.filter((value) => markerPatterns.resume.test(value)),
    captchaOrLoginMarkers: dataQa.filter((value) => markerPatterns.captchaOrLogin.test(value)),
    modalMarkers: dataQa.filter((value) => markerPatterns.modal.test(value)),
  };
}
