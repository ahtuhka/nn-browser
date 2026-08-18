import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserHost } from "./browserHost";
import type { CandidateCrmStore } from "./candidateCrmStore";
import type { RuntimeSessionStore } from "../src/runtime/storage/RuntimeSessionStore";

const ai = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("./candidateCrmAi", () => ({ runCandidateCrmAi: ai.run }));

import { createFitContractCoordinator } from "./fitContractCoordinator";

const profile = {
  searchStrategy: "Только удалённая работа",
  marketOffer: "Системные B2B-продажи",
  desiredPrice: "от 200000 RUB на руки",
  stopFactors: "Без казино",
  contacts: "secret@example.test",
  coverLetterStylePreferences: null,
};

/* Компилятор просит у хранилища имена критериев прошлого контракта, чтобы
   модель переиспользовала их, а не заводила новую колонку под то же самое. */
function fakeStore(extra: Record<string, unknown> = {}) {
  return { readLatestFitContract: async () => null, ...extra };
}

describe("fit-contract coordinator", () => {
  beforeEach(() => ai.run.mockReset());

  it("uses three fresh bound attempts and returns the manual-editor failure", async () => {
    ai.run.mockImplementation(async (...args: unknown[]) => answer(
      Number(args[10]),
      { accepted: false, reason: "fit_contract_invalid", detail: "invalid_check" },
    ));
    const coordinator = createFitContractCoordinator({} as BrowserHost, fakeStore() as CandidateCrmStore);
    const result = await coordinator.compile({ candidateProfile: profile, aiConsentAccepted: true });

    expect(result).toMatchObject({
      accepted: false,
      reason: "fit_contract_compile_failed",
      diagnostics: [{ detail: "invalid_check" }, { detail: "invalid_check" }, { detail: "invalid_check" }],
      bindingEvidence: [{ attemptNumber: 1 }, { attemptNumber: 2 }, { attemptNumber: 3 }],
    });
    expect(ai.run).toHaveBeenCalledTimes(3);
    expect(ai.run.mock.calls.map((call) => call[10])).toEqual([1, 2, 3]);
    expect(new Set(ai.run.mock.calls.map((call) => call[1])).size).toBe(3);
    expect(ai.run.mock.calls[0]?.[3]).not.toContain("secret@example.test");
  });

  it("stops after the first valid contract and confirms through the atomic store method", async () => {
    const draft = {
      checks: [{ slug: "work_format_fit" as const, kind: "HARD" as const, label: "Формат", criterion: "Только удалённо" }],
      params: {},
      notes: [],
    };
    ai.run.mockResolvedValue(answer(1, { accepted: true, value: draft }));
    const confirmFitContract = vi.fn(async (input) => ({ ...input, contractRev: 1, confirmedAt: "2026-07-27T00:00:00.000Z" }));
    const coordinator = createFitContractCoordinator({} as BrowserHost, fakeStore({ confirmFitContract }) as unknown as CandidateCrmStore);
    const compiled = await coordinator.compile({ candidateProfile: profile, aiConsentAccepted: true });
    expect(compiled).toMatchObject({ accepted: true, draft, bindingEvidence: [{ attemptNumber: 1 }] });
    if (!compiled.accepted) throw new Error("expected compiled contract");
    const confirmed = await coordinator.confirm({
      candidateProfile: profile,
      draft: compiled.draft,
      source: "compiled",
      compilerPromptHash: compiled.compilerPromptHash,
      bindingEvidence: compiled.bindingEvidence,
    });
    expect(confirmed.contractRev).toBe(1);
    expect(confirmFitContract).toHaveBeenCalledWith(expect.objectContaining({
      candidateProfileId: expect.stringMatching(/^candidate_profile_v1_/u),
      profileSha256: expect.stringMatching(/^sha256:[a-f0-9]{64}$/u),
      source: "compiled",
    }));
  });

  /*
    Сбор правил не оставлял в трассе ничего: за семичасовую сессию — ноль
    записей, и упавшую сборку было не с чем разбирать. Профиль и критерии в
    трассу не идут, только слаги, мерки и причины.
  */
  it("leaves a trail when the provider breaks off and when a contract lands", async () => {
    const records: Array<Record<string, unknown>> = [];
    const trace = (record: Record<string, unknown>) => { records.push(record); };
    ai.run.mockRejectedValue(new Error("browser_execution_busy"));
    const broken = createFitContractCoordinator({} as BrowserHost, fakeStore() as CandidateCrmStore, undefined, undefined, trace);
    await expect(broken.compile({ candidateProfile: profile, aiConsentAccepted: true })).rejects.toThrow("browser_execution_busy");

    expect(records.map((record) => record.event)).toEqual(["fit_contract_compile_started", "fit_contract_compile_threw"]);
    expect(records[1]).toMatchObject({ attemptNumber: 1, reasonCode: "browser_execution_busy" });
    expect(JSON.stringify(records)).not.toContain("secret@example.test");

    records.length = 0;
    const draft = {
      checks: [{ slug: "career_fit" as const, kind: "SOFT" as const, measurement: "scale" as const, bands: ["нет", "есть"], label: "Рост", criterion: "Нужен рост" }],
      params: {},
      notes: [],
    };
    ai.run.mockReset();
    ai.run.mockResolvedValue(answer(1, { accepted: true, value: draft, adjustments: ["career_fit: единица у проверки без числа"] }));
    const confirmFitContract = vi.fn(async (input) => ({ ...input, contractRev: 4, confirmedAt: "2026-08-04T00:00:00.000Z" }));
    const working = createFitContractCoordinator({} as BrowserHost, fakeStore({ confirmFitContract }) as unknown as CandidateCrmStore, undefined, undefined, trace);
    const compiled = await working.compile({ candidateProfile: profile, aiConsentAccepted: true });
    if (!compiled.accepted) throw new Error("expected compiled contract");
    await working.confirm({
      candidateProfile: profile,
      draft: compiled.draft,
      source: "compiled",
      compilerPromptHash: compiled.compilerPromptHash,
      bindingEvidence: compiled.bindingEvidence,
    });

    expect(records.map((record) => record.event)).toEqual([
      "fit_contract_compile_started",
      "fit_contract_compile_succeeded",
      "fit_contract_confirmed",
    ]);
    expect(records[1]).toMatchObject({ slugs: ["career_fit"], measurements: ["scale"], adjustments: ["career_fit: единица у проверки без числа"] });
    expect(records[2]).toMatchObject({ contractRev: 4, source: "compiled", measurements: ["scale"] });
  });

  it("requires explicit consent and an idle auto-apply runtime", async () => {
    const coordinator = createFitContractCoordinator({} as BrowserHost, fakeStore() as CandidateCrmStore);
    await expect(coordinator.compile({ candidateProfile: profile, aiConsentAccepted: false }))
      .rejects.toThrow("fit_contract_ai_consent_required");

    const runtimeStore = {
      readActiveSessionId: async () => "active",
      readSession: async () => ({ sessionState: "processing", turboRuntime: null, hhVacancyTerminals: [], queue: [{}] }),
    } as unknown as RuntimeSessionStore;
    const busyCoordinator = createFitContractCoordinator({} as BrowserHost, fakeStore() as CandidateCrmStore, runtimeStore);
    await expect(busyCoordinator.compile({ candidateProfile: profile, aiConsentAccepted: true }))
      .rejects.toThrow("candidate_crm_auto_apply_active");
    expect(ai.run).not.toHaveBeenCalled();
  });
});

function answer(attemptNumber: number, value: unknown) {
  return {
    text: "FIT_CONTRACT_END",
    value,
    aiInputHash: `sha256:${"a".repeat(64)}`,
    promptHash: "b".repeat(64),
    answerHash: `sha256:${"c".repeat(64)}`,
    deepSeekSpaceId: `deepseek-${attemptNumber}`,
    attemptNumber,
    bindingEvidence: {
      promptHash: "b".repeat(64),
      submittedPromptHash: "b".repeat(64),
      assistantAnswerIndex: 1,
      preSubmitAssistantCount: 0,
      answerSourceMode: "fixture_bound_answer",
      stable: true,
    },
  };
}
