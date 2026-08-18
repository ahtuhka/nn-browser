import { stableHash } from "../../../prompts/stableHash";
import { DEEPSEEK_DOM_ATTRIBUTES, DEEPSEEK_DOM_SIGNATURES, DEEPSEEK_TOGGLE_LABELS, hasVisibleDeepSeekStop } from "../dom-signatures/deepseekDomSignatures";

export type DeepSeekDomActionResult =
  | { ok: true; evidenceRefs: string[]; diagnostics: string[] }
  | { ok: false; reason: string; evidenceRefs: string[]; diagnostics: string[] };

export function insertDeepSeekPrompt(document: Document, promptText: string): DeepSeekDomActionResult {
  const composer = findComposer(document);
  if (!composer) return failed(document, "composer_unavailable", ["composer_missing"]);

  if (isValueComposer(composer)) {
    setInputValue(composer, promptText);
  } else if (composer.getAttribute("contenteditable") === "true") {
    composer.textContent = promptText;
  } else {
    return failed(document, "composer_unavailable", ["composer_wrong_element"]);
  }

  dispatchInputEvents(composer);
  const verification = verifyDeepSeekPromptInserted(document, promptText);
  return verification.ok
    ? { ok: true, evidenceRefs: verification.evidenceRefs, diagnostics: ["prompt_inserted_exact"] }
    : verification;
}

export function verifyDeepSeekPromptInserted(document: Document, promptText: string): DeepSeekDomActionResult {
  const composer = findComposer(document);
  if (!composer) return failed(document, "composer_unavailable", ["composer_missing"]);

  const composerText = textFromComposer(composer);
  const prompt = normalize(promptText);
  const mirror = findComposerMirror(composer);
  const mirrorText = normalize(mirror?.textContent ?? "");
  const diagnostics = [
    composerText !== prompt && "prompt_not_exact_in_composer",
    mirror && mirrorText !== prompt && "prompt_not_exact_in_rendered_mirror",
    !mirror && "rendered_mirror_not_observed",
  ].filter(Boolean) as string[];

  if (composerText !== prompt) return failed(document, "prompt_not_exact", diagnostics);
  if (mirror && mirrorText !== prompt) return failed(document, "prompt_not_exact", diagnostics);
  return { ok: true, evidenceRefs: [`deepseek_prompt_inserted:${stableHash(prompt)}`], diagnostics };
}

export async function clickDeepSeekSendWhenReady(document: Document, timeoutMs: number, throwIfCancelled: () => void = () => undefined): Promise<DeepSeekDomActionResult> {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  const control = await waitFor(() => findSendControl(document), timeoutMs, throwIfCancelled);
  if (!control) return failed(document, "send_not_ready", ["send_control_missing_or_disabled"]);
  const composer = findComposer(document);
  if (!composer) return failed(document, "composer_unavailable", ["composer_missing"]);
  const promptText = textFromComposer(composer);
  const assistantCount = document.querySelectorAll(DEEPSEEK_DOM_SIGNATURES.assistantMain).length;
  throwIfCancelled();
  dispatchPointerEvents(control);
  const submitted = await waitFor(() => submissionObserved(document, promptText, assistantCount) ? true : null, Math.max(0, deadline - Date.now()), throwIfCancelled);
  if (!submitted) return failed(document, "send_not_observed", ["send_clicked_without_submission_signal"]);
  return { ok: true, evidenceRefs: [`deepseek_prompt_submitted:${stableHash(promptText)}`], diagnostics: ["send_clicked", "submission_observed"] };
}

function submissionObserved(document: Document, promptText: string, assistantCount: number): boolean {
  const composer = findComposer(document);
  return hasVisibleDeepSeekStop(document)
    || document.querySelectorAll(DEEPSEEK_DOM_SIGNATURES.assistantMain).length > assistantCount
    || Boolean(composer && textFromComposer(composer) !== promptText);
}

function findComposer(document: Document): Element | null {
  return document.querySelector(DEEPSEEK_DOM_SIGNATURES.composer);
}

function findComposerMirror(composer: Element): Element | null {
  const parent = composer.parentElement;
  if (!parent) return null;
  return Array.from(parent.children).find((child) => child !== composer && normalize(child.textContent ?? "").length > 0) ?? null;
}

function findSendControl(document: Document): HTMLElement | null {
  const composer = findComposer(document);
  const panel = composer?.parentElement?.parentElement;
  const candidates = Array.from((panel ?? document).querySelectorAll<HTMLElement>(DEEPSEEK_DOM_SIGNATURES.sendCandidateControls));
  return candidates
    .filter((node) => !isToggleButton(node))
    .filter((node) => !isDisabled(node))
    .filter((node) => normalize(node.textContent ?? "").length === 0)
    .at(-1) ?? null;
}

function isToggleButton(node: HTMLElement): boolean {
  const text = normalize(node.textContent ?? "");
  return node.hasAttribute(DEEPSEEK_DOM_ATTRIBUTES.ariaPressed) || text === DEEPSEEK_TOGGLE_LABELS.deepThink || text === DEEPSEEK_TOGGLE_LABELS.search;
}

function isDisabled(node: HTMLElement): boolean {
  return node.getAttribute("aria-disabled") === "true"
    || node.hasAttribute("disabled")
    || node.className.toString().includes("disabled");
}

function textFromComposer(composer: Element): string {
  if (isValueComposer(composer)) return normalize(composer.value);
  return normalize(composer.textContent ?? "");
}

function isValueComposer(element: Element): element is HTMLTextAreaElement | HTMLInputElement {
  const tagName = element.tagName.toLowerCase();
  return tagName === "textarea" || tagName === "input";
}

function setInputValue(input: HTMLTextAreaElement | HTMLInputElement, value: string): void {
  const prototype = Object.getPrototypeOf(input);
  const descriptor = Object.getOwnPropertyDescriptor(prototype, "value");
  if (descriptor?.set) descriptor.set.call(input, value);
  else input.value = value;
}

function dispatchInputEvents(target: Element): void {
  target.dispatchEvent(createEvent(target, "input"));
  target.dispatchEvent(createEvent(target, "change"));
}

function dispatchPointerEvents(target: HTMLElement): void {
  target.dispatchEvent(createEvent(target, "mousedown"));
  target.dispatchEvent(createEvent(target, "mouseup"));
  if (typeof target.click === "function") target.click();
  else target.dispatchEvent(createEvent(target, "click"));
}

function createEvent(target: Element, type: string): Event {
  const view = target.ownerDocument.defaultView;
  const EventCtor = view?.Event ?? Event;
  return new EventCtor(type, { bubbles: true, cancelable: true });
}

async function waitFor<T>(read: () => T | null, timeoutMs: number, throwIfCancelled: () => void): Promise<T | null> {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  do {
    throwIfCancelled();
    const value = read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
    throwIfCancelled();
  } while (Date.now() < deadline);
  return read();
}

function failed(document: Document, reason: string, diagnostics: string[]): DeepSeekDomActionResult {
  return { ok: false, reason, diagnostics, evidenceRefs: [`deepseek_dom_action:${stableHash(document.body?.textContent?.slice(0, 2000) ?? "")}`] };
}

function normalize(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}
