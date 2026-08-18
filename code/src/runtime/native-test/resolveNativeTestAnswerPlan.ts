import type { HhResolvedNativeTestAnswer } from "../../adapters/hh/contracts/HhCommandPayload";
import type { HhNativeTestObservation, HhNativeTestQuestion } from "../../adapters/hh/page-recognition/response-fill/readHhNativeTest";
import type { ParsedNativeTestAnswer } from "../../prompts/parsers/nativeTestAnswerParser";
import { isModelClarificationPlaceholder } from "../../prompts/parsers/modelMetaAnswer";
import { classifyCandidateCrmQuestionnaireAnswerGroundingRisk, classifyCandidateCrmQuestionnaireRisk, type CandidateCrmCandidateEvidence } from "../../domain/candidate-crm/classifyCandidateCrmAutopilotRisk";
import type { NativeTestAnswerPlan } from "./NativeTestRuntimeState";

export type NativeTestAnswerPlanResolution =
  | { accepted: true; plan: NativeTestAnswerPlan }
  | { accepted: false; reason: string };

export function resolveNativeTestAnswerPlan(input: {
  sessionId: string;
  vacancyId: string;
  observation: HhNativeTestObservation;
  answers: ParsedNativeTestAnswer[];
  candidateEvidence?: readonly CandidateCrmCandidateEvidence[];
  acceptedAt: string;
}): NativeTestAnswerPlanResolution {
  if (input.observation.support !== "supported") return { accepted: false, reason: "native_test_observation_not_supported" };
  const questionRisk = classifyNativeTestQuestionRisk(input.observation);
  if (questionRisk) return { accepted: false, reason: questionRisk };
  const byQuestion = new Map(input.observation.questions.map((question) => [question.questionKey, question]));
  const duplicate = findDuplicate(input.answers.map((answer) => answer.questionKey));
  if (duplicate) return { accepted: false, reason: "native_test_question_duplicated" };
  const resolved: HhResolvedNativeTestAnswer[] = [];
  const answeredQuestionKeys: string[] = [];
  for (const answer of input.answers) {
    const question = byQuestion.get(answer.questionKey);
    if (!question) return { accepted: false, reason: "native_test_question_key_not_allowed" };
    const item = resolveAnswer(question, answer);
    if (!item.accepted) return item;
    const evidence = input.candidateEvidence ?? [];
    const groundingRisk = classifyCandidateCrmQuestionnaireAnswerGroundingRisk(
      { title: question.questionText },
      answerValues(question, answer),
      evidence.map((item) => item.evidenceId),
      evidence,
    );
    if (groundingRisk) return { accepted: false, reason: "native_test_answer_missing_candidate_fact" };
    resolved.push(item.answer);
    answeredQuestionKeys.push(question.questionKey);
  }
  const missingRequired = input.observation.questions.filter((question) => question.required === true && !answeredQuestionKeys.includes(question.questionKey));
  if (missingRequired.length) return { accepted: false, reason: "native_test_required_answer_missing" };
  const optionalSkippedQuestionKeys = input.observation.questions
    .filter((question) => question.required !== true && !answeredQuestionKeys.includes(question.questionKey))
    .map((question) => question.questionKey);
  return {
    accepted: true,
    plan: {
      acceptedAnswerSetId: `native_test_answers_${input.sessionId}_${input.vacancyId}_${Date.parse(input.acceptedAt) || 0}`,
      answers: resolved,
      answeredQuestionKeys,
      optionalSkippedQuestionKeys,
    },
  };
}

export function classifyNativeTestQuestionRisk(observation: HhNativeTestObservation): "native_test_high_stakes_requires_human" | null {
  const questionnaireRisk = classifyCandidateCrmQuestionnaireRisk(null, observation.questions.map((question) => ({
    questionId: question.questionKey,
    title: question.questionText,
    type: question.fieldType === "checkbox" ? "multi_choice" : question.fieldType === "radio" || question.fieldType === "select" ? "single_choice" : "text",
    options: question.options.map((option) => option.label),
  })), {}, observation.instructions ?? []);
  return questionnaireRisk.manualQuestionIds.length || questionnaireRisk.clarifications.length ? "native_test_high_stakes_requires_human" : null;
}

function answerValues(question: HhNativeTestQuestion, answer: ParsedNativeTestAnswer): string[] {
  if (answer.answerType === "text") return [answer.text.trim()];
  const linked = answer.choiceText?.text.trim();
  if (answer.answerType === "single_choice") return [question.options.find((option) => option.optionKey === answer.choice)?.label ?? answer.choice, ...(linked ? [linked] : [])];
  return [...answer.choices.map((choice) => question.options.find((option) => option.optionKey === choice)?.label ?? choice), ...(linked ? [linked] : [])];
}

function resolveAnswer(question: HhNativeTestQuestion, answer: ParsedNativeTestAnswer): { accepted: true; answer: HhResolvedNativeTestAnswer } | { accepted: false; reason: string } {
  if (answer.answerType === "text") {
    if (!["text", "textarea"].includes(question.fieldType)) return { accepted: false, reason: "native_test_answer_type_mismatch" };
    const exactText = answer.text.trim();
    if (!exactText) return { accepted: false, reason: "native_test_text_answer_missing" };
    if (isModelClarificationPlaceholder(exactText)) return { accepted: false, reason: "native_test_model_clarification_placeholder" };
    return { accepted: true, answer: { fieldId: question.fieldId, answerType: "text", exactText } };
  }
  if (answer.answerType === "single_choice") {
    if (!["radio", "select"].includes(question.fieldType)) return { accepted: false, reason: "native_test_answer_type_mismatch" };
    const option = optionByKey(question, answer.choice);
    if (!option) return { accepted: false, reason: "native_test_choice_not_allowed" };
    const linkedText = linkedTextFor(question, answer.choiceText);
    if (linkedText.accepted === false) return linkedText;
    if (option.requiresLinkedText && !linkedText.value) return { accepted: false, reason: "native_test_linked_text_missing" };
    return { accepted: true, answer: { fieldId: question.fieldId, answerType: "single_choice", optionId: option.optionId, ...(linkedText.value ? { linkedText: linkedText.value } : {}) } };
  }
  if (question.fieldType !== "checkbox") return { accepted: false, reason: "native_test_answer_type_mismatch" };
  const options = answer.choices.map((choice) => optionByKey(question, choice));
  if (options.some((option) => !option)) return { accepted: false, reason: "native_test_choice_not_allowed" };
  const linkedRequired = options.find((option) => option?.requiresLinkedText);
  const linkedText = linkedTextFor(question, answer.choiceText);
  if (linkedText.accepted === false) return linkedText;
  if (linkedRequired && !linkedText.value) return { accepted: false, reason: "native_test_linked_text_missing" };
  return {
    accepted: true,
    answer: {
      fieldId: question.fieldId,
      answerType: "multi_choice",
      optionIds: options.map((option) => option!.optionId),
      ...(linkedText.value ? { linkedText: linkedText.value } : {}),
    },
  };
}

function optionByKey(question: HhNativeTestQuestion, key: string) {
  return question.options.find((option) => option.optionKey === key);
}

function linkedTextFor(question: HhNativeTestQuestion, choiceText?: { choice: string; text: string }): { accepted: true; value?: { fieldId: string; exactText: string } } | { accepted: false; reason: string } {
  if (!choiceText) return { accepted: true };
  const option = optionByKey(question, choiceText.choice);
  if (!option) return { accepted: false, reason: "native_test_choice_text_choice_not_allowed" };
  if (!option.requiresLinkedText || !option.linkedFieldId) return { accepted: false, reason: "native_test_choice_text_not_expected" };
  const exactText = choiceText.text.trim();
  if (!exactText) return { accepted: false, reason: "native_test_linked_text_missing" };
  if (isModelClarificationPlaceholder(exactText)) return { accepted: false, reason: "native_test_model_clarification_placeholder" };
  return { accepted: true, value: { fieldId: option.linkedFieldId, exactText } };
}

function findDuplicate(values: string[]): string | null {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) return value;
    seen.add(value);
  }
  return null;
}
