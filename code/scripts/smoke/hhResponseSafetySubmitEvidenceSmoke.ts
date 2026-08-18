import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseHTML } from "linkedom";
import { resolveSavedFixtureRoot } from "../workspaceRoot";
import { captureHhPageGlobalSignals } from "../../src/adapters/hh/page-recognition/live-dom/captureHhPageGlobalSignals";
import { extractHhVacancyId } from "../../src/adapters/hh/page-recognition/live-dom/hhDomText";
import { applyHhResumeSelection } from "../../src/adapters/hh/page-recognition/response-fill/applyHhResumeSelection";
import { fillHhCoverLetter } from "../../src/adapters/hh/page-recognition/response-fill/fillHhCoverLetter";
import { readHhNativeTest } from "../../src/adapters/hh/page-recognition/response-fill/readHhNativeTest";
import { readHhResponseMatrix } from "../../src/adapters/hh/page-recognition/response/readHhResponseMatrix";
import { confirmHhPostClickEvidence } from "../../src/adapters/hh/page-recognition/submit/confirmHhPostClickEvidence";
import { readHhVacancyPage } from "../../src/adapters/hh/page-recognition/vacancy/readHhVacancyPage";
import { classifyHhSubmitEvidence } from "../../src/adapters/hh/submit/classifyHhSubmitEvidence";
import type { HhSubmitAttemptObservation } from "../../src/adapters/hh/submit/HhSubmitAttemptObservation";
import {
  buildHhCoverLetterEvidence,
  buildHhNativeTestEvidence,
  buildHhResponsePreflightEvidence,
  buildHhResponseSurfaceGateEvidence,
  buildHhResumeSelectionEvidence,
  buildHhSubmitControlEvidence,
} from "../../src/runtime/hh-response-safety";
import { buildHhPacingEvidence } from "../../src/runtime/hh-response-pacing";
import { setCapabilityFlag } from "../../src/runtime/capability/capabilityFlags";
import { createInitialRuntimeState } from "../../src/runtime/state/RuntimeState";
import { buildResponseSafetyEvidenceChain } from "../../src/runtime/response-safety/responseSafetyEvidenceChain";
import { decideSubmitEvidencePolicy } from "../../src/runtime/response-safety/SubmitEvidencePolicy";
import type { VirtualMutationPlan } from "../../src/runtime/response-safety/VirtualMutationPlan";

const at = "2026-01-01T00:00:00.000Z";
const vacancyId = "42";
const canonicalUrl = `https://hh.ru/vacancy/${vacancyId}`;
const letterText = "Exact accepted final cover letter.";
const { document } = parseHTML(`<link rel="canonical" href="${canonicalUrl}"><div data-qa="modal-overlay"><form id="RESPONSE_MODAL_FORM_ID" name="vacancy_response"><label role="option" data-magritte-select-option="resume-a" aria-selected="true"><input type="radio" value="resume-a" checked><span data-qa="resume-title">A</span></label><label role="option" data-magritte-select-option="resume-b" aria-selected="false"><input type="radio" value="resume-b"><span data-qa="resume-title">B</span></label><textarea required data-qa="vacancy-response-popup-form-letter-input"></textarea><button type="submit" data-qa="vacancy-response-submit-popup">Submit</button></form></div>`);
let submitClicks = 0;
document.querySelector('[data-qa="vacancy-response-submit-popup"]')?.addEventListener("click", (event) => { submitClicks += 1; event.preventDefault(); });
const commandBase = { sessionId: "layer25_26", correlationId: "layer25_26:42", vacancyId, canonicalUrl, responseAttemptId: "attempt_42" };
const resume = await applyHhResumeSelection(document, {
  ...commandBase, commandId: "hh.apply_resume_selection", operationId: "select_42", virtualMutationPlanId: "vmp_42", responseFormSnapshotId: "form_42",
  intendedResumeId: "resume-b", selectedResumeId: "resume-b", allowedResumeIds: ["resume-b"], selectionBasis: "intended",
});
const letter = await fillHhCoverLetter(document, {
  ...commandBase, commandId: "hh.fill_or_attach_cover_letter", operationId: "letter_42", virtualMutationPlanId: "vmp_42", responseFormSnapshotId: "form_42",
  generatedFinalLetterId: "accepted_stage3_letter_42", finalCoverLetterText: letterText,
});
const matrix = readHhResponseMatrix(document, { vacancyId, observedAt: at });
const nativeTest = readHhNativeTest(document, vacancyId);
const vacancyObservation = readHhVacancyPage(parseHTML(`<link rel="canonical" href="${canonicalUrl}"><main><h1 data-qa="vacancy-title">Role</h1><div data-qa="vacancy-description">Description</div><a data-qa="vacancy-response-link-top" href="/applicant/vacancy_response?vacancyId=42">\u041e\u0442\u043a\u043b\u0438\u043a\u043d\u0443\u0442\u044c\u0441\u044f</a></main>`).document, { sourceId: "source_42", observedAt: at });
const baseState = {
  ...createInitialRuntimeState("layer25_26", at),
  mode: "collect_plus_process_plus_respond" as const,
  sessionState: "processing" as const,
  externalAiConsentAccepted: true,
  routeResponsePolicy: "respond_good_only" as const,
  stage1: { route: "ROUTE_GOOD" as const },
  coverLetterText: letterText,
  currentVacancy: vacancyObservation.vacancy,
  sessionSnapshot: {
    sessionSnapshotId: "snapshot_42", sessionId: "layer25_26", mode: "collect_plus_process_plus_respond" as const,
    sessionPlan: { planId: "plan_42", name: "Layer 25-26", createdAt: at, updatedAt: at, launchKind: "planned_sources" as const, sources: [], validationSummary: {}, sourceStats: {} },
    routeResponsePolicy: "respond_good_only" as const,
    nativeTestAutomationPolicy: { nativeTestAutomationPolicyId: "native_policy_42", mode: "disabled" as const },
    resumePolicySnapshot: { resumePolicySnapshotId: "resume_policy_42", resumeUsageMode: "single_selected_resume" as const, selectedResumeIds: ["resume-b"], ignoredResumeIds: [], semanticDefaultResumeId: null, semanticFallbackPolicy: "allow_semantic_substitution" as const, instructionForSemanticResumeChoice: "", capturedAt: at },
    createdAt: at, sourceOfTruthEventSeq: 1, aiDataTransferConsentAccepted: true, finalSelectedSettingsPreviewAccepted: true,
  },
};
const state = { ...baseState, capabilityFlags: setCapabilityFlag(baseState.capabilityFlags, "cap.response_submit.enabled", true, "ready_for_full_response", at, ["test_only:conditional_gate"]) };
const plan: VirtualMutationPlan = { virtualMutationPlanId: "vmp_42", sessionId: state.sessionId, vacancyId, intendedMutation: "hh.submit_response_attempt", supportingEvidenceRefs: ["fresh_vacancy", "accepted_letter"], requiredCapabilities: ["cap.response_submit.enabled"], postClickEvidenceExpectations: ["direct_confirmation", "post_click_applied_state"], createdAt: at };
const pacingEvidence = buildHhPacingEvidence({ history: { source: "response_ledger", records: [] }, sessionId: state.sessionId, checkedAt: at, randomUnit: 0 });
const evidence = {
  responsePreflightGateRecord: buildHhResponsePreflightEvidence({ state, checkedAt: at, plan, pacingEvidence, vacancyObservation }),
  responseSurfaceGateRecord: buildHhResponseSurfaceGateEvidence({ sessionId: state.sessionId, vacancyId, checkedAt: at, matrix }),
  resumeResolutionGateRecord: buildHhResumeSelectionEvidence({ sessionId: state.sessionId, vacancyId, checkedAt: at, observation: resume, substitutionAllowed: false }),
  coverLetterGateRecord: buildHhCoverLetterEvidence({ sessionId: state.sessionId, vacancyId, checkedAt: at, expectedFinalLetter: letterText, observation: letter }),
  nativeTestGateRecord: buildHhNativeTestEvidence({ sessionId: state.sessionId, vacancyId, checkedAt: at, policyMode: "disabled", observation: nativeTest }),
  submitControlGateRecord: buildHhSubmitControlEvidence({ sessionId: state.sessionId, vacancyId, checkedAt: at, matrix }),
};
const ready = buildResponseSafetyEvidenceChain({ state, checkedAt: at, plan, pacingEvidence, evidence });
const missingControl = buildResponseSafetyEvidenceChain({ state, checkedAt: at, plan, pacingEvidence, evidence: { ...evidence, submitControlGateRecord: undefined } });
const disabledPreflight = buildHhResponsePreflightEvidence({ state: baseState, checkedAt: at, plan, pacingEvidence, vacancyObservation });

const corpusRoot = resolveSavedFixtureRoot();
const responseFolders = readdirSync(corpusRoot).filter((name) => name.startsWith("hh_response_"));
const corpus = responseFolders.flatMap((folder) => {
  const dir = join(corpusRoot, folder);
  const file = readdirSync(dir).find((name) => name.endsWith(".html"));
  if (!file) return [];
  const fixtureDocument = parseHTML(readFileSync(join(dir, file), "utf8")).document;
  const globals = captureHhPageGlobalSignals(fixtureDocument);
  const id = extractHhVacancyId(globals.canonicalUrl) ?? extractHhVacancyId(globals.ogUrl);
  if (!id) return [{ folder, kind: "unresolved_identity" }];
  const attempt: HhSubmitAttemptObservation = {
    attemptId: `attempt_${id}`, vacancyId: id, canonicalUrl: `https://hh.ru/vacancy/${id}`, attemptNumber: 1, responseGateRecordId: "gate_fixture",
    responseSafetyAllowed: true, clickStatus: "acknowledged", clickConfidence: "known", beforeSubmitSnapshotRef: `before:${id}`, clickTimestamp: at, diagnostics: [], evidenceRefs: ["fixture_context"],
  };
  return [{ folder, kind: confirmHhPostClickEvidence(fixtureDocument, attempt, "2026-01-01T00:00:10.000Z").observationKind }];
});
const successFolder = corpus.find((row) => row.folder === "hh_response_submit_confirmation_success");
const successDocument = fixtureDocument(corpusRoot, "hh_response_submit_confirmation_success");
const successId = fixtureVacancyId(successDocument);
const clickedAttempt = attempt(successId, "acknowledged", "known");
const acceptedRecord = classifyHhSubmitEvidence(clickedAttempt, confirmHhPostClickEvidence(successDocument, clickedAttempt, "2026-01-01T00:00:10.000Z"));
const preClickAttempt = attempt(successId, "not_attempted", "none");
const preClickRecord = classifyHhSubmitEvidence(preClickAttempt, confirmHhPostClickEvidence(successDocument, preClickAttempt, "2026-01-01T00:00:10.000Z"));
const staleRecord = classifyHhSubmitEvidence(clickedAttempt, confirmHhPostClickEvidence(successDocument, clickedAttempt, "2026-01-01T00:01:01.000Z"));
const savedSurfacePhases = {
  required: savedResponsePhase(corpusRoot, "hh_response_form_required_cover_letter_one_resume_test_absent"),
  optionalCollapsed: savedResponsePhase(corpusRoot, "hh_response_form_optional_cover_letter_multiple_resumes_test_absent"),
  followupAfterImmediateSend: savedResponsePhase(corpusRoot, "hh_response_followup_cover_letter_surface_after_immediate_send"),
  immediateSendBeforeCoverLetterSurface: savedResponsePhase(corpusRoot, "hh_response_immediate_send_before_cover_letter_surface"),
  relocationWarning: savedResponsePhase(corpusRoot, "hh_response_standard_country_or_location_warning"),
};
const relocationWarningDocument = fixtureDocument(corpusRoot, "hh_response_standard_country_or_location_warning");
const relocationWarningNativeTest = readHhNativeTest(relocationWarningDocument, fixtureVacancyId(relocationWarningDocument));
const attachedSuccessDocument = fixtureDocument(corpusRoot, "hh_response_followup_cover_letter_attached_success");
const attachedSuccessId = fixtureVacancyId(attachedSuccessDocument);
const attachedSuccessAttempt = attempt(attachedSuccessId, "acknowledged", "known");
const attachedSuccessEvidence = classifyHhSubmitEvidence(attachedSuccessAttempt, confirmHhPostClickEvidence(attachedSuccessDocument, attachedSuccessAttempt, "2026-01-01T00:00:10.000Z"));

const report = {
  layer25: {
    gateRecordsPassed: Object.values(evidence).filter((record) => record.passed).length,
    authorization: ready.responseGateRecord.allowed,
    preClickOutcome: ready.responseOutcomeLedgerRecord.terminalOutcome,
    missingControlBlocked: !missingControl.responseGateRecord.allowed,
    checkedInDefaultCapabilityBlocked: !disabledPreflight.passed,
  },
  layer26: {
    capabilityEnabledInCheckedInDefault: createInitialRuntimeState("default", at).capabilityFlags.find((flag) => flag.name === "cap.response_submit.enabled")?.enabled,
    realResponseFixtureFolders: responseFolders.length,
    corpusKinds: Object.fromEntries([...new Set(corpus.map((row) => row.kind))].map((kind) => [kind, corpus.filter((row) => row.kind === kind).length])),
    namedSuccessFixture: successFolder?.kind,
    savedSurfacePhases,
    relocationWarningNativeTestSupport: relocationWarningNativeTest.support,
    attachedSuccessEvidence: decideSubmitEvidencePolicy(attachedSuccessEvidence),
    acceptedEvidence: decideSubmitEvidencePolicy(acceptedRecord),
    preClickEvidence: { kind: preClickRecord.evidenceKind, policy: decideSubmitEvidencePolicy(preClickRecord) },
    staleEvidence: decideSubmitEvidencePolicy(staleRecord),
    submitClicks,
  },
};
console.log(JSON.stringify(report, null, 2));
if (
  Object.values(evidence).some((record) => !record.passed) || !ready.responseGateRecord.allowed || ready.responseOutcomeLedgerRecord.terminalOutcome !== "planned_only" ||
  !report.layer25.missingControlBlocked || !report.layer25.checkedInDefaultCapabilityBlocked ||
  report.layer26.capabilityEnabledInCheckedInDefault !== false || responseFolders.length < 15 ||
  report.layer26.savedSurfacePhases.required !== "required_letter_pre_submit" ||
  report.layer26.savedSurfacePhases.optionalCollapsed !== "optional_collapsed_letter" ||
  report.layer26.savedSurfacePhases.followupAfterImmediateSend !== "post_submit_followup_letter" ||
  report.layer26.savedSurfacePhases.immediateSendBeforeCoverLetterSurface !== "post_submit_followup_letter" ||
  report.layer26.savedSurfacePhases.relocationWarning !== "standard_relocation_warning" ||
  report.layer26.relocationWarningNativeTestSupport !== "absent" ||
  !report.layer26.attachedSuccessEvidence.accepted ||
  report.layer26.namedSuccessFixture !== "direct_confirmation_candidate" || !report.layer26.acceptedEvidence.accepted ||
  preClickRecord.evidenceKind !== "unresolved" || decideSubmitEvidencePolicy(preClickRecord).accepted ||
  decideSubmitEvidencePolicy(staleRecord).accepted || submitClicks !== 0
) process.exitCode = 1;

function fixtureDocument(root: string, folder: string): Document {
  const dir = join(root, folder);
  const file = readdirSync(dir).find((name) => name.endsWith(".html"));
  if (!file) throw new Error(`fixture html missing: ${folder}`);
  return parseHTML(readFileSync(join(dir, file), "utf8")).document;
}

function fixtureVacancyId(document: Document): string {
  const globals = captureHhPageGlobalSignals(document);
  const id = extractHhVacancyId(globals.canonicalUrl) ?? extractHhVacancyId(globals.ogUrl);
  if (!id) throw new Error("fixture vacancy identity missing");
  return id;
}

function savedResponsePhase(root: string, folder: string): string {
  const document = fixtureDocument(root, folder);
  return readHhResponseMatrix(document, { vacancyId: fixtureVacancyId(document), observedAt: at }).observation.phase;
}

function attempt(id: string, clickStatus: HhSubmitAttemptObservation["clickStatus"], clickConfidence: HhSubmitAttemptObservation["clickConfidence"]): HhSubmitAttemptObservation {
  return { attemptId: `attempt_${id}`, vacancyId: id, canonicalUrl: `https://hh.ru/vacancy/${id}`, attemptNumber: 1, responseGateRecordId: "gate_fixture", responseSafetyAllowed: true, clickStatus, clickConfidence, beforeSubmitSnapshotRef: `before:${id}`, clickTimestamp: clickConfidence === "none" ? undefined : at, diagnostics: [], evidenceRefs: ["fixture_context"] };
}
