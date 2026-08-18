import { captureHhPageGlobalSignals } from "../live-dom/captureHhPageGlobalSignals";
import { extractHhVacancyId, normalizeHhText } from "../live-dom/hhDomText";
import { HH_CURRENT_DOM_SIGNATURES as S } from "../../dom-signatures/hhCurrentDomSignatures";
import type { HhPostClickEvidenceObservation } from "../../submit/HhPostClickEvidenceObservation";
import type { HhSubmitAttemptObservation } from "../../submit/HhSubmitAttemptObservation";

export function confirmHhPostClickEvidence(document: Document, attempt: HhSubmitAttemptObservation, observedAt = new Date().toISOString()): HhPostClickEvidenceObservation {
  const globals = captureHhPageGlobalSignals(document);
  const observedId = extractHhVacancyId(globals.canonicalUrl) ?? extractHhVacancyId(globals.ogUrl) ?? extractHhVacancyId(document.location?.href);
  const title = document.querySelector(S.vacancy.title);
  const topicNode = document.querySelector(S.vacancy.viewTopic);
  const vacancyRoot = title?.closest(S.vacancy.pageRoot) ?? commonAncestor(title, topicNode);
  const topic = vacancyRoot ? firstCurrentVacancySignal(vacancyRoot, S.vacancy.viewTopic) as HTMLAnchorElement | null : null;
  const informer = vacancyRoot ? firstCurrentVacancySignal(vacancyRoot, S.response.successInformer) : null;
  const topicHrefId = topic ? extractHhVacancyId(topic.getAttribute("href")) : null;
  const topicText = normalizeHhText(topic?.textContent);
  const informerText = normalizeHhText(informer?.textContent);
  const confirmationText = S.response.confirmationTextPattern.test(topicText) ? topicText : topic && S.response.confirmationTextPattern.test(informerText) ? informerText : "";
  const form = document.querySelector(S.response.form);
  const error = form?.querySelector(S.response.explicitError) ?? form?.closest(S.response.modal)?.querySelector(S.response.explicitError);
  const bound = observedId === attempt.vacancyId && extractHhVacancyId(attempt.canonicalUrl) === attempt.vacancyId;
  const confirmation = Boolean(bound && vacancyRoot && topic && (!topicHrefId || topicHrefId === attempt.vacancyId));
  const clicked = attempt.clickConfidence !== "none" && (attempt.clickStatus === "issued" || attempt.clickStatus === "acknowledged");
  const observationKind = error && clicked ? "explicit_submit_error_candidate"
    : confirmation && !clicked ? "already_applied_before_click"
    : confirmation && attempt.clickStatus === "acknowledged" ? "direct_confirmation_candidate"
    : confirmation && clicked ? "post_click_applied_state_candidate"
    : "unresolved";
  return {
    attemptId: attempt.attemptId, vacancyId: attempt.vacancyId, canonicalUrl: attempt.canonicalUrl, observedAt, observationKind,
    currentVacancyBinding: bound,
    selectorEvidenceRefs: [topic ? S.vacancy.viewTopic : null, informer ? S.response.successInformer : null, error ? S.response.explicitError : null].flatMap((ref) => ref ? [ref] : []),
    textEvidenceRefs: confirmationText ? [`hh_text:${confirmationText.match(S.response.confirmationTextPattern)?.[0]}`] : error ? [`hh_text:${normalizeHhText(error.textContent)}`] : [],
    scopedExcludedControlDiagnostics: [...document.querySelectorAll(S.search.realCardRoot)].map((_, index) => `excluded_search_card:${index + 1}`),
    afterSubmitOrRecheckSnapshotRef: `hh_post_click:${attempt.attemptId}:${Date.parse(observedAt) || 0}`,
    diagnostics: observationKind === "already_applied_before_click" ? ["already_applied_before_nn_click"] : observationKind === "unresolved" ? ["submit_evidence_missing"] : [],
  };
}

function commonAncestor(first: Element | null, second: Element | null): Element | null {
  for (let node = first?.parentElement; node; node = node.parentElement) if (second && node.contains(second) && !node.matches(S.search.realCardRoot)) return node;
  return null;
}

function firstCurrentVacancySignal(scope: ParentNode, selector: string): Element | null {
  return [...scope.querySelectorAll(selector)]
    .find((node) => !node.closest(`${S.search.realCardRoot}, ${S.vacancy.excludedResponseAncestors}`)) ?? null;
}
