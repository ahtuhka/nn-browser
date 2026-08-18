import type { HhNativeTestObservation } from "../../adapters/hh/page-recognition/response-fill/readHhNativeTest";
import type { RuntimeState } from "../state/RuntimeState";
import { formatVacancyForAiPrompt } from "../hh-ai-stages/vacancyText";

export function buildNativeTestAnswerSheet(state: RuntimeState, observation: HhNativeTestObservation): string {
  return [
    "КОНТЕКСТ КАНДИДАТА",
    formatCandidateProfile(state),
    "",
    "ВАКАНСИЯ",
    formatVacancyForAiPrompt(state.currentVacancy),
    "",
    "ГОТОВОЕ СОПРОВОДИТЕЛЬНОЕ ПИСЬМО",
    state.coverLetterText?.trim() || "unknown",
    "",
    "NATIVE_TEST_ANSWER_SHEET",
    `testRequired: ${observation.testRequired}`,
    ...(observation.instructions ?? []).map((instruction) => `instruction: ${instruction}`),
    ...observation.questions.map(formatQuestion),
  ].join("\n");
}

function formatCandidateProfile(state: RuntimeState): string {
  const p = state.sessionSnapshot?.candidateProfile;
  const resumes = state.sessionSnapshot?.resumePolicySnapshot?.selectedResumes ?? [];
  const confirmedFacts = (state.sessionSnapshot?.confirmedCandidateFacts ?? []).map((fact) => `confirmedFact: ${fact.question} — ${fact.answer}`);
  return [
    p?.searchStrategy ? `searchStrategy: ${p.searchStrategy}` : "",
    p?.marketOffer ? `marketOffer: ${p.marketOffer}` : "",
    p?.desiredPrice ? `desiredPrice: ${p.desiredPrice}` : "",
    p?.stopFactors ? `stopFactors: ${p.stopFactors}` : "",
    p?.contacts ? `contacts: ${p.contacts}` : "",
    ...confirmedFacts,
    resumes.length ? `selectedResumes: ${resumes.map((resume) => `${resume.id}=${resume.title}`).join("; ")}` : "",
    state.stage2SelectedResumeId ? `fixedResumeId: ${state.stage2SelectedResumeId}` : "",
  ].filter(Boolean).join("\n") || "unknown";
}

function formatQuestion(question: HhNativeTestObservation["questions"][number]): string {
  return [
    "",
    `${question.questionKey}`,
    `required: ${question.required}`,
    `answerType: ${answerType(question.fieldType)}`,
    `question: ${question.questionText}`,
    ...question.options.map((option) => `${option.optionKey}: ${option.label}${option.requiresLinkedText ? " [requires_free_text]" : ""}`),
  ].join("\n");
}

function answerType(fieldType: HhNativeTestObservation["questions"][number]["fieldType"]): "text" | "single_choice" | "multi_choice" {
  if (fieldType === "radio" || fieldType === "select") return "single_choice";
  if (fieldType === "checkbox") return "multi_choice";
  return "text";
}
