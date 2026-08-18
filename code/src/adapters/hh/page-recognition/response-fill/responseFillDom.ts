import { HH_CURRENT_DOM_SIGNATURES as S } from "../../dom-signatures/hhCurrentDomSignatures";

export function responseForm(document: Document): HTMLFormElement | null {
  const exact = document.querySelector(S.response.form) as HTMLFormElement | null;
  if (exact) return exact;
  return [...document.querySelectorAll(S.response.postForm)].find((form) => form.querySelector(S.response.nativeTest) && form.querySelector(S.response.finalSubmit)) as HTMLFormElement | undefined ?? null;
}

export function mutationSurfaceAvailable(form: Element): boolean {
  return ![form, ...ancestors(form)].some((node) => node.hasAttribute("hidden") || node.getAttribute("aria-hidden") === "true" || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(node.getAttribute("style") ?? ""));
}

export function emit(node: Element, type: string): void {
  const EventCtor = node.ownerDocument.defaultView?.Event ?? Event;
  node.dispatchEvent(new EventCtor(type, { bubbles: true }));
}

export function setValue(node: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  if (node.tagName === "SELECT") {
    for (const option of (node as HTMLSelectElement).options) {
      const selected = option.value === value;
      option.toggleAttribute("selected", selected);
    }
    emit(node, "input");
    emit(node, "change");
    return;
  }
  const view = node.ownerDocument.defaultView;
  const prototype = node.tagName === "TEXTAREA" ? view?.HTMLTextAreaElement?.prototype : view?.HTMLInputElement?.prototype;
  const setter = prototype && Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  setter ? setter.call(node, value) : node.value = value;
  emit(node, "input");
  emit(node, "change");
}

export function setChecked(node: HTMLInputElement, checked: boolean): void {
  if (node.checked === checked) return;
  node.checked = checked;
  emit(node, "input");
  emit(node, "change");
}

export function escapeName(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function responseSnapshotId(vacancyId: string, fields: readonly string[]): string {
  let hash = 2166136261;
  for (const char of `${vacancyId}\0${fields.join("\0")}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return `hh_response_form_${vacancyId}_${(hash >>> 0).toString(16)}`;
}

export async function waitFor<T>(read: () => T | null, timeoutMs = 5000): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  for (let value = read();; value = read()) {
    if (value) return value;
    if (Date.now() >= deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function ancestors(node: Element): Element[] {
  const result: Element[] = [];
  for (let parent = node.parentElement; parent; parent = parent.parentElement) result.push(parent);
  return result;
}
