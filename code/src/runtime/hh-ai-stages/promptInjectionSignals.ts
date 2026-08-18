import {
  scanPromptInjectionSignals,
  type PromptInjectionSanitizationRecord,
} from "../../domain/security/PromptInjectionSignals";
import type { VacancySnapshot } from "../../domain/vacancy/VacancySnapshot";
import { formatVacancyForAiPrompt } from "./vacancyText";

export {
  PROMPT_INJECTION_SIGNALS,
  scanPromptInjectionSignals,
  type PromptInjectionSanitizationRecord,
  type PromptInjectionScanResult,
  type PromptInjectionSignal,
} from "../../domain/security/PromptInjectionSignals";

export function scanVacancyPromptInjectionSignals(vacancy: VacancySnapshot) {
  return scanPromptInjectionSignals(formatVacancyForAiPrompt(vacancy));
}

export function promptInjectionSanitizedForVacancy(state: {
  currentVacancy?: VacancySnapshot;
  stage0PromptInjectionSanitization?: PromptInjectionSanitizationRecord;
}): boolean {
  return Boolean(state.currentVacancy && state.stage0PromptInjectionSanitization?.vacancyId === state.currentVacancy.vacancyId);
}

export function promptInjectionSanitizationNeeded(state: {
  currentVacancy?: VacancySnapshot;
  stage0PromptInjectionSanitization?: PromptInjectionSanitizationRecord;
}): boolean {
  if (!state.currentVacancy) return false;
  if (promptInjectionSanitizedForVacancy(state)) return false;
  return scanVacancyPromptInjectionSignals(state.currentVacancy).triggered;
}
