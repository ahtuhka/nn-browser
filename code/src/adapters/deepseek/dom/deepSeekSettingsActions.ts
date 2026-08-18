import type { DeepSeekSettings } from "../../../domain/settings/DeepSeekSettings";
import { stableHash } from "../../../prompts/stableHash";
import { DEEPSEEK_DOM_ATTRIBUTES, DEEPSEEK_DOM_SIGNATURES, DEEPSEEK_TOGGLE_LABELS, type DeepSeekToggleLabel, deepSeekResponseModeSelector } from "../dom-signatures/deepseekDomSignatures";

export type DeepSeekSettingsActionResult = {
  evidenceRefs: string[];
  diagnostics: string[];
};

export function applyDeepSeekFreshChatSettings(document: Document, settings: DeepSeekSettings): DeepSeekSettingsActionResult {
  const diagnostics: string[] = [];
  applyResponseMode(document, settings.responseMode, diagnostics);
  applyToggle(document, DEEPSEEK_TOGGLE_LABELS.deepThink, settings.deepThinkEnabled, diagnostics);
  if (settings.responseMode === "expert" && !settings.searchEnabled && !findToggle(document, DEEPSEEK_TOGGLE_LABELS.search)) diagnostics.push("search_not_applicable_in_expert");
  else applyToggle(document, DEEPSEEK_TOGGLE_LABELS.search, settings.searchEnabled, diagnostics);
  return { evidenceRefs: [`deepseek_settings_action:${stableHash(document.body?.textContent?.slice(0, 2000) ?? "")}`], diagnostics };
}

function applyResponseMode(document: Document, mode: DeepSeekSettings["responseMode"], diagnostics: string[]): void {
  const target = document.querySelector<HTMLElement>(deepSeekResponseModeSelector(mode));
  const selected = target?.getAttribute(DEEPSEEK_DOM_ATTRIBUTES.ariaChecked);
  if (!target) {
    diagnostics.push("response_mode_control_missing");
    return;
  }
  if (selected === "true") {
    diagnostics.push(`response_mode_already_${mode}`);
    return;
  }
  dispatchPointerEvents(target);
  diagnostics.push(`response_mode_clicked_${mode}`);
}

function applyToggle(document: Document, label: DeepSeekToggleLabel, expected: boolean, diagnostics: string[]): void {
  const target = findToggle(document, label);
  const key = label === DEEPSEEK_TOGGLE_LABELS.deepThink ? "deepthink" : "search";
  if (!target) {
    diagnostics.push(`${key}_control_missing`);
    return;
  }
  const pressed = target.getAttribute(DEEPSEEK_DOM_ATTRIBUTES.ariaPressed);
  if ((pressed === "true") === expected) {
    diagnostics.push(`${key}_already_${expected ? "on" : "off"}`);
    return;
  }
  dispatchPointerEvents(target);
  diagnostics.push(`${key}_clicked_${expected ? "on" : "off"}`);
}

function findToggle(document: Document, label: DeepSeekToggleLabel): HTMLElement | null {
  const normalizedLabel = normalize(label).toLowerCase();
  return Array.from(document.querySelectorAll<HTMLElement>(DEEPSEEK_DOM_SIGNATURES.settingsToggle))
    .find((candidate) => normalize(candidate.textContent ?? "").toLowerCase().includes(normalizedLabel)) ?? null;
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

function normalize(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}
