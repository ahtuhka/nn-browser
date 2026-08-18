import { DEEPSEEK_BROWSER_SURFACE } from "../adapters/deepseek/browser-surface/deepSeekBrowserSurface";
import {
  DEEPSEEK_DOM_ATTRIBUTES,
  DEEPSEEK_DOM_TEXT_SIGNATURES,
  DEEPSEEK_RESPONSE_MODE_VALUES,
  DEEPSEEK_ROLE_VALUES,
  DEEPSEEK_TOGGLE_LABELS,
} from "../adapters/deepseek/dom-signatures/deepseekDomSignatures";
import { HH_CURRENT_DOM_SIGNATURES } from "../adapters/hh/dom-signatures/hhCurrentDomSignatures";
import { canonicalHhUrl, canonicalHhVacancyUrl } from "../adapters/hh/contracts/hhUrl";
import type { DeepSeekSettings } from "../domain/settings/DeepSeekSettings";

export function hhSearchVacancyUrl() {
  return canonicalHhUrl("/search/vacancy");
}

export function hhVacancyUrl(vacancyId: string) {
  return canonicalHhVacancyUrl(vacancyId);
}

export function hhOrdinaryResponsePath(vacancyId: string) {
  return {
    present: true,
    dataQa: HH_CURRENT_DOM_SIGNATURES.vacancy.ordinaryResponseTopDataQa,
    href: `${canonicalHhUrl(HH_CURRENT_DOM_SIGNATURES.response.responseLinkPath)}?vacancyId=${vacancyId}`,
    textMatches: true,
    vacancyIdMatches: true,
    scopedToMainActionZone: true,
  } as const;
}

export function deepSeekRootUrl() {
  return DEEPSEEK_BROWSER_SURFACE.rootUrl;
}

export function deepSeekConversationUrl(conversationId: string) {
  return new URL(`a/chat/s/${encodeURIComponent(conversationId)}`, DEEPSEEK_BROWSER_SURFACE.rootUrl).toString();
}

export function deepSeekFreshSettingsHtml(settings: Partial<DeepSeekSettings> = {}): string {
  const responseMode = settings.responseMode ?? "instant";
  const responseModeValue = responseMode === "expert" ? DEEPSEEK_RESPONSE_MODE_VALUES.expert : DEEPSEEK_RESPONSE_MODE_VALUES.instant;
  const deepThinkPressed = String(Boolean(settings.deepThinkEnabled));
  const searchPressed = String(Boolean(settings.searchEnabled));
  return [
    `<textarea placeholder="${escapeHtml(DEEPSEEK_DOM_TEXT_SIGNATURES.composerPlaceholder)}"></textarea>`,
    `<div ${DEEPSEEK_DOM_ATTRIBUTES.responseMode}="${escapeHtml(responseModeValue)}" role="radio" ${DEEPSEEK_DOM_ATTRIBUTES.ariaChecked}="true"></div>`,
    `<button role="button" ${DEEPSEEK_DOM_ATTRIBUTES.ariaPressed}="${deepThinkPressed}">${escapeHtml(DEEPSEEK_TOGGLE_LABELS.deepThink)}</button>`,
    `<button role="button" ${DEEPSEEK_DOM_ATTRIBUTES.ariaPressed}="${searchPressed}">${escapeHtml(DEEPSEEK_TOGGLE_LABELS.search)}</button>`,
  ].join("");
}

export function deepSeekAssistantMainHtml(text: string): string {
  return `<main><div ${DEEPSEEK_DOM_ATTRIBUTES.assistantAuthorRole}="${DEEPSEEK_ROLE_VALUES.assistant}">${escapeHtml(text)}</div></main>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
