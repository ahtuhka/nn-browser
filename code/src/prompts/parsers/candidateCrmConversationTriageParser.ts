import type { CandidateCrmActionKind } from "../../domain/candidate-crm/CandidateCrmSnapshot";

const ACTION_KINDS = new Set<CandidateCrmActionKind>(["reply_to_human", "reply_to_bot", "complete_questionnaire", "complete_test", "schedule_interview", "attend_interview", "provide_documents", "review_offer", "follow_up", "none", "unknown"]);
const URGENCIES = new Set(["now", "today", "soon", "no_deadline"]);
const PERSONALIZATION = new Set(["personalized", "templated", "unclear"]);
const INTENTS = new Set(["explicit_next_step", "soft_interest", "templated_contact", "rejection", "unclear"]);
const CONFIDENCE = new Set(["high", "medium", "low"]);

export type CandidateCrmConversationTriage = {
  schemaVersion: 1;
  analysisKind: "crm_conversation_triage";
  subjectRef: string;
  decision: {
    actionKind: CandidateCrmActionKind;
    urgency: "now" | "today" | "soon" | "no_deadline";
    deadline: string | null;
    personalization: "personalized" | "templated" | "unclear";
    recruiterIntent: "explicit_next_step" | "soft_interest" | "templated_contact" | "rejection" | "unclear";
    confidence: "high" | "medium" | "low";
  };
  evidenceRefs: string[];
  presentation: { headline: string; summary: string; suggestedAction: string };
};

export function parseCandidateCrmConversationTriage(text: string, expectedSubjectRef: string, allowedEvidenceRefs: ReadonlySet<string>): CandidateCrmConversationTriage {
  try {
    const root = exactObject(JSON.parse(stripFence(text)) as unknown, ["schemaVersion", "analysisKind", "subjectRef", "decision", "evidenceRefs", "presentation"]);
    const decision = exactObject(root.decision, ["actionKind", "urgency", "deadline", "personalization", "recruiterIntent", "confidence"]);
    const presentation = exactObject(root.presentation, ["headline", "summary", "suggestedAction"]);
    const evidenceRefs = stringArray(root.evidenceRefs, 100);
    if (root.schemaVersion !== 1 || root.analysisKind !== "crm_conversation_triage" || root.subjectRef !== expectedSubjectRef) throw new Error();
    if (!ACTION_KINDS.has(rootString(decision.actionKind) as CandidateCrmActionKind)
      || !URGENCIES.has(rootString(decision.urgency))
      || !PERSONALIZATION.has(rootString(decision.personalization))
      || !INTENTS.has(rootString(decision.recruiterIntent))
      || !CONFIDENCE.has(rootString(decision.confidence))) throw new Error();
    if (decision.deadline !== null && !validTimestamp(decision.deadline)) throw new Error();
    if (!evidenceRefs.length || evidenceRefs.some((ref) => !allowedEvidenceRefs.has(ref))) throw new Error();
    const result: CandidateCrmConversationTriage = {
      schemaVersion: 1,
      analysisKind: "crm_conversation_triage",
      subjectRef: expectedSubjectRef,
      decision: {
        actionKind: decision.actionKind as CandidateCrmActionKind,
        urgency: decision.urgency as CandidateCrmConversationTriage["decision"]["urgency"],
        deadline: decision.deadline as string | null,
        personalization: decision.personalization as CandidateCrmConversationTriage["decision"]["personalization"],
        recruiterIntent: decision.recruiterIntent as CandidateCrmConversationTriage["decision"]["recruiterIntent"],
        confidence: decision.confidence as CandidateCrmConversationTriage["decision"]["confidence"],
      },
      evidenceRefs,
      presentation: {
        headline: boundedText(presentation.headline, 200),
        summary: boundedText(presentation.summary, 2_000),
        suggestedAction: boundedText(presentation.suggestedAction, 1_000),
      },
    };
    return result;
  } catch {
    throw new Error("candidate_crm_ai_response_invalid");
  }
}

function stripFence(value: string): string {
  const trimmed = value.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(trimmed);
  return match?.[1] ?? trimmed;
}

function exactObject(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
  const result = value as Record<string, unknown>;
  const actual = Object.keys(result).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) throw new Error();
  return result;
}

function rootString(value: unknown): string { if (typeof value !== "string") throw new Error(); return value; }
function boundedText(value: unknown, max: number): string { const result = rootString(value).trim(); if (!result || result.length > max) throw new Error(); return result; }
function stringArray(value: unknown, max: number): string[] { if (!Array.isArray(value) || value.length > max || value.some((item) => typeof item !== "string" || !item)) throw new Error(); return value as string[]; }
function validTimestamp(value: unknown): value is string { return typeof value === "string" && value.length <= 80 && Number.isFinite(Date.parse(value)); }
