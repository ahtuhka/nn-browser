export const GOOGLE_FORMS_COMMAND_IDS = {
  inspect: "google_forms.inspect",
  fillCurrentPage: "google_forms.fill_current_page",
  advance: "google_forms.advance",
} as const;

export type GoogleFormsCommandId = (typeof GOOGLE_FORMS_COMMAND_IDS)[keyof typeof GOOGLE_FORMS_COMMAND_IDS];
export type GoogleFormsQuestionType = "short_text" | "paragraph" | "single_choice" | "multi_choice" | "file_upload" | "unsupported";
export type GoogleFormsIdentityDisclosure = "not_shared" | "shared" | "unknown";

export type GoogleFormsQuestion = {
  questionId: string;
  entryId: string | null;
  title: string;
  description: string | null;
  type: GoogleFormsQuestionType;
  required: boolean;
  options: string[];
};

export type GoogleFormsAnswer =
  | { questionId: string; answerType: "text"; text: string }
  | { questionId: string; answerType: "single_choice"; option: string }
  | { questionId: string; answerType: "multi_choice"; options: string[] };

type GoogleFormsCommandBase = {
  commandId: GoogleFormsCommandId;
  operationId: string;
  sessionId: string;
  correlationId: string;
  controlEpoch?: number;
  formId: string;
};

export type GoogleFormsInspectCommand = GoogleFormsCommandBase & {
  commandId: typeof GOOGLE_FORMS_COMMAND_IDS.inspect;
};

export type GoogleFormsFillCurrentPageCommand = GoogleFormsCommandBase & {
  commandId: typeof GOOGLE_FORMS_COMMAND_IDS.fillCurrentPage;
  expectedSchemaHash: string;
  answers: GoogleFormsAnswer[];
};

export type GoogleFormsAdvanceCommand = GoogleFormsCommandBase & {
  commandId: typeof GOOGLE_FORMS_COMMAND_IDS.advance;
  expectedSchemaHash: string;
  expectedAnswers: GoogleFormsAnswer[];
  expectedSignedInEmail: string | null;
  expectedIdentityDisclosure: GoogleFormsIdentityDisclosure | null;
  action: "next" | "submit";
  autopilotEnabled: true;
};

export type GoogleFormsCommand = GoogleFormsInspectCommand | GoogleFormsFillCurrentPageCommand | GoogleFormsAdvanceCommand;

export type GoogleFormsPageObservation = {
  observationName: "google_form_page_observed";
  status: "ready" | "submitted" | "login_required" | "unavailable";
  observedAt: string;
  url: string;
  formId: string;
  schemaHash: string;
  title: string | null;
  instructions: string[];
  questions: GoogleFormsQuestion[];
  currentQuestionIds: string[];
  unboundVisibleQuestionCount?: number;
  signedInEmail?: string | null;
  identityDisclosure?: GoogleFormsIdentityDisclosure | null;
  availableAction: "next" | "submit" | null;
  diagnostics: string[];
};

export type GoogleFormsFillObservation = {
  observationName: "google_form_page_filled";
  formId: string;
  schemaHash: string;
  verifiedQuestionIds: string[];
  missingAnswerQuestionIds: string[];
  failedQuestionIds: string[];
  manualQuestionIds: string[];
  satisfiedManualQuestionIds: string[];
  valid: boolean;
  evidenceRefs: string[];
};

export const GOOGLE_FORMS_ADVANCE_BLOCK_REASONS = ["manual_input_changed", "identity_changed"] as const;
export type GoogleFormsAdvanceBlockReason = (typeof GOOGLE_FORMS_ADVANCE_BLOCK_REASONS)[number];

export type GoogleFormsAdvanceObservation = {
  observationName: "google_form_advance_scheduled";
  formId: string;
  schemaHash: string;
  action: "next" | "submit";
  scheduled: boolean;
  reason?: GoogleFormsAdvanceBlockReason;
  evidenceRefs: string[];
};

const TYPE_BY_CODE: Record<number, GoogleFormsQuestionType | "skip"> = {
  0: "short_text",
  1: "paragraph",
  2: "single_choice",
  4: "multi_choice",
  6: "skip",
  8: "skip",
  13: "file_upload",
};
const MAX_BOOTSTRAP_CHARS = 5_000_000;
const MAX_QUESTIONS = 500;
const MAX_TEXT = 100_000;
const GOOGLE_FORM_URL_PATTERN = /https:\/\/(?:docs\.google\.com\/forms\/d\/(?:e\/)?[A-Za-z0-9_-]{8,512}\/(?:viewform|formResponse)(?:\?[^\s<>"']*)?|forms\.gle\/[A-Za-z0-9_-]{4,256}(?:\?[^\s<>"']*)?)/giu;

export function isGoogleFormsBrowserUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return false;
    if (url.hostname === "forms.gle") return /^\/[A-Za-z0-9_-]{4,256}\/?$/u.test(url.pathname);
    return url.hostname === "docs.google.com" && /^\/forms\/d\/(?:e\/)?[A-Za-z0-9_-]{8,512}\/(?:viewform|formResponse)(?:\/|$)/u.test(url.pathname);
  } catch {
    return false;
  }
}

export function googleFormIdFromUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.hostname === "forms.gle") return `short:${url.pathname.replace(/^\/+|\/+$/gu, "")}`;
    const match = url.pathname.match(/^\/forms\/d\/((?:e\/)?[A-Za-z0-9_-]{8,512})\//u);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

export function googleFormUrlsFromText(value: string): string[] {
  const result = new Set<string>();
  for (const match of value.matchAll(GOOGLE_FORM_URL_PATTERN)) {
    try {
      const url = new URL(match[0].replace(/[),.;!?]+$/u, ""));
      url.hash = "";
      if (isGoogleFormsBrowserUrl(url.href)) result.add(url.href);
    } catch {
      continue;
    }
  }
  return [...result];
}

export async function readGoogleFormsPage(documentRef: Document, expectedFormId?: string): Promise<GoogleFormsPageObservation> {
  const observedAt = new Date().toISOString();
  const url = documentRef.location?.href ?? "https://docs.google.com/forms/";
  const identity = readGoogleFormsIdentity(documentRef);
  if (isSubmissionConfirmation(documentRef)) {
    const formId = googleFormIdFromUrl(url) ?? expectedFormId ?? "unknown";
    return { observationName: "google_form_page_observed", status: "submitted", observedAt, url, formId, schemaHash: await googleFormsSchemaHash(formId, [], []), title: pageTitle(documentRef), instructions: [], questions: [], currentQuestionIds: [], unboundVisibleQuestionCount: 0, signedInEmail: identity.signedInEmail, identityDisclosure: identity.disclosure, availableAction: null, diagnostics: ["submission_confirmation_visible"] };
  }

  const bootstrap = parseBootstrap(documentRef);
  if (!bootstrap) {
    const loginRequired = isLoginRequired(documentRef);
    const formId = expectedFormId ?? googleFormIdFromUrl(url) ?? "unknown";
    return { observationName: "google_form_page_observed", status: loginRequired ? "login_required" : "unavailable", observedAt, url, formId, schemaHash: await googleFormsSchemaHash(formId, [], []), title: pageTitle(documentRef), instructions: [], questions: [], currentQuestionIds: [], unboundVisibleQuestionCount: 0, signedInEmail: identity.signedInEmail, identityDisclosure: identity.disclosure, availableAction: null, diagnostics: [loginRequired ? "google_login_required" : "form_bootstrap_missing"] };
  }

  const questions = readBootstrapQuestions(bootstrap);
  const instructions = readBootstrapInstructions(bootstrap);
  const syntheticEmail = readSyntheticEmailQuestion(documentRef);
  if (syntheticEmail && !questions.some((question) => question.questionId === syntheticEmail.questionId)) questions.unshift(syntheticEmail);
  const currentQuestionIds = currentQuestions(documentRef, questions);
  const unboundVisibleQuestionCount = countUnboundVisibleQuestions(documentRef, questions);
  const formId = bootstrapFormId(bootstrap) ?? expectedFormId ?? googleFormIdFromUrl(url) ?? "unknown";
  const schemaHash = await googleFormsSchemaHash(formId, questions, instructions);
  return {
    observationName: "google_form_page_observed",
    status: "ready",
    observedAt,
    url,
    formId,
    schemaHash,
    title: bootstrapTitle(bootstrap) ?? pageTitle(documentRef),
    instructions,
    questions,
    currentQuestionIds,
    unboundVisibleQuestionCount,
    signedInEmail: identity.signedInEmail,
    identityDisclosure: identity.disclosure,
    availableAction: availableAction(documentRef),
    diagnostics: [
      ...(!currentQuestionIds.length ? ["current_page_has_no_answerable_questions"] : []),
      ...(unboundVisibleQuestionCount ? [`unbound_visible_questions:${unboundVisibleQuestionCount}`] : []),
    ],
  };
}

export async function fillGoogleFormsCurrentPage(
  documentRef: Document,
  command: GoogleFormsFillCurrentPageCommand,
  assertNotCancelled: () => void = () => undefined,
): Promise<GoogleFormsFillObservation> {
  const page = await readGoogleFormsPage(documentRef, command.formId);
  if (page.status !== "ready" || page.formId !== command.formId) throw new Error("google_form_not_ready");
  if (page.schemaHash !== command.expectedSchemaHash) throw new Error("google_form_schema_changed");
  const byQuestion = new Map(page.questions.map((question) => [question.questionId, question]));
  const byAnswer = new Map(command.answers.map((answer) => [answer.questionId, answer]));
  const verifiedQuestionIds: string[] = [];
  const missingAnswerQuestionIds: string[] = [];
  const failedQuestionIds: string[] = [];
  const manualQuestionIds: string[] = [];
  const satisfiedManualQuestionIds: string[] = [];

  for (const questionId of page.currentQuestionIds) {
    const question = byQuestion.get(questionId);
    if (!question) continue;
    const container = questionContainer(documentRef, questionId);
    if (question.type === "unsupported") {
      manualQuestionIds.push(questionId);
      continue;
    }
    if (question.type === "file_upload") {
      if (container && manualQuestionSatisfied(container, question)) satisfiedManualQuestionIds.push(questionId);
      else if (question.required) manualQuestionIds.push(questionId);
      continue;
    }
    const answer = byAnswer.get(questionId);
    if (!answer) {
      if (container && hasHumanInput(documentRef, container, question)) manualQuestionIds.push(questionId);
      else if (question.required) missingAnswerQuestionIds.push(questionId);
      continue;
    }
    if (container && conflictsWithHumanDraft(documentRef, container, question, answer)) {
      manualQuestionIds.push(questionId);
      continue;
    }
    assertNotCancelled();
    const accepted = container ? await fillQuestion(container, question, answer) : false;
    if (accepted) verifiedQuestionIds.push(questionId);
    else failedQuestionIds.push(questionId);
  }

  const form = documentRef.querySelector<HTMLFormElement>("form");
  const valid = manualQuestionIds.length === 0 && missingAnswerQuestionIds.length === 0 && failedQuestionIds.length === 0 && (form?.reportValidity?.() ?? true);
  return {
    observationName: "google_form_page_filled",
    formId: command.formId,
    schemaHash: page.schemaHash,
    verifiedQuestionIds,
    missingAnswerQuestionIds,
    failedQuestionIds,
    manualQuestionIds,
    satisfiedManualQuestionIds,
    valid,
    evidenceRefs: verifiedQuestionIds.map((questionId) => `google_form_field_verified:${questionId}`),
  };
}

function manualQuestionSatisfied(container: HTMLElement, question: GoogleFormsQuestion): boolean {
  if (question.type !== "file_upload") return false;
  const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]');
  if (fileInput?.files?.length) return true;
  const selected = container.querySelector<HTMLElement>('[jsname="kTlJSc"][role="list"], [role="list"][aria-label="Selected files"]');
  return Boolean(selected && [...selected.children].some((child) => isVisible(child) && (normalizeText(child.textContent).length > 0 || child.querySelector("[data-id], [data-file-id]"))));
}

export async function scheduleGoogleFormsAdvance(
  documentRef: Document,
  command: GoogleFormsAdvanceCommand,
  assertNotCancelled: () => void = () => undefined,
): Promise<GoogleFormsAdvanceObservation> {
  const page = await readGoogleFormsPage(documentRef, command.formId);
  assertNotCancelled();
  if (page.status !== "ready" || page.formId !== command.formId || page.availableAction !== command.action) throw new Error("google_form_advance_not_ready");
  if (page.schemaHash !== command.expectedSchemaHash) throw new Error("google_form_schema_changed");
  if ((page.signedInEmail ?? null) !== command.expectedSignedInEmail || (page.identityDisclosure ?? null) !== command.expectedIdentityDisclosure) {
    return { observationName: "google_form_advance_scheduled", formId: command.formId, schemaHash: page.schemaHash, action: command.action, scheduled: false, reason: "identity_changed", evidenceRefs: ["google_form_identity_changed"] };
  }
  if ((page.unboundVisibleQuestionCount ?? countUnboundVisibleQuestions(documentRef, page.questions)) > 0) return blockedAdvance(command, page, "unbound_visible_question");
  const byQuestion = new Map(page.questions.map((question) => [question.questionId, question]));
  const byAnswer = new Map(command.expectedAnswers.map((answer) => [answer.questionId, answer]));
  for (const questionId of page.currentQuestionIds) {
    const question = byQuestion.get(questionId);
    const container = question ? questionContainer(documentRef, questionId) : null;
    if (!question || !container) throw new Error("google_form_advance_not_ready");
    if (question.type === "unsupported") return blockedAdvance(command, page, questionId);
    if (question.type === "file_upload") {
      if (question.required && !manualQuestionSatisfied(container, question)) return blockedAdvance(command, page, questionId);
      continue;
    }
    const answer = byAnswer.get(questionId);
    if (!answer) {
      if (question.required || hasHumanInput(documentRef, container, question)) return blockedAdvance(command, page, questionId);
      continue;
    }
    if (!matchesExpectedAnswer(documentRef, container, question, answer)) return blockedAdvance(command, page, questionId);
  }
  const button = actionButton(documentRef, command.action);
  if (!button) throw new Error("google_form_advance_control_missing");
  assertNotCancelled();
  button.click();
  return { observationName: "google_form_advance_scheduled", formId: command.formId, schemaHash: page.schemaHash, action: command.action, scheduled: true, evidenceRefs: [`google_form_${command.action}_executed:${command.formId}`] };
}

function blockedAdvance(command: GoogleFormsAdvanceCommand, page: GoogleFormsPageObservation, questionId: string): GoogleFormsAdvanceObservation {
  return { observationName: "google_form_advance_scheduled", formId: command.formId, schemaHash: page.schemaHash, action: command.action, scheduled: false, reason: "manual_input_changed", evidenceRefs: [`google_form_manual_input_changed:${questionId}`] };
}

export async function googleFormsSchemaHash(formId: string, questions: readonly GoogleFormsQuestion[], instructions: readonly string[] = []): Promise<string> {
  const canonical = JSON.stringify([formId, instructions, ...questions.map((question) => [question.questionId, question.entryId, question.title, question.description, question.type, question.required, question.options])]);
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("google_form_schema_hash_unavailable");
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function parseBootstrap(documentRef: Document): unknown[] | null {
  for (const script of documentRef.querySelectorAll<HTMLScriptElement>("script")) {
    const source = script.textContent ?? "";
    if (!source.includes("FB_PUBLIC_LOAD_DATA_") || source.length > MAX_BOOTSTRAP_CHARS) continue;
    const match = source.match(/FB_PUBLIC_LOAD_DATA_\s*=\s*(\[[\s\S]*\]);?\s*$/u);
    if (!match) continue;
    try {
      const value = JSON.parse(match[1]!) as unknown;
      if (Array.isArray(value)) return value;
    } catch {
      continue;
    }
  }
  return null;
}

function readBootstrapQuestions(root: unknown[]): GoogleFormsQuestion[] {
  const metadata = array(root[1]);
  const items = array(metadata[1]).slice(0, MAX_QUESTIONS);
  return items.flatMap((raw): GoogleFormsQuestion[] => {
    const item = array(raw);
    const code = integer(item[3]);
    const mappedType = TYPE_BY_CODE[code] ?? "unsupported";
    if (mappedType === "skip") return [];
    const entries = array(item[4]);
    const entry = array(entries[0]);
    const questionId = scalarId(item[0]);
    const entryId = scalarIdOrNull(entry[0]);
    const title = boundedText(item[1]) ?? "Вопрос без названия";
    const description = boundedText(item[2]);
    const options = readOptions(entry[1]);
    return [{ questionId, entryId, title, description, type: mappedType, required: entry[2] === 1 || entry[2] === true, options }];
  });
}

function readBootstrapInstructions(root: unknown[]): string[] {
  const metadata = array(root[1]);
  const result: string[] = [];
  const formDescription = boundedText(metadata[0]);
  if (formDescription) result.push(formDescription);
  for (const raw of array(metadata[1]).slice(0, MAX_QUESTIONS)) {
    const item = array(raw);
    const code = integer(item[3]);
    if (code !== 6 && code !== 8) continue;
    const title = boundedText(item[1]);
    const description = boundedText(item[2]);
    if (title) result.push(title);
    if (description) result.push(description);
  }
  return [...new Set(result)];
}

function readOptions(value: unknown): string[] {
  return array(value).slice(0, 200).flatMap((raw) => {
    const option = array(raw);
    const label = boundedText(option[0]);
    return label ? [label] : [];
  });
}

function readSyntheticEmailQuestion(documentRef: Document): GoogleFormsQuestion | null {
  const input = [...documentRef.querySelectorAll<HTMLInputElement>('input[type="email"]')].find(isVisible);
  if (!input) return null;
  const container = input.closest<HTMLElement>('[role="listitem"]');
  const title = normalizeText(container?.querySelector('[role="heading"]')?.textContent) || "Email";
  return { questionId: "synthetic:email", entryId: null, title, description: null, type: "short_text", required: input.required, options: [] };
}

function currentQuestions(documentRef: Document, questions: GoogleFormsQuestion[]): string[] {
  const known = new Set(questions.map((question) => question.questionId));
  const result: string[] = [];
  if ([...documentRef.querySelectorAll<HTMLInputElement>('input[type="email"]')].some(isVisible) && known.has("synthetic:email")) result.push("synthetic:email");
  for (const container of documentRef.querySelectorAll<HTMLElement>('[role="listitem"]')) {
    const questionId = questionIdFromContainer(container);
    if (questionId && known.has(questionId) && isVisible(container) && !result.includes(questionId)) result.push(questionId);
  }
  return result;
}

function countUnboundVisibleQuestions(documentRef: Document, questions: readonly GoogleFormsQuestion[]): number {
  const known = new Set(questions.map((question) => question.questionId));
  return [...documentRef.querySelectorAll<HTMLElement>('[role="listitem"]')].filter((container) => {
    if (!isVisible(container) || !hasVisibleAnswerControl(container)) return false;
    const questionId = questionIdFromContainer(container);
    return !questionId || !known.has(questionId);
  }).length;
}

function hasVisibleAnswerControl(container: HTMLElement): boolean {
  return [...container.querySelectorAll<HTMLElement>('input:not([type="hidden"]), textarea, select, [contenteditable="true"], [role="radio"], [role="checkbox"]')].some(isVisible);
}

function questionContainer(documentRef: Document, questionId: string): HTMLElement | null {
  if (questionId === "synthetic:email") return [...documentRef.querySelectorAll<HTMLInputElement>('input[type="email"]')].find(isVisible)?.closest<HTMLElement>('[role="listitem"]') ?? null;
  for (const node of documentRef.querySelectorAll<HTMLElement>('[role="listitem"]')) if (questionIdFromContainer(node) === questionId) return node;
  return null;
}

function questionIdFromContainer(container: HTMLElement): string | null {
  const item = container.matches("[data-item-id]") ? container : container.querySelector<HTMLElement>("[data-item-id]");
  const itemId = item?.getAttribute("data-item-id");
  if (itemId) return scalarIdOrNull(itemId);
  const paramsNode = container.matches("[data-params]") ? container : container.querySelector<HTMLElement>("[data-params]");
  const match = paramsNode?.getAttribute("data-params")?.match(/^%\.@\.\[\s*"?([A-Za-z0-9:_/-]{1,512})"?\s*,/u);
  return match ? scalarIdOrNull(match[1]) : null;
}

async function fillQuestion(container: HTMLElement, question: GoogleFormsQuestion, answer: GoogleFormsAnswer): Promise<boolean> {
  if ((question.type === "short_text" || question.type === "paragraph") && answer.answerType === "text") {
    const control = [...container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type="hidden"]), textarea')].find(isVisible);
    if (!control) return false;
    setControlValue(control, answer.text);
    return control.value === answer.text;
  }
  if (question.type === "single_choice" && answer.answerType === "single_choice") {
    const choices = [...container.querySelectorAll<HTMLElement>('[role="radio"]')].filter(isVisible);
    const target = choices.find((choice) => sameText(choiceLabel(choice), answer.option));
    if (!target) return false;
    if (target.getAttribute("aria-checked") !== "true") target.click();
    await sleep(40);
    return target.getAttribute("aria-checked") === "true";
  }
  if (question.type === "multi_choice" && answer.answerType === "multi_choice") {
    const wanted = new Set(answer.options.map(normalizeText));
    const choices = [...container.querySelectorAll<HTMLElement>('[role="checkbox"]')].filter(isVisible);
    if (wanted.size !== answer.options.length || [...wanted].some((option) => !choices.some((choice) => sameText(choiceLabel(choice), option)))) return false;
    for (const choice of choices) {
      const shouldCheck = wanted.has(normalizeText(choiceLabel(choice)));
      const checked = choice.getAttribute("aria-checked") === "true";
      if (checked !== shouldCheck) choice.click();
    }
    await sleep(40);
    return choices.every((choice) => (choice.getAttribute("aria-checked") === "true") === wanted.has(normalizeText(choiceLabel(choice))));
  }
  return false;
}

function conflictsWithHumanDraft(documentRef: Document, container: HTMLElement, question: GoogleFormsQuestion, answer: GoogleFormsAnswer): boolean {
  const activeElement = documentRef.activeElement;
  if (activeElement && container.contains(activeElement)) return true;
  if ((question.type === "short_text" || question.type === "paragraph") && answer.answerType === "text") {
    const control = [...container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type="hidden"]), textarea')].find(isVisible);
    return Boolean(control?.value) && control?.value !== answer.text;
  }
  if (question.type === "single_choice" && answer.answerType === "single_choice") {
    const selected = [...container.querySelectorAll<HTMLElement>('[role="radio"][aria-checked="true"]')].filter(isVisible).map(choiceLabel);
    return selected.length > 0 && (selected.length !== 1 || !sameText(selected[0] ?? "", answer.option));
  }
  if (question.type === "multi_choice" && answer.answerType === "multi_choice") {
    const selected = new Set([...container.querySelectorAll<HTMLElement>('[role="checkbox"][aria-checked="true"]')].filter(isVisible).map((choice) => normalizeText(choiceLabel(choice))));
    const expected = new Set(answer.options.map(normalizeText));
    return selected.size > 0 && (selected.size !== expected.size || [...selected].some((option) => !expected.has(option)));
  }
  return false;
}

function hasHumanInput(documentRef: Document, container: HTMLElement, question: GoogleFormsQuestion): boolean {
  const activeElement = documentRef.activeElement;
  if (activeElement && container.contains(activeElement)) return true;
  if (question.type === "file_upload") return manualQuestionSatisfied(container, question);
  if (question.type === "single_choice") return [...container.querySelectorAll<HTMLElement>('[role="radio"][aria-checked="true"]')].some(isVisible);
  if (question.type === "multi_choice") return [...container.querySelectorAll<HTMLElement>('[role="checkbox"][aria-checked="true"]')].some(isVisible);
  return [...container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLElement>('input:not([type="hidden"]), textarea, [contenteditable="true"]')]
    .filter(isVisible)
    .some((control) => normalizeText(control.tagName === "INPUT" || control.tagName === "TEXTAREA" ? (control as HTMLInputElement | HTMLTextAreaElement).value : control.textContent).length > 0);
}

function matchesExpectedAnswer(documentRef: Document, container: HTMLElement, question: GoogleFormsQuestion, answer: GoogleFormsAnswer): boolean {
  const activeElement = documentRef.activeElement;
  if (activeElement && container.contains(activeElement)) return false;
  if ((question.type === "short_text" || question.type === "paragraph") && answer.answerType === "text") {
    const control = [...container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type="hidden"]), textarea')].find(isVisible);
    return control?.value === answer.text;
  }
  if (question.type === "single_choice" && answer.answerType === "single_choice") {
    const selected = [...container.querySelectorAll<HTMLElement>('[role="radio"][aria-checked="true"]')].filter(isVisible).map(choiceLabel);
    return selected.length === 1 && sameText(selected[0] ?? "", answer.option);
  }
  if (question.type === "multi_choice" && answer.answerType === "multi_choice") {
    const selected = new Set([...container.querySelectorAll<HTMLElement>('[role="checkbox"][aria-checked="true"]')].filter(isVisible).map((choice) => normalizeText(choiceLabel(choice))));
    const expected = new Set(answer.options.map(normalizeText));
    return selected.size === expected.size && [...selected].every((option) => expected.has(option));
  }
  return false;
}

function setControlValue(control: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const view = control.ownerDocument.defaultView;
  const constructor = control.tagName === "TEXTAREA" ? view?.HTMLTextAreaElement : view?.HTMLInputElement;
  const prototype = constructor?.prototype ?? Object.getPrototypeOf(control) as object;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  if (setter) setter.call(control, value);
  else control.value = value;
  const EventConstructor = view?.Event ?? Event;
  control.dispatchEvent(new EventConstructor("input", { bubbles: true }));
  control.dispatchEvent(new EventConstructor("change", { bubbles: true }));
}

function availableAction(documentRef: Document): "next" | "submit" | null {
  return actionButton(documentRef, "submit") ? "submit" : actionButton(documentRef, "next") ? "next" : null;
}

function actionButton(documentRef: Document, action: "next" | "submit"): HTMLElement | null {
  const stableName = action === "next" ? "OCpkoe" : "M2UYVd";
  const stable = [...documentRef.querySelectorAll<HTMLElement>(`[jsname="${stableName}"][role="button"]`)].find(isVisible);
  if (stable) return stable;
  const pattern = action === "next" ? /^(?:next|далее)$/iu : /^(?:submit|отправить)$/iu;
  return [...documentRef.querySelectorAll<HTMLElement>('button, [role="button"]')].find((node) => isVisible(node) && pattern.test(normalizeText(node.textContent))) ?? null;
}

function isSubmissionConfirmation(documentRef: Document): boolean {
  const text = normalizeText(documentRef.body?.textContent);
  const liveFormVisible = Boolean(documentRef.querySelector("form"))
    || [...documentRef.querySelectorAll<HTMLElement>('[role="listitem"]')].some(isVisible)
    || Boolean(actionButton(documentRef, "next"))
    || Boolean(actionButton(documentRef, "submit"));
  if (/(?:your response has been recorded|ваш ответ записан|ответ отправлен)/iu.test(text) && !liveFormVisible) return true;
  try {
    const url = new URL(documentRef.location?.href ?? "https://docs.google.com/forms/");
    return /\/formResponse\/?$/u.test(url.pathname)
      && !documentRef.querySelector("form")
      && documentRef.querySelectorAll('[role="listitem"]').length === 0
      && !actionButton(documentRef, "next")
      && !actionButton(documentRef, "submit")
      && text.length > 0;
  } catch {
    return false;
  }
}

function readGoogleFormsIdentity(documentRef: Document): { signedInEmail: string | null; disclosure: GoogleFormsIdentityDisclosure | null } {
  const chooser = [...documentRef.querySelectorAll<HTMLAnchorElement>('a[href*="accounts.google.com/AccountChooser"]')].find(isVisible)
    ?? documentRef.querySelector<HTMLAnchorElement>('a[href*="accounts.google.com/AccountChooser"]');
  if (!chooser) return { signedInEmail: null, disclosure: null };
  const describedBy = chooser.getAttribute("aria-describedby");
  const region = describedBy ? documentRef.getElementById(describedBy) : chooser.parentElement?.parentElement;
  const disclosureNodes = region ? [...region.querySelectorAll<HTMLElement>("[aria-label], [data-tooltip]")] : [];
  const identityText = [region?.textContent, ...disclosureNodes.flatMap((node) => [node.getAttribute("aria-label"), node.getAttribute("data-tooltip")])]
    .filter((value): value is string => Boolean(value))
    .join(" ")
    .replace(/\s+/gu, " ")
    .trim();
  const exactEmail = /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+$/iu;
  const signedInEmail = [region, ...(region ? [...region.querySelectorAll<HTMLElement>("*")] : [])]
    .map((node) => normalizeText(node?.textContent))
    .sort((left, right) => left.length - right.length)
    .find((value) => exactEmail.test(value))
    ?.toLocaleLowerCase("en-US") ?? null;
  if (/(?:not shared|not part of (?:your|the) response|не (?:будет )?(?:передан|отправлен|опубликован)|не (?:является|станет) частью ответа)/iu.test(identityText)) return { signedInEmail, disclosure: "not_shared" };
  if (/(?:will be recorded|will be collected|included in (?:your|the) response|shared with|будет (?:записан|собран|передан|отправлен)|войд[её]т в (?:ваш )?ответ)/iu.test(identityText)) return { signedInEmail, disclosure: "shared" };
  return { signedInEmail, disclosure: "unknown" };
}

function isLoginRequired(documentRef: Document): boolean {
  const url = documentRef.location?.href ?? "";
  if (/^https:\/\/accounts\.google\.com\//iu.test(url)) return true;
  return [...documentRef.querySelectorAll<HTMLElement>('input[type="password"], a, button, [role="button"]')].some((node) => isVisible(node) && /^(?:sign in|log in|войти)$/iu.test(normalizeText(node.textContent)));
}

function bootstrapFormId(root: unknown[]): string | null {
  const value = root[14];
  return typeof value === "string" && /^[A-Za-z0-9_/-]{8,512}$/u.test(value) ? value.replace(/^e\//u, "e/") : null;
}

function bootstrapTitle(root: unknown[]): string | null {
  const metadata = array(root[1]);
  return boundedText(metadata[8]) ?? boundedText(root[3]);
}

function pageTitle(documentRef: Document): string | null {
  return normalizeText(documentRef.title) || null;
}

function choiceLabel(node: HTMLElement): string {
  return node.getAttribute("data-value")?.trim() || node.getAttribute("aria-label")?.trim() || normalizeText(node.textContent);
}

function sameText(left: string, right: string): boolean { return normalizeText(left) === normalizeText(right); }
function normalizeText(value: string | null | undefined): string { return (value ?? "").replace(/\s+/gu, " ").trim(); }
function sleep(ms: number): Promise<void> { return new Promise((resolve) => setTimeout(resolve, ms)); }

function isVisible(element: Element): boolean {
  const node = element as HTMLElement;
  if (node.hidden || node.closest('[hidden], [aria-hidden="true"], [inert]')) return false;
  const view = node.ownerDocument.defaultView;
  if (!view?.getComputedStyle) return true;
  const style = view.getComputedStyle(node);
  return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity || 1) !== 0;
}

function array(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }
function integer(value: unknown): number { return Number.isInteger(value) ? Number(value) : -1; }
function scalarId(value: unknown): string { if ((typeof value !== "string" && typeof value !== "number") || !/^[A-Za-z0-9:_/-]{1,512}$/u.test(String(value))) throw new Error("google_form_invalid_question_id"); return String(value); }
function scalarIdOrNull(value: unknown): string | null { try { return scalarId(value); } catch { return null; } }
function boundedText(value: unknown): string | null { return typeof value === "string" ? value.slice(0, MAX_TEXT).replace(/\r\n?/gu, "\n").trim() || null : null; }
