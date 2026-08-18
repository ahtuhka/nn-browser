import { describe, expect, it } from "vitest";
import type { CandidateCrmMarketCheckStat, CandidateCrmMarketShare } from "./CandidateCrmSituationAnalytics";
import { fitDashboardHeadline } from "./fitDashboardHeadline";

const share = (count: number, denominator = 100): CandidateCrmMarketShare =>
  ({ count, denominator, weightedShare: count / denominator, presentation: "percent" });

const stat = (over: Partial<CandidateCrmMarketCheckStat>): Pick<CandidateCrmMarketCheckStat, "kind" | "label" | "phrase" | "met" | "missed"> => ({
  kind: "SOFT",
  label: "Проверка",
  phrase: null,
  met: share(0),
  missed: share(0),
  ...over,
});

describe("fitDashboardHeadline", () => {
  /*
    Две разные жизни, одна и та же механика: этичному важно, чего вакансии не
    делают, карьеристу — что делают. Сторону выбирает жёсткость проверки, а
    формулировку — фраза, написанная компилятором при сборке контракта.
  */
  it("leads a hard check with the miss and a soft check with the hit", () => {
    expect(fitDashboardHeadline(stat({
      kind: "HARD",
      phrase: "учитывают пользу для общества и планеты",
      met: share(43),
      missed: share(57),
    }))).toMatchObject({
      text: "не учитывают пользу для общества и планеты",
      tone: "warning",
      share: expect.objectContaining({ count: 57 }),
      counterpart: { share: expect.objectContaining({ count: 43 }), text: "учитывают пользу для общества и планеты" },
    });

    expect(fitDashboardHeadline(stat({
      kind: "SOFT",
      phrase: "предполагают карьерный рост",
      met: share(27),
      missed: share(31),
    }))).toMatchObject({
      text: "предполагают карьерный рост",
      tone: "positive",
      share: expect.objectContaining({ count: 27 }),
    });
  });

  it("turns over to the other side when the leading one is empty", () => {
    /* «0% не учитывают пользу» прячет ровно ту новость, ради которой проверка
       и заведена, — переворачиваем на «100% учитывают». */
    expect(fitDashboardHeadline(stat({ kind: "HARD", phrase: "платят белым", met: share(100), missed: share(0) })))
      .toMatchObject({ text: "платят белым", tone: "positive" });
    expect(fitDashboardHeadline(stat({ kind: "SOFT", phrase: "предполагают рост", met: share(0), missed: share(80) })))
      .toMatchObject({ text: "не предполагают рост", tone: "warning" });
  });

  it("keeps a headline for contracts compiled before phrases existed", () => {
    expect(fitDashboardHeadline(stat({ kind: "HARD", label: "Формат работы", met: share(20), missed: share(80) })))
      .toMatchObject({ text: "не проходят проверку «Формат работы»", counterpart: { text: "проходят проверку «Формат работы»" } });
  });

  it("drops the counterpart when the other side never happened", () => {
    expect(fitDashboardHeadline(stat({ kind: "SOFT", phrase: "зовут в офис", met: share(0), missed: share(0) })).counterpart).toBeNull();
  });
});
