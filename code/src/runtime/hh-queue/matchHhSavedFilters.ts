import { extractHhEmployerId } from "../../adapters/hh/contracts/hhUrl";
import type { SavedFilterSettings } from "../../domain/source/SavedFilterSettings";
import type { RuntimeHhQueueCandidate } from "./freezeHhVacancyQueue";

export type HhFilterMatch = { ruleKind: "employer_id" | "employer_name" | "employer_boolean" | "keyword"; rule: string; matchedField: string; evidence: string };

export function matchHhSavedFilters(candidate: RuntimeHhQueueCandidate, settings?: SavedFilterSettings): HhFilterMatch | null {
  if (!settings) return null;
  const employer = settings.unwantedEmployerRules;
  if (employer.mode === "simple") {
    const id = employer.employerIdRules.map(employerId).find((rule) => rule && rule === candidate.employerId);
    if (id) return hit("employer_id", id, "employerId", candidate.employerId ?? "");
    const nameRule = employer.employerNameTokenRules.find((rule) => termMatches(rule, candidate.company ?? ""));
    if (nameRule) return hit("employer_name", nameRule, "company", candidate.company ?? "");
  }
  if (employer.mode === "advanced" && employer.booleanQuery.trim() && evaluateEmployerQuery(employer.booleanQuery, candidate)) {
    return hit("employer_boolean", employer.booleanQuery, "employer", [candidate.employerId, candidate.company, candidate.employerUrl].filter(Boolean).join(" | "));
  }
  const fields = {
    title: candidate.title,
    company: candidate.company,
    address: candidate.address,
    responsibilitySnippet: candidate.responsibilitySnippet,
    requirementSnippet: candidate.requirementSnippet,
    sourcePageUrl: candidate.sourcePageUrl,
    descriptionText: candidate.descriptionText,
    semanticFacts: candidate.semanticFacts?.join(" | ") ?? null,
  };
  for (const rule of settings.unwantedKeywordRules) {
    const entry = Object.entries(fields).find(([, value]) => termMatches(rule, value ?? ""));
    if (entry) return hit("keyword", rule, entry[0], entry[1] ?? "");
  }
  return null;
}

function evaluateEmployerQuery(query: string, candidate: RuntimeHhQueueCandidate): boolean {
  const tokens = query.match(/"[^"]*"|\(|\)|[^\s()]+/g) ?? [];
  let cursor = 0;
  const peek = () => tokens[cursor]?.toUpperCase();
  const atom = (): boolean => {
    if (peek() === "NOT") { cursor += 1; return !atom(); }
    if (peek() === "(") { cursor += 1; const value = or(); if (peek() !== ")") throw new Error("unclosed"); cursor += 1; return value; }
    const token = tokens[cursor++];
    if (!token || ["AND", "OR", ")"].includes(token.toUpperCase())) throw new Error("operand");
    const id = employerId(token);
    return id ? id === candidate.employerId : termMatches(token, candidate.company ?? "");
  };
  const and = (): boolean => {
    let value = atom();
    while (peek() === "AND") { cursor += 1; const next = atom(); value = value && next; }
    return value;
  };
  const or = (): boolean => {
    let value = and();
    while (peek() === "OR") { cursor += 1; const next = and(); value = value || next; }
    return value;
  };
  try { const value = or(); return cursor === tokens.length && value; } catch { return false; }
}

function employerId(rule: string): string | null {
  const value = rule.replace(/^"|"$/g, "");
  if (/^\d+$/.test(value)) return value;
  return extractHhEmployerId(value);
}

function termMatches(rule: string, value: string): boolean {
  const needle = normalize(rule.replace(/^"|"$/g, ""));
  const haystack = normalize(value);
  if (!needle || !haystack || !isUsableFilterNeedle(needle)) return false;
  const pattern = needle.split("*").map(escape).join(".*");
  return new RegExp(`(^|\\s)${pattern}(?=\\s|$)`, "u").test(haystack);
}

function isUsableFilterNeedle(needle: string): boolean {
  const significant = needle.replace(/\*/g, "").replace(/\s+/g, "");
  if (!significant) return false;
  if (needle.includes("*") && significant.length < 2) return false;
  return true;
}

function normalize(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/\u0451/g, "\u0435").replace(/[^\p{L}\p{N}*]+/gu, " ").trim().replace(/\s+/g, " ");
}

function escape(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hit(ruleKind: HhFilterMatch["ruleKind"], rule: string, matchedField: string, evidence: string): HhFilterMatch {
  return { ruleKind, rule, matchedField, evidence: normalize(evidence) };
}
