import { describe, expect, it } from "vitest";
import { parseCandidateCrmReplyPlan } from "./candidateCrmReplyParser";

describe("Candidate CRM autopilot reply boundary", () => {
  it("accepts a reply bound to the exact task and incoming message", () => {
    expect(parseCandidateCrmReplyPlan(JSON.stringify({
      schemaVersion: 3,
      analysisKind: "candidate_crm_chat_reply",
      taskId: "chat_reply_1234567890abcdef12345678",
      replyToMessageId: "42",
      decision: "reply",
      text: "Здравствуйте! Да, готов обсудить детали. Когда вам удобно созвониться?",
      factRefs: ["profile:experience"],
    }), "chat_reply_1234567890abcdef12345678", "42", new Set(["profile:experience"]))).toMatchObject({ decision: "reply", replyToMessageId: "42", text: expect.stringContaining("готов обсудить"), factRefs: ["profile:experience"] });
  });

  it("accepts explicit no-reply and needs-user decisions without sendable text", () => {
    expect(parseCandidateCrmReplyPlan(JSON.stringify({
      schemaVersion: 3,
      analysisKind: "candidate_crm_chat_reply",
      taskId: "chat_reply_1234567890abcdef12345678",
      replyToMessageId: "42",
      decision: "no_reply",
      reasonCode: "recruiter_will_follow_up",
    }), "chat_reply_1234567890abcdef12345678", "42", new Set())).toMatchObject({ decision: "no_reply", reasonCode: "recruiter_will_follow_up" });
    expect(parseCandidateCrmReplyPlan(JSON.stringify({
      schemaVersion: 3,
      analysisKind: "candidate_crm_chat_reply",
      taskId: "chat_reply_1234567890abcdef12345678",
      replyToMessageId: "42",
      decision: "needs_user",
      reasonCode: "high_stakes_commitment",
      question: "Подтвердите, готовы ли вы принять предложенную дату выхода.",
    }), "chat_reply_1234567890abcdef12345678", "42", new Set())).toMatchObject({ decision: "needs_user", reasonCode: "high_stakes_commitment", question: expect.stringContaining("дату выхода") });
  });

  it("rejects mismatched identity, legacy schema, extra actions, and meta-text disguised as a reply", () => {
    expect(() => parseCandidateCrmReplyPlan(JSON.stringify({
      schemaVersion: 3,
      analysisKind: "candidate_crm_chat_reply",
      taskId: "another_task",
      replyToMessageId: "42",
      decision: "reply",
      text: "Ответ",
      factRefs: [],
    }), "chat_reply_1234567890abcdef12345678", "42", new Set())).toThrow("candidate_crm_reply_ai_response_invalid");
    expect(() => parseCandidateCrmReplyPlan(JSON.stringify({
      schemaVersion: 1,
      analysisKind: "candidate_crm_chat_reply",
      taskId: "chat_reply_1234567890abcdef12345678",
      replyToMessageId: "42",
      text: "Ответ",
    }), "chat_reply_1234567890abcdef12345678", "42", new Set())).toThrow("candidate_crm_reply_ai_response_invalid");
    expect(() => parseCandidateCrmReplyPlan(JSON.stringify({
      schemaVersion: 3,
      analysisKind: "candidate_crm_chat_reply",
      taskId: "chat_reply_1234567890abcdef12345678",
      replyToMessageId: "42",
      decision: "no_reply",
      reasonCode: "recruiter_will_follow_up",
      text: "Лишнее поле",
    }), "chat_reply_1234567890abcdef12345678", "42", new Set())).toThrow("candidate_crm_reply_ai_response_invalid");
    expect(() => parseCandidateCrmReplyPlan(JSON.stringify({
      schemaVersion: 3,
      analysisKind: "candidate_crm_chat_reply",
      taskId: "chat_reply_1234567890abcdef12345678",
      replyToMessageId: "42",
      decision: "reply",
      text: "Здесь нужно уточнить у пользователя",
      factRefs: [],
    }), "chat_reply_1234567890abcdef12345678", "42", new Set())).toThrow("candidate_crm_reply_ai_response_invalid");
    expect(() => parseCandidateCrmReplyPlan(JSON.stringify({
      schemaVersion: 3,
      analysisKind: "candidate_crm_chat_reply",
      taskId: "chat_reply_1234567890abcdef12345678",
      replyToMessageId: "42",
      decision: "reply",
      text: "Как ИИ, я не могу ответить на этот вопрос.",
      factRefs: [],
    }), "chat_reply_1234567890abcdef12345678", "42", new Set())).toThrow("candidate_crm_reply_ai_response_invalid");
  });

  it("rejects a fact reference that was not present in the bound candidate evidence", () => {
    expect(() => parseCandidateCrmReplyPlan(JSON.stringify({
      schemaVersion: 3,
      analysisKind: "candidate_crm_chat_reply",
      taskId: "chat_reply_1234567890abcdef12345678",
      replyToMessageId: "42",
      decision: "reply",
      text: "У меня есть опыт SAP.",
      factRefs: ["invented-fact"],
    }), "chat_reply_1234567890abcdef12345678", "42", new Set(["profile:experience"]))).toThrow("candidate_crm_reply_ai_response_invalid");
  });
});
