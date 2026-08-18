import { describe, expect, it } from "vitest";
import type { SessionFitContract } from "../../domain/fit-contract/FitContract";
import { deriveFitContractRoute } from "../../domain/fit-contract/FitContract";
import { parseStage1RouteFitCapsule } from "../../prompts/parsers/stage1RouteFitCapsuleParser";
import {
  FIT_DETAIL_CONTRACT_BLOCK_MAX_CHARS,
  profileSnippetForFitContractCompiler,
  renderFitDetailContractBlock,
} from "./renderHhAiStagePrompt";

const contract: SessionFitContract = {
  contractRev: 3,
  candidateProfileId: "candidate_profile_v1_test",
  profileSha256: `sha256:${"a".repeat(64)}`,
  checks: [
    { slug: "work_format_fit", kind: "HARD", label: "Формат", criterion: "Только удалённо" },
    { slug: "career_fit", kind: "SOFT", label: "Развитие", criterion: "Нужны сложные задачи" },
  ],
  params: {},
};

describe("fit-contract Stage 1", () => {
  it("parses exactly the frozen contract keys and derives route", () => {
    const parsed = parseStage1RouteFitCapsule(`PAY_START
BUY: ROLE
FLOOR: null
TYPICAL: null
DREAM: null
CUR: RUB
NET: null
TRUST: OPEN
STRINGS: -
PERKS: -
EV: null
PAY_END
FACTS_START
FORMAT: UNSTATED
BIZ: UNSTATED
SECTOR: null
JOB: null
SELLER: UNSTATED
LOAD: -
EV: null
FACTS_END
FIT_DETAIL_START
WORK_FORMAT_FIT: PASS
CAREER_FIT: PARTIAL
ODDS: MID
WHY: Формат подходит, задачи неясны
FIT_DETAIL_END
ROUTE_MEH
FIT_CAPSULE_START
ROUTE: вакансия средненькая
ROLE: роль
MATCH: формат
MISMATCH: задачи
SALARY: не указана
CONTACTS: нет
FIT_CAPSULE_END`, contract);
    expect(parsed).toMatchObject({
      accepted: true,
      value: {
        fitContractDetail: {
          checks: [
            { slug: "work_format_fit", kind: "HARD", verdict: "PASS" },
            { slug: "career_fit", kind: "SOFT", verdict: "PARTIAL" },
          ],
        },
      },
    });
    if (parsed.accepted && parsed.value.fitContractDetail) {
      expect(deriveFitContractRoute(parsed.value.fitContractDetail.checks)).toBe("ROUTE_MEH");
    }
  });

  it("keeps the legacy seven-check path when no contract is frozen", () => {
    const parsed = parseStage1RouteFitCapsule("FIT_DETAIL_START\nREMOTE: PASS\nFIT_DETAIL_END\nROUTE_GOOD");
    expect(parsed).toMatchObject({
      accepted: true,
      value: { diagnostics: expect.arrayContaining(["fit_detail_block_malformed"]) },
    });
  });

  it("renders no contacts for the compiler and rejects an oversized Stage 1 block", () => {
    expect(profileSnippetForFitContractCompiler({
      searchStrategy: "Удалёнка",
      marketOffer: "Продажи",
      desiredPrice: "200000",
      stopFactors: "Без казино",
    })).not.toContain("contacts");
    expect(renderFitDetailContractBlock(contract)).toContain("WORK_FORMAT_FIT");
    const tooLarge: SessionFitContract = {
      ...contract,
      checks: Array.from({ length: 12 }, (_, index) => ({
        slug: `custom_${index + 1}` as const,
        kind: "SOFT" as const,
        label: `Проверка ${index + 1}`,
        criterion: "я".repeat(FIT_DETAIL_CONTRACT_BLOCK_MAX_CHARS),
      })),
    };
    expect(() => renderFitDetailContractBlock(tooLarge)).toThrow("fit_contract_prompt_block_too_large");
  });

  it("round-trips numbered custom checks through the prompt key parser", () => {
    const customContract: SessionFitContract = {
      ...contract,
      checks: [{ slug: "custom_1", kind: "SOFT", label: "Своя проверка", criterion: "Особое условие" }],
    };
    const parsed = parseStage1RouteFitCapsule(`FIT_DETAIL_START
CUSTOM_1: PASS
ODDS: HIGH
WHY: Особое условие выполнено
FIT_DETAIL_END
ROUTE_GOOD`, customContract);
    expect(parsed).toMatchObject({
      accepted: true,
      value: { fitContractDetail: { checks: [{ slug: "custom_1", kind: "SOFT", verdict: "PASS" }] } },
    });
  });

  /*
    Наблюдения сверх вердикта. Промпт спрашивает ровно то, что проверка умеет
    измерить, распознавалка принимает ровно это, а испорченное наблюдение
    никогда не стоит нам вердикта: маршрут решает он, статистика — наблюдение.
  */
  const measuredContract: SessionFitContract = {
    contractRev: 4,
    candidateProfileId: "candidate_profile_v1_measured",
    profileSha256: `sha256:${"b".repeat(64)}`,
    checks: [
      { slug: "values_filter", kind: "HARD", measurement: "binary", label: "Польза", criterion: "Не вредить людям" },
      { slug: "min_guaranteed_pay", kind: "HARD", measurement: "threshold", unit: "RUB", label: "Оплата", criterion: "От 250000" },
      { slug: "career_fit", kind: "SOFT", measurement: "scale", bands: ["роста нет", "боковой", "лестница"], label: "Развитие", criterion: "Нужен рост" },
      { slug: "domain_fit", kind: "SOFT", measurement: "category", label: "Сфера", criterion: "Промышленность" },
    ],
    params: {},
  };

  const measuredDetail = (lines: string[]) => parseStage1RouteFitCapsule(
    ["FIT_DETAIL_START", ...lines, "ODDS: MID", "WHY: Проверено", "FIT_DETAIL_END", "ROUTE_MEH"].join("\n"),
    measuredContract,
  );

  it("asks only for the observations each measurement can yield", () => {
    const block = renderFitDetailContractBlock(measuredContract);

    expect(block).toContain("MIN_GUARANTEED_PAY_VALUE: число в RUB");
    expect(block).toContain("CAREER_FIT_BAND: роста нет, боковой, лестница или UNKNOWN");
    expect(block).toContain("DOMAIN_FIT_TAG: область одним словом");
    expect(block).not.toContain("VALUES_FILTER_BAND");
    expect(block).not.toContain("VALUES_FILTER_VALUE");
    expect(block).not.toContain("VALUES_FILTER_TAG");
  });

  it("reads the number, the band and the category next to their verdicts", () => {
    const parsed = measuredDetail([
      "VALUES_FILTER: PASS",
      "MIN_GUARANTEED_PAY: FAIL",
      "MIN_GUARANTEED_PAY_VALUE: 180000",
      "CAREER_FIT: PARTIAL",
      "CAREER_FIT_BAND: боковой",
      "DOMAIN_FIT: PASS",
      "DOMAIN_FIT_TAG: логистика",
    ]);

    expect(parsed).toMatchObject({
      accepted: true,
      value: {
        fitContractDetail: {
          checks: [
            { slug: "values_filter", verdict: "PASS" },
            { slug: "min_guaranteed_pay", verdict: "FAIL", value: 180_000 },
            { slug: "career_fit", verdict: "PARTIAL", band: "боковой" },
            { slug: "domain_fit", verdict: "PASS", tag: "логистика" },
          ],
        },
      },
    });
  });

  it("keeps the verdict when the vacancy is silent or the observation is unusable", () => {
    const parsed = measuredDetail([
      "VALUES_FILTER: UNKNOWN",
      "MIN_GUARANTEED_PAY: UNKNOWN",
      "MIN_GUARANTEED_PAY_VALUE: UNKNOWN",
      "CAREER_FIT: FAIL",
      "CAREER_FIT_BAND: вертикальный взлёт",
      "DOMAIN_FIT: PASS",
      "DOMAIN_FIT_TAG: UNKNOWN",
    ]);

    expect(parsed).toMatchObject({ accepted: true });
    if (!parsed.accepted) return;
    /* Ступени вне объявленной шкалы не существует — наблюдение отброшено,
       вердикт FAIL уцелел и по-прежнему уводит маршрут. */
    expect(parsed.value.fitContractDetail?.checks).toEqual([
      { slug: "values_filter", kind: "HARD", verdict: "UNKNOWN" },
      { slug: "min_guaranteed_pay", kind: "HARD", verdict: "UNKNOWN" },
      { slug: "career_fit", kind: "SOFT", verdict: "FAIL" },
      { slug: "domain_fit", kind: "SOFT", verdict: "PASS" },
    ]);
  });
});
