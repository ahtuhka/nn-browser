import type { HhExecuteResponseFlowCommand } from "../../contracts/hhCommands";
import type { HhResponseFlowExecutionAuthorization } from "../../contracts/HhCommandPayload";
import type { HhDiagnosticCode } from "../../contracts/HhDiagnosticCode";
import { HH_COMMAND_IDS } from "../../contracts/hhCommandIds";
import { HH_CURRENT_DOM_SIGNATURES as S } from "../../dom-signatures/hhCurrentDomSignatures";
import type { HhResponseFlowObservation, HhResponseFlowOutcome } from "../../response/HhResponseFlowObservation";
import { readHhResponseMatrix } from "../response/readHhResponseMatrix";
import { fillHhCoverLetter, type HhCoverLetterFillObservation } from "../response-fill/fillHhCoverLetter";
import { applyHhResumeSelection, type HhResumeSelectionObservation } from "../response-fill/applyHhResumeSelection";
import { waitFor } from "../response-fill/responseFillDom";
import { readHhNativeTest, type HhNativeTestObservation } from "../response-fill/readHhNativeTest";
import { normalizeHhText } from "../live-dom/hhDomText";
import { HH_ROOT_URL } from "../../contracts/hhUrl";
import { resolveHhResponseSubmitTarget } from "./submitHhResponseAttempt";

const IMMEDIATE_SEND_FOLLOWUP_SURFACE_WAIT_MS = 10000;
const AFTER_WARNING_RESPONSE_SURFACE_WAIT_MS = 20000;
const FOLLOWUP_ATTACHMENT_ATTEMPTS = 2;

export async function executeHhResponseFlow(
  document: Document,
  command: HhExecuteResponseFlowCommand,
  startedAt = new Date().toISOString(),
): Promise<HhResponseFlowObservation> {
  const evidenceRefs = [`response_flow:${command.operationId}`, `vacancy:${command.vacancyId}`];
  if (!validExecutionAuthorization(command.authorization, command, startedAt)) {
    return observation(command, "local_error_before_submit", "submit_authorization_missing_or_invalid", "not_observed", false, false, "not_attempted", ["submit_authorization_missing_or_invalid"], evidenceRefs);
  }
  evidenceRefs.push(`authorization:${command.authorization.authorizationId}`, `response_gate:${command.authorization.responseGateRecordId}`);
  const letter = command.finalCoverLetterText.trim();
  if (!letter) return observation(command, "local_error_before_submit", "empty_cover_letter", "not_observed", false, false, "not_attempted", ["cover_letter_verification_failed"], evidenceRefs);

  let matrix = readHhResponseMatrix(document, { vacancyId: command.vacancyId, observedAt: startedAt });
  let openedFromVacancyPage = false;
  if (matrix.observation.phase === "unknown") {
    const opened = await clickVacancyResponseLink(document, command.vacancyId);
    if (opened) {
      openedFromVacancyPage = true;
      evidenceRefs.push("response_path:clicked_from_vacancy_page");
      matrix = await waitForResponseSurface(document, command.vacancyId, startedAt, (phase) => phase !== "unknown" || postClickBareConfirmationPresent(document, command.vacancyId)) ?? matrix;
    }
  }

  if (matrix.observation.phase === "standard_relocation_warning") {
    if (command.confirmRelocationWarning === false || !clickFirst(document, S.response.relocationConfirm)) {
      return observation(command, "manual_response", "relocation_warning_confirm_missing", matrix.observation.phase, false, false, "not_attempted", ["unknown_response_surface"], evidenceRefs);
    }
    evidenceRefs.push("relocation_warning:confirmed");
    matrix = await waitForResponseSurface(
      document,
      command.vacancyId,
      startedAt,
      (phase) => phase !== "standard_relocation_warning" && phase !== "unknown",
      AFTER_WARNING_RESPONSE_SURFACE_WAIT_MS,
    ) ?? readHhResponseMatrix(document, { vacancyId: command.vacancyId, observedAt: new Date().toISOString() });
  }

  if (matrix.observation.phase === "direct_submit_confirmation" && openedFromVacancyPage) {
    return attachFollowupAfterImmediateSend(document, command, matrix, evidenceRefs, startedAt);
  }
  if (matrix.observation.phase === "direct_submit_confirmation") {
    if (isCurrentResponseAttemptNavigation(command) || followupLetterAttachedTextPresent(document)) {
      evidenceRefs.push("response_path:response_url_navigation_already_mutated");
      return attachFollowupAfterImmediateSend(document, command, matrix, evidenceRefs, startedAt);
    }
    return observation(command, "already_applied", "already_applied_preclick", matrix.observation.phase, false, false, "not_attempted", ["already_applied_before_nn_click"], [...evidenceRefs, ...matrix.observation.evidenceRefs]);
  }
  if (matrix.observation.phase === "no_usable_resume" || matrix.observation.phase === "zero_resume_wizard") {
    return observation(command, "impossible_to_send", "no_suitable_resume", matrix.observation.phase, false, false, "not_attempted", ["unknown_response_surface"], [...evidenceRefs, ...matrix.observation.evidenceRefs]);
  }
  if (matrix.observation.nativeTestPresent) {
    const nativeTest = readHhNativeTest(document, command.vacancyId);
    if (!nativeTestGateVerified(nativeTest, command)) {
      return observation(command, "manual_response", "native_test_discovered_after_authorization", matrix.observation.phase, false, false, "not_attempted", nativeTest.diagnostics, [...evidenceRefs, ...matrix.observation.evidenceRefs, ...nativeTest.evidenceRefs], undefined, undefined, undefined, nativeTest);
    }
  }
  if (matrix.observation.phase === "post_submit_followup_letter") {
    return attachFollowupLetter(document, command, matrix, evidenceRefs, startedAt);
  }
  if (openedFromVacancyPage && postClickBareConfirmationPresent(document, command.vacancyId)) {
    return attachFollowupAfterImmediateSend(document, command, matrix, evidenceRefs, startedAt);
  }
  if (!matrix.capabilities.preSubmitForm) {
    return observation(command, "local_error_before_submit", "response_surface_unknown", matrix.observation.phase, false, false, "not_attempted", ["unknown_response_surface"], [...evidenceRefs, ...matrix.observation.evidenceRefs]);
  }
  if (matrix.observation.resumeSelectorOpen && !command.selectedResumeId) {
    return observation(command, "manual_response", "resume_choice_needed", matrix.observation.phase, false, false, "not_attempted", ["resume_mismatch"], [...evidenceRefs, ...matrix.observation.evidenceRefs]);
  }
  const resumeSelection = command.selectedResumeId && matrix.observation.resumeSelectorOpen
    ? await applyHhResumeSelection(document, {
      commandId: HH_COMMAND_IDS.applyResumeSelection,
      operationId: `${command.operationId}_select_resume`,
      sessionId: command.sessionId,
      correlationId: command.correlationId,
      vacancyId: command.vacancyId,
      canonicalUrl: command.canonicalUrl,
      responseAttemptId: command.responseAttemptId,
      virtualMutationPlanId: `response_flow_${command.operationId}`,
      responseFormSnapshotId: matrix.observation.responseFormSnapshotRef ?? `response_form_${command.vacancyId}`,
      intendedResumeId: command.selectedResumeId,
      selectedResumeId: command.selectedResumeId,
      allowedResumeIds: [command.selectedResumeId],
      selectionBasis: "intended",
    })
    : undefined;
  if (resumeSelection) {
    evidenceRefs.push(...resumeSelection.evidenceRefs);
    if (resumeSelection.status !== "verified" || !resumeSelection.exactSelectionVerified) {
      return observation(command, "manual_response", "resume_selection_not_verified", matrix.observation.phase, false, false, "not_attempted", resumeSelection.diagnostics, [...evidenceRefs, ...matrix.observation.evidenceRefs], undefined, undefined, resumeSelection);
    }
    matrix = readHhResponseMatrix(document, { vacancyId: command.vacancyId, observedAt: new Date().toISOString() });
  }

  const fill = await fillHhCoverLetter(document, {
    commandId: HH_COMMAND_IDS.fillOrAttachCoverLetter,
    operationId: `${command.operationId}_fill_letter`,
    sessionId: command.sessionId,
    correlationId: command.correlationId,
    vacancyId: command.vacancyId,
    canonicalUrl: command.canonicalUrl,
    responseAttemptId: command.responseAttemptId,
    virtualMutationPlanId: `response_flow_${command.operationId}`,
    responseFormSnapshotId: matrix.observation.responseFormSnapshotRef ?? `response_form_${command.vacancyId}`,
    generatedFinalLetterId: `final_letter_${command.sessionId}_${command.vacancyId}`,
    finalCoverLetterText: command.finalCoverLetterText,
  });
  evidenceRefs.push(...fill.evidenceRefs);
  if (fill.status !== "verified" || !fill.exactMatch) {
    return observation(command, "manual_response", "letter_insertion_not_verified", matrix.observation.phase, false, false, "not_attempted", fill.diagnostics, [...evidenceRefs, ...matrix.observation.evidenceRefs], undefined, fill, resumeSelection);
  }

  matrix = readHhResponseMatrix(document, { vacancyId: command.vacancyId, observedAt: new Date().toISOString() });
  const submit = resolveHhResponseSubmitTarget(document, command.vacancyId, matrix.observation.responseFormSnapshotRef);
  if (!submit) {
    return observation(command, "manual_response", "submit_control_not_scoped", matrix.observation.phase, true, false, "not_attempted", ["submit_target_unrecognized_or_disabled"], [...evidenceRefs, ...matrix.observation.evidenceRefs], undefined, fill, resumeSelection);
  }

  const clickedAt = new Date().toISOString();
  try {
    submit.click();
  } catch {
    return observation(command, "local_error_before_submit", "submit_click_failed_before_mutation", matrix.observation.phase, true, false, "failed_before_click", ["submit_click_failed_before_mutation"], [...evidenceRefs, ...matrix.observation.evidenceRefs], clickedAt, fill, resumeSelection);
  }

  const outcome = await currentPostSubmitOutcome(document, command, evidenceRefs, clickedAt, fill, resumeSelection);
  if (outcome) return outcome;
  return observation(command, "ambiguous_after_click", "submit_click_dispatched_pending_independent_recheck", matrix.observation.phase, true, false, "acknowledged", ["submit_evidence_missing"], [...evidenceRefs, ...matrix.observation.evidenceRefs], clickedAt, fill, resumeSelection);
}

function validExecutionAuthorization(
  authorization: HhResponseFlowExecutionAuthorization | undefined,
  command: HhExecuteResponseFlowCommand,
  startedAt: string,
): authorization is HhResponseFlowExecutionAuthorization {
  return Boolean(
    authorization
    && authorization.authority === "capital_runtime"
    && authorization.decision === "allow"
    && authorization.sessionId === command.sessionId
    && authorization.vacancyId === command.vacancyId
    && authorization.canonicalUrl === command.canonicalUrl
    && authorization.responseUrl === command.responseUrl
    && authorization.capabilityFlag === "cap.response_submit.enabled"
    && authorization.reasonCodes.length === 0
    && Number.isFinite(Date.parse(authorization.issuedAt))
    && Date.parse(authorization.issuedAt) <= Date.parse(startedAt),
  );
}

async function attachFollowupAfterImmediateSend(
  document: Document,
  command: HhExecuteResponseFlowCommand,
  matrix: ReturnType<typeof readHhResponseMatrix>,
  evidenceRefs: string[],
  startedAt: string,
): Promise<HhResponseFlowObservation> {
  evidenceRefs.push("response_path:immediate_send_detected");
  if (followupLetterAttachedTextPresent(document)) {
    return observation(command, "sent_confirmed", "submitted_with_followup_letter", matrix.observation.phase, false, true, "acknowledged", [], [...evidenceRefs, ...matrix.observation.evidenceRefs, "followup_letter:attached"], startedAt);
  }
  if (coverLetterTextPresent(document, command.finalCoverLetterText)) {
    return observation(command, "sent_confirmed", "submitted_with_visible_cover_letter", matrix.observation.phase, true, false, "acknowledged", [], [...evidenceRefs, ...matrix.observation.evidenceRefs, "cover_letter:exact_text_present"], startedAt);
  }
  const followup = matrix.observation.phase === "post_submit_followup_letter"
    ? matrix
    : await waitForFollowupSurface(document, command.vacancyId, startedAt);
  if (followup?.observation.phase === "post_submit_followup_letter") {
    return attachFollowupLetter(document, command, followup, evidenceRefs, startedAt);
  }
  const current = readHhResponseMatrix(document, { vacancyId: command.vacancyId, observedAt: new Date().toISOString() });
  if (coverLetterTextPresent(document, command.finalCoverLetterText)) {
    return observation(command, "sent_confirmed", "submitted_with_visible_cover_letter", current.observation.phase, true, false, "acknowledged", [], [...evidenceRefs, ...current.observation.evidenceRefs, "cover_letter:exact_text_present"], startedAt);
  }
  return observation(
    command,
    "sent_confirmed_without_letter",
    "followup_letter_surface_missing_after_immediate_send",
    current.observation.phase,
    false,
    false,
    "acknowledged",
    ["submit_evidence_missing"],
    [...evidenceRefs, ...current.observation.evidenceRefs, "response_path:immediate_send_confirmed"],
    startedAt,
  );
}

async function attachFollowupLetter(
  document: Document,
  command: HhExecuteResponseFlowCommand,
  matrix: ReturnType<typeof readHhResponseMatrix>,
  evidenceRefs: string[],
  startedAt: string,
  resumeSelectionObservation?: HhResumeSelectionObservation,
): Promise<HhResponseFlowObservation> {
  let current = matrix;
  let lastDiagnostics: HhDiagnosticCode[] = ["submit_evidence_missing"];
  let lastReason = "followup_letter_confirmation_not_detected";

  for (let attempt = 1; attempt <= FOLLOWUP_ATTACHMENT_ATTEMPTS; attempt += 1) {
    evidenceRefs.push(`followup_letter_attempt:${attempt}`);
    const fill = await fillHhCoverLetter(document, {
      commandId: HH_COMMAND_IDS.fillOrAttachCoverLetter,
      operationId: `${command.operationId}_followup_letter_${attempt}`,
      sessionId: command.sessionId,
      correlationId: command.correlationId,
      vacancyId: command.vacancyId,
      canonicalUrl: command.canonicalUrl,
      responseAttemptId: command.responseAttemptId,
      virtualMutationPlanId: `response_flow_${command.operationId}`,
      responseFormSnapshotId: current.observation.responseFormSnapshotRef ?? `followup_form_${command.vacancyId}`,
      generatedFinalLetterId: `final_letter_${command.sessionId}_${command.vacancyId}`,
      finalCoverLetterText: command.finalCoverLetterText,
    });
    evidenceRefs.push(...fill.evidenceRefs);
    if (fill.status !== "verified" || !fill.exactMatch) {
      return observation(command, "sent_confirmed_without_letter", "followup_letter_attachment_failed", current.observation.phase, false, false, "acknowledged", fill.diagnostics, [...evidenceRefs, ...current.observation.evidenceRefs], startedAt, fill, resumeSelectionObservation);
    }

    const submit = (document.querySelector(S.response.followupForm)?.querySelector(S.response.followupSubmit) ?? document.querySelector(S.response.followupSubmit)) as HTMLElement | null;
    if (!submit || disabled(submit)) {
      return observation(command, "sent_confirmed_without_letter", "followup_submit_missing_or_disabled", current.observation.phase, false, false, "acknowledged", ["submit_target_unrecognized_or_disabled"], [...evidenceRefs, ...current.observation.evidenceRefs], startedAt, fill, resumeSelectionObservation);
    }

    submit.click();
    const settled = await waitForFollowupLetterResult(document, command.vacancyId);
    current = settled?.matrix ?? readHhResponseMatrix(document, { vacancyId: command.vacancyId, observedAt: new Date().toISOString() });
    if (settled?.kind === "attached") {
      return observation(command, "sent_confirmed", "submitted_with_followup_letter", current.observation.phase, false, true, "acknowledged", [], [...evidenceRefs, ...current.observation.evidenceRefs, "followup_letter:attached"], startedAt, fill, resumeSelectionObservation);
    }

    lastReason = settled?.kind === "error" ? "followup_letter_attachment_error" : current.observation.phase === "post_submit_followup_letter" ? "followup_letter_confirmation_not_detected" : "followup_letter_attachment_unverified";
    lastDiagnostics = settled?.kind === "error" ? ["submit_evidence_missing", "cover_letter_verification_failed"] : ["submit_evidence_missing"];
    if (current.observation.phase !== "post_submit_followup_letter" && settled?.kind !== "error") break;
  }

  return observation(command, "sent_confirmed_without_letter", lastReason, current.observation.phase, false, false, "acknowledged", lastDiagnostics, [...evidenceRefs, ...current.observation.evidenceRefs], startedAt, undefined, resumeSelectionObservation);
}

async function waitForFollowupLetterResult(
  document: Document,
  vacancyId: string,
): Promise<{ kind: "attached" | "error" | "unverified"; matrix: ReturnType<typeof readHhResponseMatrix> } | null> {
  const deadline = Date.now() + 10000;
  let lastMatrix: ReturnType<typeof readHhResponseMatrix> | null = null;
  let lastFollowupError: ReturnType<typeof readHhResponseMatrix> | null = null;
  while (Date.now() < deadline) {
    const matrix = readHhResponseMatrix(document, { vacancyId, observedAt: new Date().toISOString() });
    lastMatrix = matrix;
    if (followupLetterAttachedTextPresent(document)) return { kind: "attached", matrix };
    if (matrix.observation.phase === "explicit_submit_error") return { kind: "error", matrix };
    if (matrix.observation.phase !== "post_submit_followup_letter") return { kind: "unverified", matrix };
    if (matrix.observation.explicitErrorPresent) lastFollowupError = matrix;
    await sleep(250);
  }
  if (lastFollowupError) return { kind: "error", matrix: lastFollowupError };
  return lastMatrix ? { kind: "unverified", matrix: lastMatrix } : null;
}

async function waitForFollowupSurface(document: Document, vacancyId: string, observedAt: string) {
  return waitForResponseSurface(document, vacancyId, observedAt, (phase) => phase === "post_submit_followup_letter", IMMEDIATE_SEND_FOLLOWUP_SURFACE_WAIT_MS);
}

async function currentPostSubmitOutcome(
  document: Document,
  command: HhExecuteResponseFlowCommand,
  evidenceRefs: string[],
  clickedAt: string,
  coverLetterFillObservation: HhCoverLetterFillObservation,
  resumeSelectionObservation?: HhResumeSelectionObservation,
): Promise<HhResponseFlowObservation | null> {
  const matrix = readHhResponseMatrix(document, { vacancyId: command.vacancyId, observedAt: new Date().toISOString() });
  if (matrix.observation.phase === "post_submit_followup_letter") return attachFollowupLetter(document, command, matrix, evidenceRefs, clickedAt, resumeSelectionObservation);
  if (matrix.observation.phase === "direct_submit_confirmation") {
    return observation(command, "sent_confirmed", "sent_clean", matrix.observation.phase, true, false, "acknowledged", [], [...evidenceRefs, ...matrix.observation.evidenceRefs], clickedAt, coverLetterFillObservation, resumeSelectionObservation);
  }
  if (matrix.observation.phase === "explicit_submit_error") {
    return observation(command, "local_error_after_submit", "submit_error", matrix.observation.phase, true, false, "acknowledged", ["submit_evidence_missing"], [...evidenceRefs, ...matrix.observation.evidenceRefs], clickedAt, coverLetterFillObservation, resumeSelectionObservation);
  }
  return null;
}

async function clickVacancyResponseLink(document: Document, vacancyId: string): Promise<boolean> {
  const link = [...document.querySelectorAll(S.vacancy.ordinaryResponseTop)]
    .find((candidate) => isResponseLinkForVacancy(candidate, vacancyId)) as HTMLElement | undefined;
  if (!link || disabled(link)) return false;
  link.click();
  await sleep(1600);
  return true;
}

function isResponseLinkForVacancy(node: Element, vacancyId: string): boolean {
  const href = node.getAttribute("href") || ("href" in node ? String(node.href) : "");
  if (!href.includes(S.response.responseLinkPath)) return false;
  try {
    return new URL(href, HH_ROOT_URL).searchParams.get("vacancyId") === vacancyId;
  } catch {
    return false;
  }
}

async function waitForResponseSurface(
  document: Document,
  vacancyId: string,
  observedAt: string,
  accept: (phase: string) => boolean = (phase) => phase !== "unknown",
  timeoutMs = 8000,
) {
  return waitFor(() => {
    const next = readHhResponseMatrix(document, { vacancyId, observedAt: new Date().toISOString() });
    return accept(next.observation.phase) ? next : null;
  }, timeoutMs) ?? readHhResponseMatrix(document, { vacancyId, observedAt });
}

function clickFirst(document: Document, selector: string): boolean {
  const node = document.querySelector(selector) as HTMLElement | null;
  if (!node || disabled(node)) return false;
  node.click();
  return true;
}

function postClickBareConfirmationPresent(document: Document, vacancyId: string): boolean {
  const matrix = readHhResponseMatrix(document, { vacancyId, observedAt: new Date().toISOString() });
  return matrix.observation.phase === "direct_submit_confirmation";
}

function followupLetterAttachedTextPresent(document: Document): boolean {
  const text = normalizeHhText(document.body?.textContent).toLowerCase();
  return S.response.followupAttachedTextPattern.test(text);
}

function coverLetterTextPresent(document: Document, finalCoverLetterText: string): boolean {
  const expected = normalizeHhText(finalCoverLetterText);
  if (!expected) return false;
  return normalizeHhText(document.body?.textContent).includes(expected);
}

function isCurrentResponseAttemptNavigation(command: HhExecuteResponseFlowCommand): boolean {
  try {
    const responseUrl = new URL(command.responseUrl || command.canonicalUrl, HH_ROOT_URL);
    return responseUrl.pathname === S.response.responseLinkPath && responseUrl.searchParams.get("vacancyId") === command.vacancyId;
  } catch {
    return false;
  }
}

function disabled(node: Element): boolean {
  return (node as HTMLButtonElement).disabled === true || node.hasAttribute("disabled") || node.getAttribute("aria-disabled") === "true";
}

function nativeTestGateVerified(test: HhNativeTestObservation, command: HhExecuteResponseFlowCommand): boolean {
  if (command.nativeTestGatePassed !== true) return false;
  if (test.support !== "supported") return false;
  return Boolean(command.nativeTestResponseFormSnapshotId && test.responseFormSnapshotId === command.nativeTestResponseFormSnapshotId);
}

function observation(
  command: HhExecuteResponseFlowCommand,
  flowOutcome: HhResponseFlowOutcome,
  reasonCode: string,
  phase: HhResponseFlowObservation["responseSurfacePhase"],
  letterInserted: boolean,
  followupLetterAttached: boolean,
  clickStatus: HhResponseFlowObservation["clickStatus"],
  diagnostics: HhDiagnosticCode[],
  evidenceRefs: string[],
  clickTimestamp?: string,
  coverLetterFillObservation?: HhCoverLetterFillObservation,
  resumeSelectionObservation?: HhResumeSelectionObservation,
  nativeTestObservation?: HhNativeTestObservation,
): HhResponseFlowObservation {
  return {
    attemptId: command.responseAttemptId ?? command.operationId,
    vacancyId: command.vacancyId,
    canonicalUrl: command.canonicalUrl,
    responseUrl: command.responseUrl,
    attemptNumber: command.attemptNumber,
    flowOutcome,
    reasonCode,
    responseSurfacePhase: phase,
    letterInserted,
    followupLetterAttached,
    resumeSelectionObservation,
    coverLetterFillObservation,
    nativeTestObservation,
    clickStatus,
    clickTimestamp,
    diagnostics,
    evidenceRefs: [...new Set(evidenceRefs)],
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
