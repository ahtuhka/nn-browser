import type { HhSubmitResponseAttemptCommand } from "../../contracts/hhCommands";
import type { HhSubmitExecutionAuthorization } from "../../contracts/HhCommandPayload";
import type { HhDiagnosticCode } from "../../contracts/HhDiagnosticCode";
import { HH_COMMAND_IDS } from "../../contracts/hhCommandIds";
import { captureHhPageGlobalSignals } from "../live-dom/captureHhPageGlobalSignals";
import { canonicalHhVacancyUrl, extractHhVacancyId } from "../live-dom/hhDomText";
import { HH_CURRENT_DOM_SIGNATURES as S } from "../../dom-signatures/hhCurrentDomSignatures";
import { responseFormSnapshotRef } from "../response/readHhResponseMatrix";
import type { HhSubmitAttemptObservation } from "../../submit/HhSubmitAttemptObservation";

export function submitHhResponseAttempt(document: Document, command: HhSubmitResponseAttemptCommand, clickedAt = new Date().toISOString()): HhSubmitAttemptObservation {
  const base = {
    attemptId: command.responseAttemptId ?? command.operationId,
    vacancyId: command.vacancyId,
    canonicalUrl: command.canonicalUrl,
    attemptNumber: command.attemptNumber,
    responseGateRecordId: command.responseGateRecordId,
    beforeSubmitSnapshotRef: command.beforeSubmitSnapshotRef,
  };
  const denied = (diagnostic: HhDiagnosticCode, evidenceRefs: string[] = []): HhSubmitAttemptObservation => ({
    ...base, responseSafetyAllowed: false, clickStatus: "not_attempted", clickConfidence: "none", diagnostics: [diagnostic], evidenceRefs,
  });
  const authorization = command.authorization as HhSubmitExecutionAuthorization | undefined;
  if (!validAuthorization(authorization)) return denied("submit_authorization_missing_or_invalid");
  const currentId = currentVacancyId(document);
  const redGatesAuthorized = authorization.requiredRedGateIds.length > 0
    && authorization.requiredRedGateIds.every((redGateId) => authorization.passedRedGateIds.includes(redGateId));
  const authorized = command.commandId === HH_COMMAND_IDS.submitResponseAttempt &&
    authorization.authority === "capital_runtime" && authorization.decision === "allow" &&
    authorization.sessionId === command.sessionId && authorization.vacancyId === command.vacancyId &&
    authorization.canonicalUrl === command.canonicalUrl && authorization.responseGateRecordId === command.responseGateRecordId &&
    authorization.responseFormSnapshotRef === command.responseFormSnapshotRef &&
    authorization.capabilityFlag === "cap.response_submit.enabled" && command.canonicalUrl === canonicalHhVacancyUrl(command.vacancyId) &&
    redGatesAuthorized &&
    authorization.reasonCodes.length === 0 && Number.isInteger(command.attemptNumber) && command.attemptNumber >= 1 && command.attemptNumber <= 3 &&
    Number.isFinite(Date.parse(authorization.issuedAt)) && Date.parse(authorization.issuedAt) <= Date.parse(clickedAt) &&
    currentId === command.vacancyId;
  if (!authorized) return denied("submit_authorization_missing_or_invalid", [`authorization:${authorization.authorizationId}`, `current_vacancy:${currentId ?? "unresolved"}`]);
  const form = uniqueResponseForm(document);
  const target = currentId && command.beforeSubmitSnapshotRef === command.responseFormSnapshotRef
    ? resolveHhResponseSubmitTarget(document, currentId, command.responseFormSnapshotRef)
    : null;
  const targetReady = Boolean(target);
  if (!targetReady) return denied("submit_target_unrecognized_or_disabled", [`authorization:${authorization.authorizationId}`, `response_form:${Boolean(form)}`, `final_submit:${Boolean(target)}`]);
  try {
    target!.click();
    return {
      ...base, responseSafetyAllowed: true, clickStatus: "acknowledged", clickConfidence: "known", clickTimestamp: clickedAt, diagnostics: [],
      evidenceRefs: [`authorization:${authorization.authorizationId}`, `response_gate:${command.responseGateRecordId}`, `current_vacancy:${command.vacancyId}`, S.response.form, S.response.finalSubmit],
    };
  } catch {
    return {
      ...base, responseSafetyAllowed: true, clickStatus: "failed_before_click", clickConfidence: "none", diagnostics: ["submit_click_failed_before_mutation"],
      evidenceRefs: [`authorization:${authorization.authorizationId}`, `response_gate:${command.responseGateRecordId}`, S.response.finalSubmit],
    };
  }
}

export function resolveHhResponseSubmitTarget(document: Document, vacancyId: string, expectedSnapshotRef: string | null): HTMLButtonElement | HTMLInputElement | null {
  const form = uniqueResponseForm(document);
  if (!form || !expectedSnapshotRef || responseFormSnapshotRef(form, vacancyId) !== expectedSnapshotRef) return null;
  const targets = [...document.querySelectorAll(S.response.finalSubmit)].filter((node) => submitBelongsToForm(node, form));
  if (targets.length !== 1) return null;
  const target = targets[0] as HTMLButtonElement | HTMLInputElement;
  return target.matches(S.response.finalSubmit) && submitType(target) && visible(target) && !target.disabled && target.getAttribute("aria-disabled") !== "true" ? target : null;
}

function uniqueResponseForm(document: Document): HTMLFormElement | null {
  const forms = [...document.querySelectorAll(S.response.form)];
  return forms.length === 1 ? forms[0] as HTMLFormElement : null;
}

function validAuthorization(value: HhSubmitExecutionAuthorization | undefined): value is HhSubmitExecutionAuthorization {
  return Boolean(value && Array.isArray(value.requiredRedGateIds) && Array.isArray(value.passedRedGateIds) && Array.isArray(value.browserEvidenceRefs) && Array.isArray(value.liveSmokeEvidenceRefs) && Array.isArray(value.manualAccountEvidenceRefs) && Array.isArray(value.reasonCodes));
}

function currentVacancyId(document: Document): string | null {
  const globals = captureHhPageGlobalSignals(document);
  return extractHhVacancyId(globals.canonicalUrl) ?? extractHhVacancyId(globals.ogUrl) ?? extractHhVacancyId(document.location?.href);
}

function visible(node: Element): boolean {
  for (let current: Element | null = node; current; current = current.parentElement) {
    if (current.hasAttribute("hidden") || current.getAttribute("aria-hidden") === "true" || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(current.getAttribute("style") ?? "")) return false;
  }
  return true;
}

function submitType(node: HTMLButtonElement | HTMLInputElement): boolean {
  return (node.getAttribute("type") ?? (node.tagName === "BUTTON" ? "submit" : "")).toLowerCase() === "submit";
}

function submitBelongsToForm(node: Element, form: Element): boolean {
  if (form.contains(node)) return true;
  const formId = form.getAttribute("id");
  return Boolean(formId && node.getAttribute("form") === formId);
}
