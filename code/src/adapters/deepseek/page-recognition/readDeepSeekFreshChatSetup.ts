import { stableHash } from "../../../prompts/stableHash";
import type { DeepSeekPrepareFreshChatCommand } from "../contracts/deepseekCommands";
import type { DeepSeekFreshChatSetupObservation } from "../contracts/deepseekObservations";
import { DEEPSEEK_DOM_ATTRIBUTES, DEEPSEEK_DOM_SIGNATURES, DEEPSEEK_RESPONSE_MODE_VALUES, DEEPSEEK_TOGGLE_LABELS, type DeepSeekToggleLabel } from "../dom-signatures/deepseekDomSignatures";

export type DeepSeekFreshChatSetupReadResult =
  | { ok: true; observation: DeepSeekFreshChatSetupObservation; diagnostics: string[] }
  | { ok: false; reason: string; diagnostics: string[]; evidenceRefs: string[] };

export function readDeepSeekFreshChatSetup(
  document: Document,
  command: DeepSeekPrepareFreshChatCommand,
): DeepSeekFreshChatSetupReadResult {
  const text = normalize(document.body?.textContent ?? document.documentElement?.textContent ?? "");
  const evidenceRefs = [`deepseek_fresh_chat_setup:${stableHash(text.slice(0, 2000))}`];
  const composer = document.querySelector(DEEPSEEK_DOM_SIGNATURES.composer);
  const responseMode = readResponseMode(document);
  const deepThinkEnabled = readToggle(document, DEEPSEEK_TOGGLE_LABELS.deepThink);
  const searchEnabled = readToggle(document, DEEPSEEK_TOGGLE_LABELS.search);
  const searchNotApplicableInExpert = responseMode === "expert"
    && command.settings.responseMode === "expert"
    && command.settings.searchEnabled === false
    && searchEnabled === null;
  const diagnostics = [
    !composer && "composer_missing",
    responseMode === null && "response_mode_unverified",
    deepThinkEnabled === null && "deepthink_unverified",
    searchEnabled === null && !searchNotApplicableInExpert && "search_unverified",
    searchNotApplicableInExpert && "search_not_applicable_in_expert",
  ].filter(Boolean) as string[];

  if (!composer) {
    return { ok: false, reason: "provider_settings_unverified", diagnostics, evidenceRefs };
  }

  const mismatches = [
    deepThinkEnabled !== null && deepThinkEnabled !== command.settings.deepThinkEnabled && "deepthink_mismatch",
    searchEnabled !== null && searchEnabled !== command.settings.searchEnabled && "search_mismatch",
    responseMode !== null && responseMode !== command.settings.responseMode && "response_mode_mismatch",
  ].filter(Boolean) as string[];

  const blockerDiagnostics = diagnostics.filter((item) => item !== "search_not_applicable_in_expert");
  if (blockerDiagnostics.length || mismatches.length) {
    return { ok: false, reason: "provider_settings_unverified", diagnostics: [...blockerDiagnostics, ...mismatches], evidenceRefs };
  }

  if (responseMode === null || deepThinkEnabled === null || (searchEnabled === null && !searchNotApplicableInExpert)) {
    return { ok: false, reason: "provider_settings_unverified", diagnostics: [...blockerDiagnostics, ...mismatches], evidenceRefs };
  }

  const observedSettings = {
    deepThinkEnabled,
    searchEnabled: searchEnabled ?? false,
    responseMode,
  };

  return {
    ok: true,
    diagnostics,
    observation: {
      observationName: "fresh_chat_settings_verified",
      aiTaskId: command.aiTaskId,
      operationId: command.operationId,
      requestedSettings: command.settings,
      observedSettings,
      composerReady: true,
      submitReady: false,
      evidenceRefs,
    },
  };
}

function readResponseMode(document: Document): "instant" | "expert" | null {
  const selected = Array.from(document.querySelectorAll(DEEPSEEK_DOM_SIGNATURES.responseModeRadio))
    .find((node) => node.getAttribute(DEEPSEEK_DOM_ATTRIBUTES.ariaChecked) === "true");
  const type = selected?.getAttribute(DEEPSEEK_DOM_ATTRIBUTES.responseMode);
  if (type === DEEPSEEK_RESPONSE_MODE_VALUES.instant) return "instant";
  if (type === DEEPSEEK_RESPONSE_MODE_VALUES.expert) return "expert";
  return null;
}

function readToggle(document: Document, label: DeepSeekToggleLabel): boolean | null {
  const normalizedLabel = normalize(label).toLowerCase();
  const node = Array.from(document.querySelectorAll(DEEPSEEK_DOM_SIGNATURES.settingsToggle))
    .find((candidate) => normalize(candidate.textContent ?? "").toLowerCase().includes(normalizedLabel));
  const pressed = node?.getAttribute(DEEPSEEK_DOM_ATTRIBUTES.ariaPressed);
  if (pressed === "true") return true;
  if (pressed === "false") return false;
  return null;
}

function normalize(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}
