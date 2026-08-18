import type { HhResolvedNativeTestAnswer } from "../../contracts/HhCommandPayload";
import type { HhFillNativeTestAnswersCommand } from "../../contracts/hhCommands";
import type { HhDiagnosticCode } from "../../contracts/HhDiagnosticCode";
import { HH_COMMAND_IDS } from "../../contracts/hhCommandIds";
import { readHhNativeTest, type HhNativeTestQuestion } from "./readHhNativeTest";
import { escapeName, mutationSurfaceAvailable, responseForm, setChecked, setValue, waitFor } from "./responseFillDom";

export type HhNativeTestFillObservation = {
  status: "verified" | "manual_required" | "blocked";
  responseFormSnapshotId: string | null;
  acceptedAnswerSetId: string;
  attemptedFields: string[];
  verifiedFields: string[];
  linkedFreeTextVerified: boolean | null;
  submitAttempted: false;
  diagnostics: HhDiagnosticCode[];
  evidenceRefs: string[];
};

export async function fillHhNativeTestAnswers(document: Document, command: HhFillNativeTestAnswersCommand): Promise<HhNativeTestFillObservation> {
  const test = readHhNativeTest(document, command.vacancyId);
  const done = (status: HhNativeTestFillObservation["status"], attemptedFields: string[], verifiedFields: string[], diagnostics: HhDiagnosticCode[]): HhNativeTestFillObservation => ({
    status, responseFormSnapshotId: test.responseFormSnapshotId, acceptedAnswerSetId: command.acceptedAnswerSetId,
    attemptedFields, verifiedFields,
    linkedFreeTextVerified: command.answers.some(hasLinkedText)
      ? command.answers.filter(hasLinkedText).every((answer) => Boolean(responseForm(document)) && verify(responseForm(document)!, answer))
      : null,
    submitAttempted: false, diagnostics,
    evidenceRefs: [`runtime_instruction:${command.operationId}`, `virtual_mutation_plan:${command.virtualMutationPlanId}`, `accepted_answers:${command.acceptedAnswerSetId}`, ...test.evidenceRefs],
  });
  if (command.commandId !== HH_COMMAND_IDS.fillNativeTestAnswers || command.nativeTestAutomationMode !== "answer_supported_tests") return done("blocked", [], [], ["native_test_unsupported"]);
  if (!test.responseFormSnapshotId || test.responseFormSnapshotId !== command.responseFormSnapshotId) return done("blocked", [], [], ["native_test_snapshot_mismatch"]);
  if (test.support !== "supported") return done("manual_required", [], [], ["native_test_unsupported"]);
  if (new Set(command.answers.map((answer) => answer.fieldId)).size !== command.answers.length || command.answers.some((answer) => !applicable(answer, test.questions.find((question) => question.fieldId === answer.fieldId)))) return done("manual_required", [], [], ["native_test_answer_unapplied"]);
  const required = test.questions.filter((item) => item.required === true).map((item) => item.fieldId);
  if (required.some((fieldId) => !command.answers.some((answer) => answer.fieldId === fieldId))) return done("manual_required", [], [], ["native_test_answer_unapplied"]);
  const form = responseForm(document);
  if (!form || !mutationSurfaceAvailable(form)) return done("blocked", [], [], ["response_form_snapshot_scope_required"]);
  const attempted = command.answers.map((answer) => answer.fieldId);
  for (const answer of command.answers) if (!await apply(form, answer)) return done("manual_required", attempted, [], ["native_test_answer_unapplied"]);
  const verified = command.answers.filter((answer) => verify(form, answer)).map((answer) => answer.fieldId);
  return done(verified.length === attempted.length ? "verified" : "manual_required", attempted, verified, verified.length === attempted.length ? [] : ["native_test_answer_unapplied"]);
}

function applicable(answer: HhResolvedNativeTestAnswer, question?: HhNativeTestQuestion): boolean {
  if (!question) return false;
  if (answer.answerType === "text") return ["text", "textarea"].includes(question.fieldType);
  if (answer.answerType === "single_choice") {
    if (!["radio", "select"].includes(question.fieldType) || !question.options.some((option) => option.optionId === answer.optionId)) return false;
    const linked = question.options.find((option) => option.optionId === answer.optionId && option.requiresLinkedText);
    return !linked || Boolean(answer.linkedText && answer.linkedText.fieldId === linked.linkedFieldId && answer.linkedText.exactText);
  }
  if (question.fieldType !== "checkbox" || answer.optionIds.some((id) => !question.options.some((option) => option.optionId === id))) return false;
  const linked = question.options.find((option) => answer.optionIds.includes(option.optionId) && option.requiresLinkedText);
  return !linked || Boolean(answer.linkedText && answer.linkedText.fieldId === linked.linkedFieldId && answer.linkedText.exactText);
}

function hasLinkedText(answer: HhResolvedNativeTestAnswer): answer is Extract<HhResolvedNativeTestAnswer, { linkedText?: { fieldId: string; exactText: string } }> & { linkedText: { fieldId: string; exactText: string } } {
  return "linkedText" in answer && Boolean(answer.linkedText);
}

async function apply(form: HTMLFormElement, answer: HhResolvedNativeTestAnswer): Promise<boolean> {
  const nodes = [...form.querySelectorAll(`[name="${escapeName(answer.fieldId)}"]`)] as Array<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>;
  if (!nodes.length) return false;
  if (answer.answerType === "text") {
    const node = nodes.find((item) => item.tagName === "TEXTAREA" || (item as HTMLInputElement).type === "text");
    if (!node) return false;
    setValue(node, answer.exactText);
    return true;
  }
  if (answer.answerType === "single_choice") {
    const select = nodes.find((item) => item.tagName === "SELECT") as HTMLSelectElement | undefined;
    if (select) { setValue(select, answer.optionId); return true; }
    const input = nodes.find((item) => (item as HTMLInputElement).value === answer.optionId) as HTMLInputElement | undefined;
    if (!input) return false;
    input.closest("label")?.click();
    for (const node of nodes as HTMLInputElement[]) setChecked(node, node === input);
    if (answer.linkedText) {
      const linked = await waitFor(() => form.querySelector(`[name="${escapeName(answer.linkedText!.fieldId)}"]`) as HTMLInputElement | HTMLTextAreaElement | null);
      if (!linked) return false;
      setValue(linked, answer.linkedText.exactText);
    }
    return true;
  }
  const allowed = new Set(answer.optionIds);
  if ([...allowed].some((optionId) => !(nodes as HTMLInputElement[]).some((node) => node.value === optionId))) return false;
  for (const node of nodes as HTMLInputElement[]) {
    const shouldBeChecked = allowed.has(node.value);
    if (node.checked === shouldBeChecked) continue;
    node.closest("label")?.click();
    if (node.checked !== shouldBeChecked) setChecked(node, shouldBeChecked);
  }
  if (answer.linkedText) {
    const linked = await waitFor(() => form.querySelector(`[name="${escapeName(answer.linkedText!.fieldId)}"]`) as HTMLInputElement | HTMLTextAreaElement | null);
    if (!linked) return false;
    setValue(linked, answer.linkedText.exactText);
  }
  return true;
}

function verify(form: HTMLFormElement, answer: HhResolvedNativeTestAnswer): boolean {
  const nodes = [...form.querySelectorAll(`[name="${escapeName(answer.fieldId)}"]`)] as Array<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>;
  if (answer.answerType === "text") return nodes.some((node) => node.value === answer.exactText);
  if (answer.answerType === "single_choice") {
    const selected = nodes.some((node) => node.tagName === "SELECT" ? [...(node as HTMLSelectElement).options].some((option) => option.value === answer.optionId && (option.selected || option.hasAttribute("selected"))) : (node as HTMLInputElement).value === answer.optionId && (node as HTMLInputElement).checked);
    const linkedOk = !answer.linkedText || (form.querySelector(`[name="${escapeName(answer.linkedText.fieldId)}"]`) as HTMLInputElement | HTMLTextAreaElement | null)?.value === answer.linkedText.exactText;
    return selected && linkedOk;
  }
  const checked = (nodes as HTMLInputElement[]).filter((node) => node.checked).map((node) => node.value).sort();
  const expected = [...answer.optionIds].sort();
  const linkedOk = !answer.linkedText || (form.querySelector(`[name="${escapeName(answer.linkedText.fieldId)}"]`) as HTMLInputElement | HTMLTextAreaElement | null)?.value === answer.linkedText.exactText;
  return linkedOk && checked.join("\0") === expected.join("\0");
}
