import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { CandidateCrmMarketCheckStat, CandidateCrmMarketShare } from "../../domain/candidate-crm/CandidateCrmSituationAnalytics";
import { CandidateCrmFitDashboard } from "./CandidateCrmFitDashboard";

const share = (count: number, denominator = 100): CandidateCrmMarketShare =>
  ({ count, denominator, weightedShare: count / denominator, presentation: "percent" });

const card = (over: Partial<CandidateCrmMarketCheckStat>): CandidateCrmMarketCheckStat => ({
  slug: "values_filter",
  kind: "HARD",
  measurement: "binary",
  label: "Польза для общества",
  phrase: "учитывают пользу для общества",
  contractRev: 4,
  applicableCount: 100,
  verdicts: [],
  met: share(43),
  missed: share(57),
  partial: share(0),
  silent: share(0),
  numbers: null,
  bands: [],
  tags: [],
  ...over,
});

describe("CandidateCrmFitDashboard", () => {
  /*
    Один и тот же компонент под двух разных людей: состав экрана и текст в нём
    идут из контракта, а не из кода.
  */
  it("writes each person their own headline", () => {
    const ethical = renderToStaticMarkup(<CandidateCrmFitDashboard stats={[card({})]} />);
    expect(ethical).toContain("57%");
    expect(ethical).toContain("не учитывают пользу для общества");

    const careerist = renderToStaticMarkup(<CandidateCrmFitDashboard stats={[card({
      slug: "career_fit",
      kind: "SOFT",
      measurement: "scale",
      label: "Развитие",
      phrase: "предполагают карьерный рост",
      met: share(27),
      missed: share(40),
      bands: [{ band: "роста нет", share: share(40) }, { band: "лестница", share: share(27) }],
    })]} />);
    expect(careerist).toContain("27%");
    expect(careerist).toContain("предполагают карьерный рост");
    expect(careerist).toContain("роста нет");
    expect(careerist).not.toContain("пользу для общества");
  });

  it("shows a threshold as a spread of numbers in its own unit", () => {
    const markup = renderToStaticMarkup(<CandidateCrmFitDashboard stats={[card({
      slug: "min_guaranteed_pay",
      measurement: "threshold",
      label: "Оплата",
      phrase: "дают от 250 000 на руки",
      numbers: { unit: "RUB", sampleSize: 40, minimumSampleSize: 8, sufficient: true, p10: 120_000, p25: 150_000, p50: 190_000, p75: 240_000, p90: 300_000 },
    })]} />);

    expect(markup).toContain("190 000 RUB".replace(/ /gu, " "));
    expect(markup).toContain("не дают от 250 000 на руки");
  });

  it("names the categories a person keeps meeting", () => {
    const markup = renderToStaticMarkup(<CandidateCrmFitDashboard stats={[card({
      slug: "domain_fit",
      kind: "SOFT",
      measurement: "category",
      label: "Сфера",
      phrase: "относятся к промышленности",
      met: share(30),
      missed: share(50),
      tags: [{ tag: "логистика", share: share(50) }, { tag: "финтех", share: share(30) }],
    })]} />);

    expect(markup).toContain("логистика");
    expect(markup).toContain("финтех");
  });

  it("says plainly when nothing has been measured yet", () => {
    expect(renderToStaticMarkup(<CandidateCrmFitDashboard stats={[]} />)).toContain("ещё нет");
  });
});
