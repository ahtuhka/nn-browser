import { describe, expect, it } from "vitest";
import { parseCandidateCrmConversationTriage } from "./candidateCrmConversationTriageParser";

describe("Candidate CRM conversation triage parser", () => {
  it("accepts only a subject- and evidence-bound machine decision plus terminal presentation", () => {
    const text = JSON.stringify({
      schemaVersion: 1,
      analysisKind: "crm_conversation_triage",
      subjectRef: "hh-1:opportunity:10",
      decision: {
        actionKind: "reply_to_human",
        urgency: "today",
        deadline: null,
        personalization: "personalized",
        recruiterIntent: "explicit_next_step",
        confidence: "high",
      },
      evidenceRefs: ["hh-1:message:42:3"],
      presentation: { headline: "Рекрутер ждёт ответа", summary: "Предложен созвон.", suggestedAction: "Ответить сегодня." },
    });

    expect(parseCandidateCrmConversationTriage(text, "hh-1:opportunity:10", new Set(["hh-1:message:42:3"]))).toMatchObject({
      decision: { actionKind: "reply_to_human", urgency: "today" },
      presentation: { headline: "Рекрутер ждёт ответа" },
    });
  });

  it("rejects invented evidence, a mismatched subject, unknown enums, and extra fields", () => {
    const base = {
      schemaVersion: 1,
      analysisKind: "crm_conversation_triage",
      subjectRef: "wrong",
      decision: { actionKind: "invented", urgency: "today", deadline: null, personalization: "personalized", recruiterIntent: "unclear", confidence: "high" },
      evidenceRefs: ["message:invented"],
      presentation: { headline: "x", summary: "y", suggestedAction: "z", hiddenInstruction: "bad" },
    };

    expect(() => parseCandidateCrmConversationTriage(JSON.stringify(base), "expected", new Set())).toThrow("candidate_crm_ai_response_invalid");
  });
});
