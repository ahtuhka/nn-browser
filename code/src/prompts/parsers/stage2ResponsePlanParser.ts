export type Stage2ParserMode = "resume_choice_inactive" | "resume_choice_active";
export type Stage2ResumeChoiceOption = { key: string; title: string };
export type Stage2ParserOptions = {
  allowedOptions?: readonly Stage2ResumeChoiceOption[];
};

export type Stage2ParseResult =
  | { accepted: true; planningText: string; selectedResumeKey?: string; selectedResumeTitle?: string }
  | { accepted: false; reason: string };

export function parseStage2ResponsePlan(text: string, mode: Stage2ParserMode, options: Stage2ParserOptions = {}): Stage2ParseResult {
  const planningText = text.trim();
  if (!planningText) return { accepted: false, reason: "response_plan_empty" };
  if (isModelSelfReferenceOrRefusal(planningText)) return { accepted: false, reason: "response_plan_model_refusal" };
  if (/COVER_LETTER_START|COVER_LETTER_FINISH/.test(text)) return { accepted: false, reason: "cover_letter_forbidden_in_stage2" };
  if (mode === "resume_choice_inactive") {
    if (containsForbiddenResumeChoiceInFixedMode(text)) return { accepted: false, reason: "resume_choice_forbidden_in_fixed_mode" };
    return { accepted: true, planningText };
  }
  const starts = [...text.matchAll(/RESUME_CHOICE_START/g)];
  const ends = [...text.matchAll(/RESUME_CHOICE_END/g)];
  if (starts.length !== 1 || ends.length !== 1) return { accepted: false, reason: "expected_exactly_one_resume_choice_block" };
  const block = /RESUME_CHOICE_START([\s\S]*?)RESUME_CHOICE_END/.exec(text);
  if (!block) return { accepted: false, reason: "resume_choice_block_missing" };
  const keyMatches = [...block[1].matchAll(/^KEY:\s*(.+)$/gm)];
  const titleMatches = [...block[1].matchAll(/^TITLE:\s*(.+)$/gm)];
  if (keyMatches.length !== 1 || titleMatches.length !== 1) return { accepted: false, reason: "expected_exactly_one_resume_choice_key_and_title" };
  const key = keyMatches[0][1]?.trim();
  const title = titleMatches[0][1]?.trim();
  if (!key || !title) return { accepted: false, reason: "resume_choice_key_or_title_missing" };
  const allowedOption = options.allowedOptions?.find((option) => option.key === key);
  if (options.allowedOptions && !allowedOption) return { accepted: false, reason: "resume_choice_key_not_allowed" };
  if (allowedOption && allowedOption.title !== title) return { accepted: false, reason: "resume_choice_title_mismatch" };
  return { accepted: true, planningText, selectedResumeKey: key, selectedResumeTitle: title };
}

function containsForbiddenResumeChoiceInFixedMode(text: string): boolean {
  if (/RESUME_CHOICE/i.test(text)) return true;
  return [
    /\b(choose|select|compare|recommend|recommended)\b[^.!?\n]{0,120}\b(resume|cv)\b/i,
    /\b(resume|cv)\b[^.!?\n]{0,120}\b(chosen|selected|recommended|better|best)\b/i,
    /\b(best[-\s]?fit)\b[^.!?\n]{0,120}\b(resume|cv)\b/i,
    /\b(выберу|выбери|выберите|выбран|выбрано|сравн|рекоменд)\S*\b[^.!?\n]{0,120}\bрезюме\b/i,
    /\bрезюме\b[^.!?\n]{0,120}\b(выбран|лучше|лучшее|подходит|рекоменд)\S*\b/i,
  ].some((pattern) => pattern.test(text));
}
import { isModelSelfReferenceOrRefusal } from "./modelMetaAnswer";
