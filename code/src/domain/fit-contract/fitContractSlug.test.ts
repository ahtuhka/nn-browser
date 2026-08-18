import { describe, expect, it } from "vitest";
import { fitContractSlugFromLabel, isFitContractSlug } from "./FitContract";

/*
  Проверку, добавленную руками, тоже надо как-то назвать, и имя переживёт
  контракт вместе с колонкой. Безликий номер при пересборке достался бы другому
  требованию, поэтому имя выводится из названия, которое дал человек.
*/
describe("fitContractSlugFromLabel", () => {
  it("makes a readable name out of a Russian label", () => {
    expect(fitContractSlugFromLabel("Защита кенгуру", [])).toBe("zashchita_kenguru");
    expect(fitContractSlugFromLabel("Без ночных смен", [])).toBe("bez_nochnyh_smen");
    expect(fitContractSlugFromLabel("Remote first", [])).toBe("remote_first");
  });

  it("never hands out a name that is already taken", () => {
    expect(fitContractSlugFromLabel("Защита кенгуру", ["zashchita_kenguru"])).toBe("custom_1");
    expect(fitContractSlugFromLabel("Защита кенгуру", ["zashchita_kenguru", "custom_1"])).toBe("custom_2");
  });

  it("falls back when the label cannot become a name", () => {
    expect(fitContractSlugFromLabel("!!!", [])).toBe("custom_1");
    expect(fitContractSlugFromLabel("Шанс", [])).toBe("shans");
    /* Служебное слово именем стать не может даже из названия. */
    expect(fitContractSlugFromLabel("Odds", [])).toBe("custom_1");
  });

  it("produces only names the validator accepts", () => {
    for (const label of ["Защита кенгуру", "Без ночных смен", "Ъ", "Зарплата ≥ 250 000", "a"]) {
      expect(isFitContractSlug(fitContractSlugFromLabel(label, []))).toBe(true);
    }
  });
});
