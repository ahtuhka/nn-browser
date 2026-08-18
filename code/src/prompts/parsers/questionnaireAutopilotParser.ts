import type { GoogleFormsAnswer, GoogleFormsQuestion } from "../../adapters/google-forms/googleFormsPage";
import { isModelClarificationPlaceholder, isModelMissingInformationPlaceholder, isModelSelfReferenceOrRefusal } from "./modelMetaAnswer";

export type QuestionnaireAutopilotClarification = {
  questionId: string;
  prompt: string;
  reason: "missing_fact";
};

export type QuestionnaireAutopilotPlan = {
  answers: GoogleFormsAnswer[];
  needsUser: QuestionnaireAutopilotClarification[];
  factRefsByQuestionId: Record<string, string[]>;
};

export function parseQuestionnaireAutopilotPlan(
  text: string,
  expectedTaskId: string,
  questions: readonly GoogleFormsQuestion[],
  userClarifications: Readonly<Record<string, string>> = {},
  allowedFactRefs: ReadonlySet<string> = new Set(),
): QuestionnaireAutopilotPlan {
  try {
    const root = exactObject(JSON.parse(stripFence(text)) as unknown, ["schemaVersion", "analysisKind", "taskId", "answers", "needsUser"]);
    if (root.schemaVersion !== 1 || root.analysisKind !== "candidate_crm_questionnaire_autopilot" || root.taskId !== expectedTaskId) throw new Error();
    if (!Array.isArray(root.answers) || !Array.isArray(root.needsUser) || root.answers.length > 500 || root.needsUser.length > 500) throw new Error();
    const byQuestion = new Map(questions.map((question) => [question.questionId, question]));
    const lockedQuestionIds = new Set(Object.entries(userClarifications).flatMap(([questionId, value]) => value.trim() && byQuestion.has(questionId) ? [questionId] : []));
    const answered = new Set<string>();
    const factRefsByQuestionId = new Map<string, string[]>();
    const implicitNeedsUser: QuestionnaireAutopilotClarification[] = [];
    const answers = root.answers.map((raw): GoogleFormsAnswer | null => {
      const value = object(raw);
      const questionId = boundedText(value.questionId, 512);
      const question = byQuestion.get(questionId);
      if (!question || answered.has(questionId) || question.type === "file_upload" || question.type === "unsupported") throw new Error();
      answered.add(questionId);
      factRefsByQuestionId.set(questionId, parseFactRefs(value.factRefs, allowedFactRefs));
      if (lockedQuestionIds.has(questionId)) return null;
      if (value.answerType === "text") {
        exactAnswerKeys(value, ["questionId", "answerType", "text"]);
        if (question.type !== "short_text" && question.type !== "paragraph") throw new Error();
        const text = boundedText(value.text, 100_000);
        if (isModelClarificationPlaceholder(text) || isModelSelfReferenceOrRefusal(text) || isModelMissingInformationPlaceholder(text)) {
          implicitNeedsUser.push({ questionId, prompt: `Уточните ответ на «${question.title}»`, reason: "missing_fact" });
          return null;
        }
        return { questionId, answerType: "text", text };
      }
      if (value.answerType === "single_choice") {
        exactAnswerKeys(value, ["questionId", "answerType", "option"]);
        if (question.type !== "single_choice") throw new Error();
        const option = exactOption(value.option, question.options);
        return { questionId, answerType: "single_choice", option };
      }
      if (value.answerType === "multi_choice") {
        exactAnswerKeys(value, ["questionId", "answerType", "options"]);
        if (question.type !== "multi_choice" || !Array.isArray(value.options) || !value.options.length || value.options.length > question.options.length) throw new Error();
        const options = value.options.map((option) => exactOption(option, question.options));
        if (new Set(options).size !== options.length) throw new Error();
        return { questionId, answerType: "multi_choice", options };
      }
      throw new Error();
    });
    const needsClarification = new Set(implicitNeedsUser.map((item) => item.questionId));
    const needsUser = [...implicitNeedsUser, ...root.needsUser.map((raw): QuestionnaireAutopilotClarification | null => {
      const value = exactObject(raw, ["questionId", "prompt", "reason"]);
      const questionId = boundedText(value.questionId, 512);
      const question = byQuestion.get(questionId);
      if (lockedQuestionIds.has(questionId)) return null;
      if (!question || isManualQuestion(question) || needsClarification.has(questionId) || value.reason !== "missing_fact") throw new Error();
      needsClarification.add(questionId);
      return { questionId, prompt: boundedText(value.prompt, 1_000), reason: "missing_fact" };
    }).filter((item): item is QuestionnaireAutopilotClarification => item !== null)];
    const acceptedAnswers = answers.filter((answer): answer is GoogleFormsAnswer => answer !== null && !needsClarification.has(answer.questionId));
    if (questions.some((question) => !isManualQuestion(question) && !answered.has(question.questionId) && !lockedQuestionIds.has(question.questionId) && !needsClarification.has(question.questionId))) throw new Error();
    return applyUserClarifications({ answers: acceptedAnswers, needsUser, factRefsByQuestionId: Object.fromEntries(factRefsByQuestionId) }, questions, userClarifications);
  } catch {
    throw new Error("candidate_crm_questionnaire_ai_response_invalid");
  }
}

function applyUserClarifications(
  plan: QuestionnaireAutopilotPlan,
  questions: readonly GoogleFormsQuestion[],
  userClarifications: Readonly<Record<string, string>>,
): QuestionnaireAutopilotPlan {
  const answers = new Map(plan.answers.map((answer) => [answer.questionId, answer]));
  const needsUser = new Map(plan.needsUser.map((item) => [item.questionId, item]));
  const factRefsByQuestionId = new Map(Object.entries(plan.factRefsByQuestionId));
  const byQuestion = new Map(questions.map((question) => [question.questionId, question]));
  for (const [questionId, rawClarification] of Object.entries(userClarifications)) {
    const question = byQuestion.get(questionId);
    const clarification = rawClarification.trim();
    if (!question || isManualQuestion(question) || !clarification) continue;
    answers.delete(questionId);
    needsUser.delete(questionId);
    factRefsByQuestionId.delete(questionId);
    if (question.type === "short_text" || question.type === "paragraph") {
      answers.set(questionId, { questionId, answerType: "text", text: clarification });
      continue;
    }
    if (question.type === "single_choice") {
      if (question.options.includes(clarification)) answers.set(questionId, { questionId, answerType: "single_choice", option: clarification });
      else needsUser.set(questionId, exactChoiceClarification(question));
      continue;
    }
    if (question.type === "multi_choice") {
      const options = exactUserMultiChoice(clarification, question.options);
      if (options) answers.set(questionId, { questionId, answerType: "multi_choice", options });
      else needsUser.set(questionId, exactChoiceClarification(question));
    }
  }
  return {
    answers: questions.flatMap((question) => {
      const answer = answers.get(question.questionId);
      return answer ? [answer] : [];
    }),
    needsUser: questions.flatMap((question) => {
      const clarification = needsUser.get(question.questionId);
      return clarification ? [clarification] : [];
    }),
    factRefsByQuestionId: Object.fromEntries(questions.flatMap((question) => {
      const refs = factRefsByQuestionId.get(question.questionId);
      return refs && answers.has(question.questionId) ? [[question.questionId, refs] as const] : [];
    })),
  };
}

function parseFactRefs(value: unknown, allowed: ReadonlySet<string>): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20) throw new Error();
  const refs = value.map((item) => boundedText(item, 512));
  if (new Set(refs).size !== refs.length || refs.some((ref) => !allowed.has(ref))) throw new Error();
  return refs;
}

function exactAnswerKeys(value: Record<string, unknown>, keys: readonly string[]): void {
  exactKeys(value, value.factRefs === undefined ? keys : [...keys, "factRefs"]);
}

function exactChoiceClarification(question: GoogleFormsQuestion): QuestionnaireAutopilotClarification {
  return {
    questionId: question.questionId,
    prompt: `Выберите точный вариант для «${question.title}»: ${question.options.join(" · ")}`,
    reason: "missing_fact",
  };
}

function exactUserMultiChoice(value: string, allowed: readonly string[]): string[] | null {
  let candidates: unknown = value.includes("\n") ? value.split(/\r?\n/u).map((item) => item.trim()).filter(Boolean) : [value];
  if (value.startsWith("[")) {
    try { candidates = JSON.parse(value) as unknown; } catch { return null; }
  }
  if (!Array.isArray(candidates) || !candidates.length || candidates.some((item) => typeof item !== "string" || !allowed.includes(item))) return null;
  const options = candidates as string[];
  return new Set(options).size === options.length ? options : null;
}

function isManualQuestion(question: GoogleFormsQuestion): boolean {
  return question.type === "file_upload" || question.type === "unsupported";
}

function stripFence(value: string): string {
  const trimmed = value.trim();
  return /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(trimmed)?.[1] ?? trimmed;
}

function exactOption(value: unknown, allowed: readonly string[]): string {
  const option = boundedText(value, 10_000);
  if (!allowed.includes(option)) throw new Error();
  return option;
}

function exactObject(value: unknown, keys: readonly string[]): Record<string, unknown> {
  const result = object(value);
  exactKeys(result, keys);
  return result;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): void {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) throw new Error();
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
  return value as Record<string, unknown>;
}

function boundedText(value: unknown, max: number): string {
  if (typeof value !== "string") throw new Error();
  const result = value.trim();
  if (!result || result.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(result)) throw new Error();
  return result;
}
