import { describe, expect, it } from "vitest";
import { createInitialRuntimeState, type RuntimeState } from "../runtime/state/RuntimeState";
import type { HhNativeTestObservation } from "../adapters/hh/page-recognition/response-fill/readHhNativeTest";
import { renderHhAiRoutePrompt, renderHhNativeTestAnswerPrompt } from "../runtime/hh-ai-stages/renderHhAiStagePrompt";

describe("renderHhAiRoutePrompt", () => {
  it("includes candidate contacts in the Stage 1 candidate profile snippet", async () => {
    const state: RuntimeState = {
      ...createInitialRuntimeState("session_stage1_contacts"),
      sessionSnapshot: {
        sessionSnapshotId: "snapshot_stage1_contacts",
        sessionId: "session_stage1_contacts",
        mode: "collect_plus_process_plus_respond",
        sessionPlan: {
          planId: "plan_stage1_contacts",
          name: "Stage 1 contacts plan",
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
          launchKind: "planned_sources",
          sources: [],
          validationSummary: {},
          sourceStats: {},
        },
        candidateProfile: {
          candidateProfileId: "candidate_stage1_contacts",
          searchStrategy: "Find sales leadership roles.",
          marketOffer: "B2B sales leadership and GTM automation.",
          desiredPrice: "From 5000 USD.",
          stopFactors: "No gambling.",
          contacts: "telegram @candidate, email candidate@example.com",
          coverLetterStylePreferences: null,
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
        confirmedCandidateFacts: [
          { schemaVersion: 2, factId: "salary", scope: "candidate_owner", question: "Ожидаемый доход", answer: "200 000 ₽ на руки", provenance: { authoredBy: "candidate", stability: "stable", confirmedAt: "2026-01-01T00:00:00.000Z" }, updatedAt: "2026-01-01T00:00:00.000Z" },
          { schemaVersion: 2, factId: "health", scope: "candidate_owner", question: "Состояние здоровья", answer: "SENSITIVE_HEALTH_MARKER", provenance: { authoredBy: "candidate", stability: "stable", confirmedAt: "2026-01-01T00:00:00.000Z" }, updatedAt: "2026-01-01T00:00:00.000Z" },
        ],
        createdAt: "2026-01-01T00:00:00.000Z",
        sourceOfTruthEventSeq: 1,
        aiDataTransferConsentAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
      },
    };

    const prompt = await renderHhAiRoutePrompt(state);

    expect(prompt.disabledReason).toBeUndefined();
    expect(prompt.text).toContain("contacts: telegram @candidate, email candidate@example.com");
    expect(prompt.text).toContain("confirmedFact: Ожидаемый доход — 200 000 ₽ на руки");
    expect(prompt.text).toContain("confirmedFact: Состояние здоровья — SENSITIVE_HEALTH_MARKER");
  });

  it("includes parsed company facts without changing the vacancy-only machine contract", async () => {
    const state: RuntimeState = {
      ...createInitialRuntimeState("session_stage1_company"),
      currentVacancy: { vacancyId: "123", sourceId: "source", url: "https://hh.ru/vacancy/123", title: "Sales", company: "Acme", employerId: "9", descriptionText: "B2B sales", observedAt: "2026-01-01T00:00:00.000Z" },
      currentCompanyContext: {
        vacancyId: "123",
        status: "ready",
        employer: {
          schemaVersion: 2,
          observationName: "candidate_crm_observed",
          surface: "employer",
          status: "ready",
          completeness: "complete",
          observedAt: "2026-01-01T00:00:01.000Z",
          url: "https://hh.ru/employer/9",
          diagnostics: [],
          employerId: "9",
          name: "Acme",
          descriptionText: "Строим платёжную платформу для малого бизнеса.",
          detailsText: "ООО «Акме»",
          siteUrl: "https://acme.example/",
          logoUrl: null,
          address: "Москва",
          industries: "Финтех",
          category: "IT-компания",
          rating: "4.8",
          reviewCount: "120",
          recommendation: "92%",
          vacancyCount: 7,
          badges: ["Проверенный работодатель"],
        },
      },
    };

    const prompt = await renderHhAiRoutePrompt(state);

    expect(prompt.text).toContain("Описание: Строим платёжную платформу для малого бизнеса.");
    expect(prompt.text).toContain("Отрасли: Финтех");
    expect(prompt.text).toContain("Рейтинг: 4.8");
    expect(prompt.text).toContain("Машинные блоки PAY и FACTS, а также их EV по-прежнему заполняй только по тексту вакансии");
  });

  it("grounds native-test prompts in candidate contacts and confirmed facts", async () => {
    const state: RuntimeState = {
      ...createInitialRuntimeState("session_native_grounding"),
      currentVacancy: { vacancyId: "123", sourceId: "source", url: "https://hh.ru/vacancy/123", title: "Sales", company: "Company", descriptionText: "B2B sales", observedAt: "2026-01-01T00:00:00.000Z" },
      sessionSnapshot: {
        sessionSnapshotId: "snapshot_native_grounding",
        sessionId: "session_native_grounding",
        mode: "collect_plus_process_plus_respond",
        sessionPlan: { planId: "plan", name: "Plan", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", launchKind: "current_context", sources: [], validationSummary: {}, sourceStats: {} },
        candidateProfile: { candidateProfileId: "candidate", searchStrategy: "Sales", marketOffer: "B2B", desiredPrice: "200 000 ₽", stopFactors: "", contacts: "candidate@example.com", coverLetterStylePreferences: null, updatedAt: "2026-01-01T00:00:00.000Z" },
        confirmedCandidateFacts: [
          { schemaVersion: 2, factId: "english", scope: "candidate_owner", question: "Уровень английского", answer: "C1", provenance: { authoredBy: "candidate", stability: "stable", confirmedAt: "2026-01-01T00:00:00.000Z" }, updatedAt: "2026-01-01T00:00:00.000Z" },
          { schemaVersion: 2, factId: "family", scope: "candidate_owner", question: "Семейное положение", answer: "SENSITIVE_FAMILY_MARKER", provenance: { authoredBy: "candidate", stability: "stable", confirmedAt: "2026-01-01T00:00:00.000Z" }, updatedAt: "2026-01-01T00:00:00.000Z" },
        ],
        aiDataTransferConsentAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
        createdAt: "2026-01-01T00:00:00.000Z",
        sourceOfTruthEventSeq: 1,
      },
    };
    const observation = { testRequired: true, questions: [{ questionKey: "Q1", questionText: "Ваш английский?", fieldId: "english", fieldType: "text", required: true, options: [] }] } as unknown as HhNativeTestObservation;

    const prompt = await renderHhNativeTestAnswerPrompt(state, observation);

    expect(prompt.text).toContain("contacts: candidate@example.com");
    expect(prompt.text).toContain("confirmedFact: Уровень английского — C1");
    expect(prompt.text).toContain("confirmedFact: Семейное положение — SENSITIVE_FAMILY_MARKER");
  });
});
