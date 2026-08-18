import { describe, expect, it } from "vitest";
import type { GoogleFormsQuestion } from "../../adapters/google-forms/googleFormsPage";
import { parseQuestionnaireAutopilotPlan } from "./questionnaireAutopilotParser";

const questions: GoogleFormsQuestion[] = [
  { questionId: "1", entryId: "11", title: "Имя", description: null, type: "short_text", required: true, options: [] },
  { questionId: "2", entryId: "22", title: "Формат", description: null, type: "single_choice", required: true, options: ["Удалённо", "Офис"] },
  { questionId: "3", entryId: null, title: "Резюме", description: null, type: "file_upload", required: true, options: [] },
];

describe("questionnaire autopilot answer boundary", () => {
  it("accepts only a complete plan bound to known questions and options", () => {
    const result = parseQuestionnaireAutopilotPlan(JSON.stringify({
      schemaVersion: 1,
      analysisKind: "candidate_crm_questionnaire_autopilot",
      taskId: "task-1",
      answers: [
        { questionId: "1", answerType: "text", text: "Иван Иванов" },
        { questionId: "2", answerType: "single_choice", option: "Удалённо" },
      ],
      needsUser: [],
    }), "task-1", questions);
    expect(result.answers).toHaveLength(2);
    expect(result.needsUser).toEqual([]);
  });

  it("keeps only evidence references from the exact candidate allowlist", () => {
    const result = parseQuestionnaireAutopilotPlan(JSON.stringify({
      schemaVersion: 1,
      analysisKind: "candidate_crm_questionnaire_autopilot",
      taskId: "task-1",
      answers: [
        { questionId: "1", answerType: "text", text: "Иван Иванов", factRefs: ["candidate:profile:full_name"] },
        { questionId: "2", answerType: "single_choice", option: "Удалённо", factRefs: [] },
      ],
      needsUser: [],
    }), "task-1", questions, {}, new Set(["candidate:profile:full_name"]));

    expect(result.factRefsByQuestionId).toEqual({ "1": ["candidate:profile:full_name"], "2": [] });
  });

  it("rejects an answer that cites evidence outside the candidate allowlist", () => {
    expect(() => parseQuestionnaireAutopilotPlan(JSON.stringify({
      schemaVersion: 1,
      analysisKind: "candidate_crm_questionnaire_autopilot",
      taskId: "task-1",
      answers: [
        { questionId: "1", answerType: "text", text: "Иван Иванов", factRefs: ["invented:fact"] },
        { questionId: "2", answerType: "single_choice", option: "Удалённо" },
      ],
      needsUser: [],
    }), "task-1", questions, {}, new Set(["candidate:profile:full_name"]))).toThrow("candidate_crm_questionnaire_ai_response_invalid");
  });

  it("never turns a form-level approval into the first real field answer", () => {
    const result = parseQuestionnaireAutopilotPlan(JSON.stringify({
      schemaVersion: 1,
      analysisKind: "candidate_crm_questionnaire_autopilot",
      taskId: "task-1",
      answers: [
        { questionId: "1", answerType: "text", text: "Иван Иванов" },
        { questionId: "2", answerType: "single_choice", option: "Удалённо" },
      ],
      needsUser: [],
    }), "task-1", questions, { __form_risk_confirmation__: "Подтверждаю решение и отправку" });

    expect(result.answers[0]).toEqual({ questionId: "1", answerType: "text", text: "Иван Иванов" });
  });

  it("rejects an invented choice", () => {
    expect(() => parseQuestionnaireAutopilotPlan(JSON.stringify({
      schemaVersion: 1,
      analysisKind: "candidate_crm_questionnaire_autopilot",
      taskId: "task-1",
      answers: [
        { questionId: "1", answerType: "text", text: "Иван Иванов" },
        { questionId: "2", answerType: "single_choice", option: "Гибрид" },
      ],
      needsUser: [],
    }), "task-1", questions)).toThrow("candidate_crm_questionnaire_ai_response_invalid");
  });

  it("lets an explicit clarification override the model's tentative answer", () => {
    const result = parseQuestionnaireAutopilotPlan(JSON.stringify({
      schemaVersion: 1,
      analysisKind: "candidate_crm_questionnaire_autopilot",
      taskId: "task-1",
      answers: [
        { questionId: "1", answerType: "text", text: "Иван Иванов" },
        { questionId: "2", answerType: "single_choice", option: "Удалённо" },
      ],
      needsUser: [
        { questionId: "1", prompt: "Как вас зовут?", reason: "missing_fact" },
      ],
    }), "task-1", questions);
    expect(result.answers.map((answer) => answer.questionId)).toEqual(["2"]);
    expect(result.needsUser).toHaveLength(1);
  });

  it("turns a model meta-answer into a user clarification instead of form text", () => {
    const result = parseQuestionnaireAutopilotPlan(JSON.stringify({
      schemaVersion: 1,
      analysisKind: "candidate_crm_questionnaire_autopilot",
      taskId: "task-1",
      answers: [
        { questionId: "1", answerType: "text", text: "Вот тут нужно уточнить у пользователя" },
        { questionId: "2", answerType: "single_choice", option: "Удалённо" },
      ],
      needsUser: [],
    }), "task-1", questions);

    expect(result.answers.map((answer) => answer.questionId)).toEqual(["2"]);
    expect(result.needsUser).toEqual([{ questionId: "1", prompt: "Уточните ответ на «Имя»", reason: "missing_fact" }]);
  });

  it.each([
    "Как ИИ, я не могу ответить на этот вопрос",
    "Информация не указана в профиле кандидата",
    "I do not know",
    "Not specified",
    "Need candidate input",
    "TBD",
  ])("never accepts model refusal or missing-data prose as a form answer: %s", (unsafeText) => {
    const result = parseQuestionnaireAutopilotPlan(JSON.stringify({
      schemaVersion: 1,
      analysisKind: "candidate_crm_questionnaire_autopilot",
      taskId: "task-1",
      answers: [
        { questionId: "1", answerType: "text", text: unsafeText },
        { questionId: "2", answerType: "single_choice", option: "Удалённо" },
      ],
      needsUser: [],
    }), "task-1", questions);

    expect(result.answers.map((answer) => answer.questionId)).toEqual(["2"]);
    expect(result.needsUser).toEqual([{ questionId: "1", prompt: "Уточните ответ на «Имя»", reason: "missing_fact" }]);
  });

  it("treats a saved user clarification as authoritative over a conflicting model answer", () => {
    const result = parseQuestionnaireAutopilotPlan(JSON.stringify({
      schemaVersion: 1,
      analysisKind: "candidate_crm_questionnaire_autopilot",
      taskId: "task-1",
      answers: [
        { questionId: "1", answerType: "text", text: "Ответ модели" },
        { questionId: "2", answerType: "single_choice", option: "Удалённо" },
      ],
      needsUser: [],
    }), "task-1", questions, { "1": "Точный ответ пользователя", "2": "Офис" });

    expect(result.answers).toEqual([
      { questionId: "1", answerType: "text", text: "Точный ответ пользователя" },
      { questionId: "2", answerType: "single_choice", option: "Офис" },
    ]);
    expect(result.needsUser).toEqual([]);
  });

  it("does not guess when a saved clarification does not exactly match a choice", () => {
    const result = parseQuestionnaireAutopilotPlan(JSON.stringify({
      schemaVersion: 1,
      analysisKind: "candidate_crm_questionnaire_autopilot",
      taskId: "task-1",
      answers: [
        { questionId: "1", answerType: "text", text: "Иван Иванов" },
        { questionId: "2", answerType: "single_choice", option: "Удалённо" },
      ],
      needsUser: [],
    }), "task-1", questions, { "2": "Гибрид" });

    expect(result.answers.map((answer) => answer.questionId)).toEqual(["1"]);
    expect(result.needsUser).toEqual([{ questionId: "2", prompt: "Выберите точный вариант для «Формат»: Удалённо · Офис", reason: "missing_fact" }]);
  });

  it("does not validate or require a model answer for a user-locked question", () => {
    const result = parseQuestionnaireAutopilotPlan(JSON.stringify({
      schemaVersion: 1,
      analysisKind: "candidate_crm_questionnaire_autopilot",
      taskId: "task-1",
      answers: [
        { questionId: "2", answerType: "single_choice", option: "Invented by model" },
      ],
      needsUser: [],
    }), "task-1", questions, { "1": "Иван", "2": "Офис" });

    expect(result.answers).toEqual([
      { questionId: "1", answerType: "text", text: "Иван" },
      { questionId: "2", answerType: "single_choice", option: "Офис" },
    ]);
    expect(result.needsUser).toEqual([]);
  });

  it("rejects a textual clarification for a file upload because it cannot satisfy the control", () => {
    expect(() => parseQuestionnaireAutopilotPlan(JSON.stringify({
      schemaVersion: 1,
      analysisKind: "candidate_crm_questionnaire_autopilot",
      taskId: "task-1",
      answers: [
        { questionId: "1", answerType: "text", text: "Иван Иванов" },
        { questionId: "2", answerType: "single_choice", option: "Удалённо" },
      ],
      needsUser: [{ questionId: "3", prompt: "Какой файл загрузить?", reason: "missing_fact" }],
    }), "task-1", questions)).toThrow("candidate_crm_questionnaire_ai_response_invalid");
  });
});
