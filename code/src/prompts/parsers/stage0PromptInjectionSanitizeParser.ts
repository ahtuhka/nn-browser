import { scanPromptInjectionSignals } from "../../domain/security/PromptInjectionSignals";

export type Stage0RequiredFacts = {
  sourceVacancyText?: string | null;
  title?: string | null;
  employer?: string | null;
  salary?: string | null;
  requirements?: readonly string[];
  conditions?: readonly string[];
};

export type Stage0PromptInjectionSanitizeParseResult =
  | { accepted: true; injectionFound: boolean; sanitizedVacancyText: string; removedInstructions: string }
  | { accepted: false; reason: string };

const OUTER_START = "PROMPT_INJECTION_SANITIZE_START";
const OUTER_END = "PROMPT_INJECTION_SANITIZE_END";
const SANITIZED_START = "SANITIZED_VACANCY_TEXT_START";
const SANITIZED_END = "SANITIZED_VACANCY_TEXT_END";
const REMOVED_START = "REMOVED_INSTRUCTIONS_START";
const REMOVED_END = "REMOVED_INSTRUCTIONS_END";

export function parseStage0PromptInjectionSanitize(
  text: string,
  requiredFacts: Stage0RequiredFacts = {},
): Stage0PromptInjectionSanitizeParseResult {
  const outer = extractSingleBlock(text, OUTER_START, OUTER_END, "prompt_injection_sanitize");
  if (!outer.accepted) return outer;
  const decision = extractInjectionDecision(outer.body);
  if (!decision.accepted) return decision;
  const sanitized = extractSingleBlock(outer.body, SANITIZED_START, SANITIZED_END, "sanitized_vacancy_text");
  if (!sanitized.accepted) return sanitized;
  const removed = extractSingleBlock(outer.body, REMOVED_START, REMOVED_END, "removed_instructions");
  if (!removed.accepted) return removed;
  const sanitizedVacancyText = sanitized.body.trim();
  if (!sanitizedVacancyText) return { accepted: false, reason: "sanitized_vacancy_text_empty" };
  const removedInstructions = removed.body.trim();
  if (!decision.injectionFound) {
    if (!requiredFacts.sourceVacancyText) return { accepted: false, reason: "source_vacancy_text_missing" };
    if (!sameSourceText(sanitizedVacancyText, requiredFacts.sourceVacancyText)) return { accepted: false, reason: "no_injection_vacancy_text_changed" };
    if (removedInstructions !== "NONE") return { accepted: false, reason: "no_injection_removed_instructions_not_none" };
  } else if (scanPromptInjectionSignals(sanitizedVacancyText).triggered) {
    return { accepted: false, reason: "sanitized_vacancy_text_still_contains_prompt_injection" };
  }
  const lostFact = requiredFactMissing(sanitizedVacancyText, requiredFacts);
  if (lostFact) return { accepted: false, reason: `sanitized_vacancy_text_lost_${lostFact}` };
  return { accepted: true, injectionFound: decision.injectionFound, sanitizedVacancyText, removedInstructions: decision.injectionFound ? removedInstructions : "" };
}

function extractInjectionDecision(text: string): { accepted: true; injectionFound: boolean } | { accepted: false; reason: string } {
  const lines = text.trim().split(/\r?\n/u);
  const decisions = lines.filter((line) => /^INJECTION_FOUND: (?:YES|NO)$/u.test(line));
  if (decisions.length !== 1) return { accepted: false, reason: "expected_exactly_one_injection_found_flag" };
  if (lines[0] !== decisions[0]) return { accepted: false, reason: "injection_found_flag_wrong_order" };
  return { accepted: true, injectionFound: decisions[0] === "INJECTION_FOUND: YES" };
}

function extractSingleBlock(text: string, start: string, end: string, name: string): { accepted: true; body: string } | { accepted: false; reason: string } {
  const starts = markerPositions(text, start);
  const ends = markerPositions(text, end);
  if (starts.length !== 1 || ends.length !== 1) return { accepted: false, reason: `expected_exactly_one_${name}_block` };
  const bodyStart = starts[0] + start.length;
  const bodyEnd = ends[0];
  if (bodyEnd <= bodyStart) return { accepted: false, reason: `${name}_markers_wrong_order` };
  return { accepted: true, body: text.slice(bodyStart, bodyEnd) };
}

function markerPositions(text: string, marker: string): number[] {
  const positions: number[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const index = text.indexOf(marker, cursor);
    if (index === -1) break;
    positions.push(index);
    cursor = index + marker.length;
  }
  return positions;
}

function requiredFactMissing(sanitizedText: string, facts: Stage0RequiredFacts): "title" | "employer" | "salary" | "requirements" | "conditions" | null {
  if (facts.title && !containsNormalized(sanitizedText, facts.title)) return "title";
  if (facts.employer && !containsNormalized(sanitizedText, facts.employer)) return "employer";
  if (facts.salary && !containsNormalized(sanitizedText, facts.salary)) return "salary";
  if (facts.requirements?.some((fact) => fact && !containsNormalized(sanitizedText, fact))) return "requirements";
  if (facts.conditions?.some((fact) => fact && !containsNormalized(sanitizedText, fact))) return "conditions";
  return null;
}

function containsNormalized(text: string, fragment: string): boolean {
  const needle = normalize(fragment);
  return !needle || normalize(text).includes(needle);
}

function normalize(value: string): string {
  return value.toLocaleLowerCase("ru-RU").replace(/\s+/g, " ").trim();
}

function sameSourceText(left: string, right: string): boolean {
  return left.replace(/\r\n/g, "\n").trim() === right.replace(/\r\n/g, "\n").trim();
}
