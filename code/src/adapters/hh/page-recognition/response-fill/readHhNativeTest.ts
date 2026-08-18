import type { HhDiagnosticCode } from "../../contracts/HhDiagnosticCode";
import { HH_CURRENT_DOM_SIGNATURES as S } from "../../dom-signatures/hhCurrentDomSignatures";
import type { HhResponseSurfaceObservation } from "../../contracts/HhResponseSurfaceObservation";
import { extractHhVacancyId, normalizeHhText } from "../live-dom/hhDomText";
import { readHhResponseMatrix } from "../response/readHhResponseMatrix";
import { responseForm, responseSnapshotId } from "./responseFillDom";

export type HhNativeTestFieldType = "text" | "textarea" | "radio" | "checkbox" | "select";
export type HhNativeTestOption = { optionId: string; optionKey: string; label: string; requiresLinkedText: boolean; linkedFieldId: string | null };
export type HhNativeTestQuestion = {
  questionKey: string;
  questionText: string;
  fieldId: string;
  fieldType: HhNativeTestFieldType;
  required: boolean | "unknown";
  options: HhNativeTestOption[];
};
export type HhNativeTestObservation = {
  responseFormSnapshotId: string | null;
  formIdentity: string | null;
  testRequired: boolean;
  instructions: string[];
  questions: HhNativeTestQuestion[];
  hiddenMetadata: Array<{ name: string; value: string }>;
  support: "absent" | "supported" | "unsupported";
  submitAttempted: false;
  responseSurfaceObservation: HhResponseSurfaceObservation;
  diagnostics: HhDiagnosticCode[];
  evidenceRefs: string[];
};

export function readHhNativeTest(document: Document, vacancyId: string): HhNativeTestObservation {
  const matrix = readHhResponseMatrix(document, { vacancyId, observedAt: new Date().toISOString() });
  const instructions = readNativeTestInstructions(document);
  const form = responseForm(document);
  if (!form) {
    if (nativeTestImpossibleOnSurface(matrix.observation.phase) || safeVacancyPageProbeWithoutResponseSurface(document, vacancyId, matrix.observation.phase)) return observation(null, null, false, instructions, [], [], "absent", [], matrix.observation);
    return observation(null, null, false, instructions, [], [], "unsupported", ["response_form_snapshot_scope_required"], matrix.observation);
  }
  const hiddenMetadata = [...form.querySelectorAll(S.response.nativeTestHiddenMetadata)].map((node) => ({ name: (node as HTMLInputElement).name, value: (node as HTMLInputElement).value }));
  const testRequired = hiddenMetadata.some((item) => item.name === S.response.nativeTestRequiredName && item.value.toLowerCase() === "true");
  const tasks = [...form.querySelectorAll(S.response.nativeTestTask)].filter((task) => !task.closest(S.response.optionalEmployerQuestion));
  if (!tasks.length) {
    const support = !testRequired && instructions.length === 0 ? "absent" : "unsupported";
    return observation(
      responseSnapshotId(vacancyId, instructions),
      identity(form),
      testRequired,
      instructions,
      [],
      hiddenMetadata,
      support,
      support === "unsupported" ? ["native_test_unsupported"] : [],
      matrix.observation,
    );
  }
  const questions = tasks.flatMap((task, index) => readTask(task, index, testRequired));
  const unsupported = questions.length !== tasks.length;
  return observation(
    responseSnapshotId(vacancyId, [...instructions.map((item) => `instruction:${item}`), ...questions.map((item) => JSON.stringify({
      questionKey: item.questionKey,
      questionText: item.questionText,
      fieldId: item.fieldId,
      fieldType: item.fieldType,
      required: item.required,
      options: item.options.map((option) => ({ optionId: option.optionId, label: option.label, requiresLinkedText: option.requiresLinkedText, linkedFieldId: option.linkedFieldId })),
    })), ...tasks.flatMap(nativeTestControlState)]),
    identity(form), testRequired, instructions, questions, hiddenMetadata, unsupported ? "unsupported" : "supported",
    unsupported ? ["native_test_unsupported"] : [],
    matrix.observation,
  );
}

function nativeTestControlState(task: Element): string[] {
  return [...task.querySelectorAll(S.response.nativeTestControls)].map((node) => {
    const control = node as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    return JSON.stringify({
      name: control.name,
      type: node.tagName === "SELECT" ? "select" : node.tagName === "TEXTAREA" ? "textarea" : (control as HTMLInputElement).type,
      value: control.value,
      checked: "checked" in control ? control.checked : undefined,
      disabled: control.disabled,
    });
  });
}

function readNativeTestInstructions(document: Document): string[] {
  return [...document.querySelectorAll(S.response.nativeTestRoot)].flatMap((root) => {
    const copy = root.cloneNode(true) as Element;
    copy.querySelectorAll(S.response.nativeTestTask).forEach((task) => task.remove());
    const text = normalizeHhText(copy.textContent).slice(0, 4_000);
    return text ? [text] : [];
  }).slice(0, 8);
}

function readTask(task: Element, index: number, formRequired: boolean): HhNativeTestQuestion[] {
  const controls = [...task.querySelectorAll(S.response.nativeTestControls)] as Array<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>;
  const choices = controls.filter((node) => node instanceof node.ownerDocument.defaultView!.HTMLInputElement && ["radio", "checkbox"].includes((node as HTMLInputElement).type)) as HTMLInputElement[];
  const linked = choices.length ? controls.find((node) => S.response.nativeTestLinkedTextSuffixPattern.test(node.getAttribute("name") ?? "")) : null;
  const primary = choices[0] ?? controls.find((node) => node !== linked && !S.response.nativeTestIgnoredControlTypes.some((type) => type === (node as HTMLInputElement).type));
  if (!primary) return [];
  const fieldType = typeOf(primary, choices);
  if (!fieldType) return [];
  const fieldId = primary.getAttribute("name") ?? "";
  const options = fieldType === "select"
    ? [...(primary as unknown as HTMLSelectElement).options].filter((option) => option.value).map((option, i) => nativeOption(option.value, option.textContent, i, null))
    : choices.map((choice, i) => nativeOption(choice.value, choice.closest(S.response.nativeTestOptionLabel)?.querySelector(S.response.nativeTestOptionText)?.textContent, i, choice.value === S.response.nativeTestOpenChoiceValue ? linked?.getAttribute("name") ?? null : null));
  return [{
    questionKey: `Q${index + 1}`, questionText: normalizeHhText(task.querySelector(S.response.nativeTestQuestion)?.textContent),
    fieldId, fieldType, required: primary.getAttribute("aria-required") === "false" ? false : primary.hasAttribute("required") || primary.getAttribute("aria-required") === "true" || formRequired ? true : "unknown", options,
  }];
}

function typeOf(primary: Element, choices: HTMLInputElement[]): HhNativeTestFieldType | null {
  if (choices[0]?.type === "radio") return "radio";
  if (choices[0]?.type === "checkbox") return "checkbox";
  if (primary.tagName === "TEXTAREA") return "textarea";
  if (primary.tagName === "SELECT") return "select";
  return (primary as HTMLInputElement).type === "text" ? "text" : null;
}

function nativeOption(optionId: string, label: string | null | undefined, index: number, linkedFieldId: string | null): HhNativeTestOption {
  return { optionId, optionKey: String.fromCharCode(65 + index), label: normalizeHhText(label), requiresLinkedText: Boolean(linkedFieldId), linkedFieldId };
}

function identity(form: HTMLFormElement): string {
  return form.id || form.getAttribute("name") || `${form.method || "post"}:${form.action || "current"}`;
}

function nativeTestImpossibleOnSurface(phase: ReturnType<typeof readHhResponseMatrix>["observation"]["phase"]): boolean {
  return phase === "standard_relocation_warning"
    || phase === "post_submit_followup_letter"
    || phase === "direct_submit_confirmation"
    || phase === "no_usable_resume"
    || phase === "zero_resume_wizard";
}

function safeVacancyPageProbeWithoutResponseSurface(document: Document, vacancyId: string, phase: ReturnType<typeof readHhResponseMatrix>["observation"]["phase"]): boolean {
  if (phase !== "unknown") return false;
  const urlVacancyId = extractHhVacancyId(document.location?.href);
  if (urlVacancyId && urlVacancyId === vacancyId) return true;
  return Boolean(document.querySelector(S.vacancy.title) && document.querySelector(S.vacancy.ordinaryResponseTop));
}

function observation(
  responseFormSnapshotId: string | null,
  formIdentity: string | null,
  testRequired: boolean,
  instructions: string[],
  questions: HhNativeTestQuestion[],
  hiddenMetadata: Array<{ name: string; value: string }>,
  support: HhNativeTestObservation["support"],
  diagnostics: HhDiagnosticCode[],
  responseSurfaceObservation: HhResponseSurfaceObservation,
): HhNativeTestObservation {
  return {
    responseFormSnapshotId,
    formIdentity,
    testRequired,
    instructions,
    questions,
    hiddenMetadata,
    support,
    submitAttempted: false,
    responseSurfaceObservation,
    diagnostics,
    evidenceRefs: [
      formIdentity ? `response_form:${formIdentity}` : "response_form:missing",
      ...responseSurfaceObservation.evidenceRefs,
      ...instructions.map((_, index) => `native_test:instruction:${index + 1}`),
      ...questions.map((item) => `native_test:${item.questionKey}:${item.fieldId}`),
    ],
  };
}
