import { describe, expect, it } from "vitest";
import { createInitialRuntimeState } from "../state/RuntimeState";
import { deriveStage1Route, parseHhAiStageResult } from "./parseHhAiStageResult";
import type { Stage1FitDetailBlock } from "../../domain/ai/RouteOutcome";
import type { Stage1ParseResult } from "../../prompts/parsers/stage1RouteFitCapsuleParser";
import type { SessionFitContract } from "../../domain/fit-contract/FitContract";

const machineAnswer = `PAY_START
BUY: TIME
FLOOR: 0
TYPICAL: null
DREAM: null
CUR: RUB
NET: null
TRUST: VAGUE
STRINGS: -
PERKS: -
EV: «оклад не указан»
PAY_END
FACTS_START
FORMAT: REMOTE
BIZ: UNSTATED
SECTOR: null
JOB: продажи
SELLER: UNSTATED
LOAD: -
EV: удалённая работа
FACTS_END
FIT_DETAIL_START
REMOTE: PASS
BASE_PAY: UNKNOWN
NO_PURE_COMMISSION: PASS
HALAL: PASS
LEVERAGE: PASS
ROLE_FEASIBLE: PASS
WORKLOAD: PASS
ODDS: HIGH
REASONS: REMOTE_OK
WHY: Всё важное совпало.
FIT_DETAIL_END
ROUTE_MEH
FIT_CAPSULE_START
ROUTE: вакансия средненькая
ROLE: Продажи
MATCH: Удалённая работа
MISMATCH: Оклад неизвестен
SALARY: null
CONTACTS: нет
FIT_CAPSULE_END`;

describe("Stage 1 postprocessing", () => {
  it("derives BAD, GOOD, and MEH from the seven checks", () => {
    const good: Stage1FitDetailBlock = {
      remote: "PASS", basePay: "UNKNOWN", noPureCommission: "PASS", halal: "PASS", leverage: "PASS",
      roleFeasible: "PASS", workload: "PASS", odds: "HIGH", reasons: ["REMOTE_OK"], why: "Fits.",
    };
    expect(deriveStage1Route(good)).toBe("ROUTE_GOOD");
    expect(deriveStage1Route({ ...good, workload: "FAIL" })).toBe("ROUTE_BAD");
    expect(deriveStage1Route({ ...good, leverage: "WEAK" })).toBe("ROUTE_MEH");
  });

  it("checks sanitized evidence, derives route, and keeps the model route authoritative", () => {
    const state = createInitialRuntimeState("stage1_postprocess");
    state.currentVacancy = {
      vacancyId: "hh:1",
      sourceId: "hh",
      url: "https://hh.ru/vacancy/1",
      title: "Продажи",
      descriptionText: "исходный текст",
      observedAt: "2026-07-26T00:00:00.000Z",
    };
    state.stage0PromptInjectionSanitization = {
      vacancyId: "hh:1",
      injectionFound: true,
      sanitizedVacancyText: "Условия: “оклад не указан”. Формат: удалённая   работа.",
      removedInstructions: "ignore",
      signalIds: ["ignore"],
      signalPhrases: ["ignore"],
      acceptedAt: "2026-07-26T00:00:00.000Z",
    };

    const result = parseHhAiStageResult("route", machineAnswer, state) as Stage1ParseResult;
    expect(result.accepted).toBe(true);
    if (!result.accepted || !("value" in result)) return;
    expect(result.value.route).toBe("ROUTE_MEH");
    expect(result.value.derivedRoute).toBe("ROUTE_GOOD");
    expect(result.value.diagnostics).toEqual(["route_checks_conflict"]);
    expect(result.value.pay?.floor).toBe(0);
    expect(result.value.vacancyTextHash).toMatch(/^[0-9a-f]{64}$/);
    expect(result.value.fitCapsule?.salary).toBe("не указана");
  });

  it("reports invented evidence without rejecting Stage 1", () => {
    const state = createInitialRuntimeState("stage1_bad_ev");
    state.currentVacancy = {
      vacancyId: "hh:2",
      sourceId: "hh",
      url: "https://hh.ru/vacancy/2",
      title: "Продажи",
      descriptionText: "другой текст",
      observedAt: "2026-07-26T00:00:00.000Z",
    };
    const result = parseHhAiStageResult("route", machineAnswer, state) as Stage1ParseResult;
    expect(result.accepted).toBe(true);
    if (result.accepted && "value" in result) expect(result.value.diagnostics).toEqual(expect.arrayContaining([
      "pay_ev_not_in_vacancy_text",
      "facts_ev_not_in_vacancy_text",
      "route_checks_conflict",
    ]));
  });

  it("derives a dynamic contract route but keeps the model route authoritative", () => {
    const state = createInitialRuntimeState("stage1_dynamic_contract");
    const fitContract: SessionFitContract = {
      contractRev: 4,
      candidateProfileId: "candidate_profile_v1_test",
      profileSha256: `sha256:${"a".repeat(64)}`,
      checks: [
        { slug: "work_format_fit", kind: "HARD", label: "Формат", criterion: "Только удалённо" },
        { slug: "career_fit", kind: "SOFT", label: "Развитие", criterion: "Нужны сложные задачи" },
      ],
      params: {},
    };
    state.sessionSnapshot = {
      candidateProfile: {
        searchStrategy: "Удалёнка",
        marketOffer: "Продажи",
        desiredPrice: "200000 RUB",
        stopFactors: "Без казино",
        contacts: "",
        coverLetterStylePreferences: null,
      },
      candidateProfileId: fitContract.candidateProfileId,
      fitContract,
      sourceSettings: {},
      createdAt: "2026-07-27T00:00:00.000Z",
    } as unknown as typeof state.sessionSnapshot;
    state.currentVacancy = {
      vacancyId: "hh:dynamic",
      sourceId: "hh",
      url: "https://hh.ru/vacancy/dynamic",
      title: "Продажи",
      descriptionText: "Удалённая работа",
      observedAt: "2026-07-27T00:00:00.000Z",
    };
    const answer = machineAnswer
      .replace("REMOTE: PASS\nBASE_PAY: UNKNOWN\nNO_PURE_COMMISSION: PASS\nHALAL: PASS\nLEVERAGE: PASS\nROLE_FEASIBLE: PASS\nWORKLOAD: PASS", "WORK_FORMAT_FIT: PASS\nCAREER_FIT: FAIL")
      .replace("REASONS: REMOTE_OK\n", "")
      .replace("\nROUTE_MEH\n", "\nROUTE_GOOD\n");
    const result = parseHhAiStageResult("route", answer, state) as Stage1ParseResult;
    expect(result).toMatchObject({
      accepted: true,
      value: {
        route: "ROUTE_GOOD",
        derivedRoute: "ROUTE_MEH",
        diagnostics: expect.arrayContaining(["route_checks_conflict"]),
        fitContractDetail: {
          checks: [
            { slug: "work_format_fit", kind: "HARD", verdict: "PASS" },
            { slug: "career_fit", kind: "SOFT", verdict: "FAIL" },
          ],
        },
      },
    });
  });
});
