import { describe, expect, it } from "vitest";
import type { HhNativeTestObservation } from "../../adapters/hh/page-recognition/response-fill/readHhNativeTest";
import { resolveNativeTestAnswerPlan } from "./resolveNativeTestAnswerPlan";

const observation = {
  support: "supported",
  questions: [
    { questionKey: "Q1", questionText: "Комментарий", fieldId: "comment", fieldType: "text", required: true, options: [] },
    { questionKey: "Q2", questionText: "Другое", fieldId: "choice", fieldType: "radio", required: false, options: [{ optionId: "other", optionKey: "A", label: "Другое", requiresLinkedText: true, linkedFieldId: "other_text" }] },
  ],
} as unknown as HhNativeTestObservation;

describe("native HH test answer safety", () => {
  it("does not turn a model request for clarification into a text answer", () => {
    expect(resolveNativeTestAnswerPlan({
      sessionId: "session",
      vacancyId: "123",
      observation,
      answers: [{ questionKey: "Q1", answerType: "text", text: "Здесь нужно уточнить у пользователя" }],
      acceptedAt: "2026-07-14T12:00:00.000Z",
    })).toEqual({ accepted: false, reason: "native_test_model_clarification_placeholder" });
  });

  it("applies the same guard to linked free text", () => {
    expect(resolveNativeTestAnswerPlan({
      sessionId: "session",
      vacancyId: "123",
      observation: { ...observation, questions: [observation.questions[1]!] },
      answers: [{ questionKey: "Q2", answerType: "single_choice", choice: "A", choiceText: { choice: "A", text: "Ask the candidate for this value" } }],
      acceptedAt: "2026-07-14T12:00:00.000Z",
    })).toEqual({ accepted: false, reason: "native_test_model_clarification_placeholder" });
  });

  it("rejects an invented factual answer that is not supported by candidate evidence", () => {
    expect(resolveNativeTestAnswerPlan({
      sessionId: "session",
      vacancyId: "123",
      observation: { ...observation, questions: [{ questionKey: "Q1", questionText: "Сколько лет опыта с SAP?", fieldId: "sap", fieldType: "text", required: true, options: [] }] },
      answers: [{ questionKey: "Q1", answerType: "text", text: "12 лет" }],
      candidateEvidence: [{ evidenceId: "sap", text: "Опыт с SAP: 3 года" }],
      acceptedAt: "2026-07-14T12:00:00.000Z",
    })).toEqual({ accepted: false, reason: "native_test_answer_missing_candidate_fact" });
  });

  it("never lets AI decide a background check or another high-stakes test answer", () => {
    expect(resolveNativeTestAnswerPlan({
      sessionId: "session",
      vacancyId: "123",
      observation: { ...observation, questions: [{ questionKey: "Q1", questionText: "Согласны пройти background check?", fieldId: "check", fieldType: "radio", required: true, options: [{ optionId: "yes", optionKey: "A", label: "Да", requiresLinkedText: false, linkedFieldId: null }] }] },
      answers: [{ questionKey: "Q1", answerType: "single_choice", choice: "A" }],
      candidateEvidence: [{ evidenceId: "check", text: "Согласие на background check: да" }],
      acceptedAt: "2026-07-14T12:00:00.000Z",
    })).toEqual({ accepted: false, reason: "native_test_high_stakes_requires_human" });
  });
});
