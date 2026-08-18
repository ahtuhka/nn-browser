import { HH_CURRENT_DOM_SIGNATURES as S } from "../../dom-signatures/hhCurrentDomSignatures";
import { extractHhVacancyId, normalizeHhText } from "../live-dom/hhDomText";
import type { HhDiagnosticCode } from "../../contracts/HhDiagnosticCode";
import { buildHhResponseMatrix, type HhResponseMatrix } from "../../contracts/HhResponseMatrix";
import type { HhResponseControlObservation, HhResponseResumeOptionObservation, HhResponseSurfaceObservation } from "../../contracts/HhResponseSurfaceObservation";
import type { HhResponseSurfacePhase } from "../../contracts/HhResponseSurfacePhase";
import { responseSnapshotId } from "../response-fill/responseFillDom";

export type HhResponseReadOptions = { vacancyId?: string; observedAt?: string };

export function readHhResponseMatrix(document: Document, options: HhResponseReadOptions = {}): HhResponseMatrix {
  const vacancyId = options.vacancyId ?? extractHhVacancyId(document.location?.href);
  const preSubmitForm = document.querySelector(S.response.form) as HTMLFormElement | null;
  const modal = preSubmitForm?.closest(S.response.modalOverlayClosest) ?? document.querySelector(S.response.modal);
  const preSubmitScope = modal ?? preSubmitForm;
  const followupForm = document.querySelector(S.response.followupForm);
  const warning = document.querySelector(S.response.relocationTitle)?.closest(S.response.dialogOrFormClosest) ?? null;
  const vacancyScope = document.querySelector(S.vacancy.title)?.closest(S.vacancy.pageRoot) ?? null;
  const resumeScope = preSubmitScope ?? document.querySelector(S.resume.card)?.closest("main") ?? null;
  const requiredLetter = control(preSubmitScope, S.response.requiredLetterTextarea);
  const addLetter = control(preSubmitScope, S.response.addCoverLetter);
  const finalSubmit = control(preSubmitScope, S.response.finalSubmit, { isFinalSubmitTarget: true });
  const followupLetter = control(followupForm, S.response.followupLetterTextarea);
  const followupSubmit = control(followupForm, S.response.followupSubmit);
  const resumeOptionNodes = preSubmitForm ? [...document.querySelectorAll(S.response.resumeSelectorOption)] : [];
  const resumeOptions = resumeOptionNodes.map(readResumeOption);
  const usableResumeOptionCount = resumeOptions.filter((option) => !option.disabled).length;
  const signals = {
    warning: Boolean(warning?.querySelector(S.response.relocationConfirm)),
    explicitError: Boolean(preSubmitScope?.querySelector(S.response.explicitError) || followupForm?.querySelector(S.response.explicitError)),
    followup: followupLetter.present && followupSubmit.present,
    required: requiredLetter.present && isRequiredLetter(preSubmitScope),
    optionalCollapsed: addLetter.present && !requiredLetter.present,
    selector: resumeOptions.length > 0,
    noUsableResume: Boolean(resumeScope?.querySelector(S.response.noUsableResume)) && usableResumeOptionCount === 0,
    zeroResume: Boolean(document.querySelector(S.response.zeroResumeWizard)) && !document.querySelector(S.resume.card),
    confirmation: hasCurrentVacancyConfirmation(document, vacancyScope, vacancyId),
    preSubmit: Boolean(preSubmitForm && finalSubmit.present),
  };
  const phase = classify(signals);
  const scopeKind = phase === "post_submit_followup_letter" ? "followup_form" : phase === "standard_relocation_warning" ? "warning" : phase === "direct_submit_confirmation" ? "current_vacancy" : phase === "zero_resume_wizard" ? "resume_inventory" : preSubmitForm ? "pre_submit_form" : "none";
  const diagnostics: HhDiagnosticCode[] = scopeKind === "none" ? ["response_surface_unscoped", "unknown_response_surface"] : phase === "unknown" ? ["unknown_response_surface"] : [];
  const observation: HhResponseSurfaceObservation = {
    phase, vacancyId, observedAt: options.observedAt ?? new Date().toISOString(), scopeKind,
    responseFormSnapshotRef: responseFormSnapshotRef((phase === "post_submit_followup_letter" ? followupForm : preSubmitForm) as HTMLFormElement | null, vacancyId),
    coverLetterField: phase === "post_submit_followup_letter" ? followupLetter : requiredLetter,
    addCoverLetterControl: addLetter, finalSubmitControl: finalSubmit, followupSubmitControl: followupSubmit,
    resumeSelectorOpen: signals.selector, usableResumeOptionCount, resumeOptions,
    nativeTestPresent: hasNativeTestFields(preSubmitForm),
    directConfirmationPresent: signals.confirmation, explicitErrorPresent: signals.explicitError,
    standardWarningPresent: signals.warning, readOnly: true, diagnostics,
    evidenceRefs: [`vacancy:${vacancyId ?? "unresolved"}`, ...Object.entries(signals).filter(([, present]) => present).map(([name]) => `response:${name}`)],
  };
  return buildHhResponseMatrix(observation);
}

export function responseFormSnapshotRef(form: HTMLFormElement | null, vacancyId: string | null): string | null {
  if (!form || !vacancyId) return null;
  const fields = [...form.querySelectorAll(S.response.formSnapshotControls)].map((node) => {
    const control = node as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | HTMLButtonElement;
    return [node.tagName, node.getAttribute("name"), node.getAttribute("data-qa"), node.getAttribute("type"), "value" in control ? control.value : "", "checked" in control && control.checked ? "checked" : "", control.disabled ? "disabled" : "enabled"].join(":");
  });
  return responseSnapshotId(vacancyId, fields);
}

function readResumeOption(node: Element): HhResponseResumeOptionObservation {
  const input = node.querySelector(S.response.resumeRadio) as HTMLInputElement | null;
  const title = normalizeHhText(node.querySelector(S.response.resumeTitle)?.textContent);
  const detail = normalizeHhText(node.querySelector(S.response.resumeDetail)?.textContent);
  return {
    adapterId: node.getAttribute("data-magritte-select-option") ?? input?.value ?? null,
    visibleTitle: title || null,
    visibleDetail: detail || null,
    selected: node.getAttribute("aria-selected") === "true" || Boolean(input?.checked),
    disabled: node.getAttribute("aria-disabled") === "true" || Boolean(input?.disabled),
    sourceSelector: S.response.resumeSelectorOption,
  };
}

function control(scope: ParentNode | null, selector: string, options: { isFinalSubmitTarget?: boolean } = {}): HhResponseControlObservation {
  const node = scope?.querySelector(selector) as HTMLButtonElement | HTMLInputElement | HTMLTextAreaElement | null;
  return { present: Boolean(node), selector: node ? selector : null, enabled: Boolean(node && !node.disabled && node.getAttribute("aria-disabled") !== "true"), scoped: Boolean(scope && node), isFinalSubmitTarget: Boolean(options.isFinalSubmitTarget && scope && node) };
}

function isRequiredLetter(scope: ParentNode | null): boolean {
  const node = scope?.querySelector(S.response.requiredLetterTextarea);
  return Boolean(node && (node.hasAttribute("required") || node.getAttribute("aria-required") === "true" || S.response.requiredCoverLetterTextPattern.test(normalizeHhText(scope?.textContent))));
}

function hasNativeTestFields(form: HTMLFormElement | null): boolean {
  if (!form) return false;
  return [...form.querySelectorAll(S.response.nativeTestTask)]
    .filter((task) => !task.closest(S.response.optionalEmployerQuestion))
    .some((task) => task.querySelector(S.response.nativeTestControls));
}

function hasCurrentVacancyConfirmation(document: Document, scope: ParentNode | null, vacancyId: string | null): boolean {
  if (confirmationInScope(scope, vacancyId)) return true;
  const urlVacancyId = extractHhVacancyId(document.location?.href);
  if (vacancyId && urlVacancyId && urlVacancyId !== vacancyId) return false;
  return confirmationInScope(document.querySelector("main") ?? document.body, vacancyId);
}

function confirmationInScope(scope: ParentNode | null, vacancyId: string | null): boolean {
  if (!scope) return false;
  const topic = firstCurrentVacancySignal(scope, S.vacancy.viewTopic) as HTMLAnchorElement | null;
  const hrefId = topic ? extractHhVacancyId(topic.getAttribute("href")) : null;
  return Boolean(topic && (!vacancyId || !hrefId || hrefId === vacancyId));
}

function firstCurrentVacancySignal(scope: ParentNode, selector: string): Element | null {
  return [...scope.querySelectorAll(selector)]
    .find((node) => !node.closest(S.vacancy.excludedResponseAncestors)) ?? null;
}

function classify(s: Record<string, boolean>): HhResponseSurfacePhase {
  if (s.warning) return "standard_relocation_warning";
  if (s.followup) return "post_submit_followup_letter";
  if (s.explicitError) return "explicit_submit_error";
  if (s.required) return "required_letter_pre_submit";
  if (s.optionalCollapsed) return "optional_collapsed_letter";
  if (s.selector) return "resume_selector_open";
  if (s.noUsableResume) return "no_usable_resume";
  if (s.zeroResume) return "zero_resume_wizard";
  if (s.confirmation) return "direct_submit_confirmation";
  if (s.preSubmit) return "pre_submit_modal";
  return "unknown";
}
