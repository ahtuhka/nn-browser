import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseHTML } from "linkedom";
import { resolveSavedFixtureRoot } from "../workspaceRoot";
import { applyHhResumeSelection } from "../../src/adapters/hh/page-recognition/response-fill/applyHhResumeSelection";
import { fillHhCoverLetter } from "../../src/adapters/hh/page-recognition/response-fill/fillHhCoverLetter";
import { fillHhNativeTestAnswers } from "../../src/adapters/hh/page-recognition/response-fill/fillHhNativeTestAnswers";
import { readHhNativeTest } from "../../src/adapters/hh/page-recognition/response-fill/readHhNativeTest";

const fixture = resolve("fixtures/hh/dom/response-controlled-fill.html");
const { document } = parseHTML(readFileSync(fixture, "utf8"));
let submitClicks = 0;
document.querySelector('[data-qa="vacancy-response-submit-popup"]')?.addEventListener("click", (event) => { submitClicks += 1; event.preventDefault(); });
const base = { sessionId: "layer24", correlationId: "layer24:vacancy:42", vacancyId: "42", canonicalUrl: "https://hh.ru/vacancy/42", responseAttemptId: "attempt_42" };
const resume = await applyHhResumeSelection(document, {
  ...base, commandId: "hh.apply_resume_selection", operationId: "select_resume_42", responseFormSnapshotId: "response_form_42",
  virtualMutationPlanId: "vmp_resume_42",
  intendedResumeId: "resume-b", selectedResumeId: "resume-b", allowedResumeIds: ["resume-b"], selectionBasis: "intended",
});
const forbiddenResume = await applyHhResumeSelection(document, {
  ...base, commandId: "hh.apply_resume_selection", operationId: "select_resume_forbidden", responseFormSnapshotId: "response_form_42",
  virtualMutationPlanId: "vmp_resume_forbidden",
  intendedResumeId: "resume-a", selectedResumeId: "resume-b", allowedResumeIds: ["resume-a"], selectionBasis: "semantic_substitution",
});
const letterText = "Exact final cover letter.\nSecond line.";
const letter = await fillHhCoverLetter(document, {
  ...base, commandId: "hh.fill_or_attach_cover_letter", operationId: "fill_letter_42", responseFormSnapshotId: "response_form_42",
  virtualMutationPlanId: "vmp_letter_42",
  generatedFinalLetterId: "letter_42", finalCoverLetterText: letterText,
});
const nativeTest = readHhNativeTest(document, "42");
if (!nativeTest.responseFormSnapshotId) throw new Error("native test snapshot missing");
const nativeFill = await fillHhNativeTestAnswers(document, {
  ...base, commandId: "hh.fill_native_test_answers", operationId: "fill_native_42",
  virtualMutationPlanId: "vmp_native_42",
  responseFormSnapshotId: nativeTest.responseFormSnapshotId, acceptedAnswerSetId: "accepted_native_42",
  nativeTestAutomationPolicyId: "native_policy_42", nativeTestAutomationMode: "answer_supported_tests",
  answers: [
    { fieldId: "task_level", answerType: "single_choice", optionId: "senior" },
    { fieldId: "task_tools", answerType: "multi_choice", optionIds: ["open"], linkedText: { fieldId: "task_tools_text", exactText: "Rust" } },
    { fieldId: "task_note", answerType: "text", exactText: "Ready" },
    { fieldId: "task_years", answerType: "text", exactText: "7" },
    { fieldId: "task_format", answerType: "single_choice", optionId: "remote" },
  ],
});
const staleSnapshot = await fillHhNativeTestAnswers(document, {
  ...base, commandId: "hh.fill_native_test_answers", operationId: "fill_native_stale", responseFormSnapshotId: "stale",
  virtualMutationPlanId: "vmp_native_stale",
  acceptedAnswerSetId: "accepted_native_stale", nativeTestAutomationPolicyId: "native_policy_42", nativeTestAutomationMode: "answer_supported_tests", answers: [],
});
const missingLinkedText = await fillHhNativeTestAnswers(document, {
  ...base, commandId: "hh.fill_native_test_answers", operationId: "fill_native_missing_linked", virtualMutationPlanId: "vmp_native_missing_linked",
  responseFormSnapshotId: nativeTest.responseFormSnapshotId, acceptedAnswerSetId: "accepted_native_missing_linked",
  nativeTestAutomationPolicyId: "native_policy_42", nativeTestAutomationMode: "answer_supported_tests",
  answers: [{ fieldId: "task_tools", answerType: "multi_choice", optionIds: ["open"] }],
});
const collapsedDocument = parseHTML(`<form id="RESPONSE_MODAL_FORM_ID"><button type="button" data-qa="add-cover-letter"></button><button type="submit" data-qa="vacancy-response-submit-popup"></button></form>`).document;
collapsedDocument.querySelector('[data-qa="add-cover-letter"]')?.addEventListener("click", () => setTimeout(() => {
  const field = collapsedDocument.createElement("textarea");
  field.setAttribute("data-qa", "vacancy-response-popup-form-letter-input");
  collapsedDocument.querySelector("form")?.append(field);
}, 10));
const collapsedLetter = await fillHhCoverLetter(collapsedDocument, {
  ...base, commandId: "hh.fill_or_attach_cover_letter", operationId: "fill_collapsed_letter", virtualMutationPlanId: "vmp_collapsed_letter",
  responseFormSnapshotId: "response_form_collapsed", generatedFinalLetterId: "letter_collapsed", finalCoverLetterText: letterText,
});
const hiddenDocument = parseHTML(`<div aria-hidden="true"><form id="RESPONSE_MODAL_FORM_ID"><textarea data-qa="vacancy-response-popup-form-letter-input"></textarea></form></div>`).document;
const hiddenLetter = await fillHhCoverLetter(hiddenDocument, {
  ...base, commandId: "hh.fill_or_attach_cover_letter", operationId: "fill_hidden_letter", virtualMutationPlanId: "vmp_hidden_letter",
  responseFormSnapshotId: "response_form_hidden", generatedFinalLetterId: "letter_hidden", finalCoverLetterText: letterText,
});
const unsupportedDocument = parseHTML(`<form id="RESPONSE_MODAL_FORM_ID" method="post"><div data-qa="employer-asking-for-test"><div data-qa="task-body"><p data-qa="task-question">Upload work</p><input type="file" name="task_file"></div></div><button data-qa="vacancy-response-submit-popup"></button></form>`).document;
const unsupported = readHhNativeTest(unsupportedDocument, "43");
const corpusRoot = resolveSavedFixtureRoot();
if (!statSafe(corpusRoot)?.isDirectory()) throw new Error(`NN fixture corpus root missing: ${corpusRoot}`);
const corpusFiles = ["HH_TEST", "hh_native_test_radio_options", "hh_native_test_checkbox_options", "hh_native_test_textarea_field", "hh_native_test_filled_success_path", "hh_native_test_revealed_after_response_click"]
  .flatMap((folder) => htmlFiles(join(corpusRoot, folder)));
const corpusReads = corpusFiles.map((file) => readHhNativeTest(parseHTML(readFileSync(file, "utf8")).document, "fixture"));
const corpusBySupport = Object.fromEntries(["supported", "absent", "unsupported"].map((support) => [support, corpusReads.filter((item) => item.support === support).length]));
const report = {
  resume: resume.status, forbiddenResume: forbiddenResume.status, letter: letter.status,
  questionTypes: nativeTest.questions.map((item) => item.fieldType), nativeFill: nativeFill.status,
  nativeAttempted: nativeFill.attemptedFields, nativeVerified: nativeFill.verifiedFields,
  staleSnapshot: staleSnapshot.status, missingLinkedText: missingLinkedText.status,
  collapsedLetter: collapsedLetter.status, hiddenLetter: hiddenLetter.status,
  unsupported: unsupported.support, submitClicks,
  corpusFiles: corpusFiles.length, corpusResponseForms: corpusReads.filter((item) => item.formIdentity).length, corpusBySupport,
};
console.log(JSON.stringify(report, null, 2));
if (
  resume.status !== "verified" || forbiddenResume.status !== "blocked" || letter.status !== "verified" ||
  letter.actualText !== letterText || nativeTest.questions.length !== 5 || nativeFill.status !== "verified" ||
  staleSnapshot.status !== "blocked" || missingLinkedText.status !== "manual_required" ||
  collapsedLetter.status !== "verified" || hiddenLetter.status !== "blocked" ||
  (document.querySelector('[name="task_tools"][value="typescript"]') as HTMLInputElement).checked ||
  unsupported.support !== "unsupported" || submitClicks !== 0 ||
  corpusFiles.length < 5 || corpusBySupport.supported < 1
) process.exitCode = 1;

function htmlFiles(root: string): string[] {
  if (!statSafe(root)?.isDirectory()) return [];
  return readdirSync(root).flatMap((name) => {
    const path = join(root, name);
    return statSync(path).isDirectory() ? htmlFiles(path) : /\.html?$/i.test(name) ? [path] : [];
  });
}

function statSafe(path: string) {
  try { return statSync(path); } catch { return null; }
}
