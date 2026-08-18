import { describe, expect, it } from "vitest";
import { parseFitContract } from "./fitContractParser";

describe("parseFitContract", () => {
  it("parses a bounded contract and keeps pipes in the criterion", () => {
    expect(parseFitContract(`reasoning
FIT_CONTRACT_START
CHECK: work_format_fit | HARD | Формат | Только удалённо | без обязательного офиса
PARAM: usd_rub = 80
NOTE: Порог оплаты сформулирован неоднозначно
FIT_CONTRACT_END`)).toEqual({
      accepted: true,
      adjustments: [],
      value: {
        checks: [{
          slug: "work_format_fit",
          kind: "HARD",
          label: "Формат",
          criterion: "Только удалённо | без обязательного офиса",
        }],
        params: { usd_rub: "80" },
        notes: ["Порог оплаты сформулирован неоднозначно"],
      },
    });
  });

  it.each([
    ["missing marker", "CHECK: role_feasible | SOFT | Роль | Подходит", "fit_contract_malformed"],
    ["duplicate marker", "FIT_CONTRACT_START\nFIT_CONTRACT_START\nCHECK: role_feasible | SOFT | Роль | Подходит\nFIT_CONTRACT_END", "fit_contract_malformed"],
    ["unknown line", "FIT_CONTRACT_START\nOTHER: no\nFIT_CONTRACT_END", "fit_contract_malformed"],
    ["reserved slug", "FIT_CONTRACT_START\nCHECK: route | HARD | Роль | Подходит\nFIT_CONTRACT_END", "fit_contract_invalid"],
    ["duplicate slug", "FIT_CONTRACT_START\nCHECK: role_feasible | HARD | Роль | Подходит\nCHECK: role_feasible | SOFT | Роль | Почти подходит\nFIT_CONTRACT_END", "fit_contract_invalid"],
  ])("%s", (_name, text, reason) => {
    expect(parseFitContract(text)).toMatchObject({ accepted: false, reason });
  });

  /*
    Имя критерия придумывает ИИ по рассказу кандидата: важна защита кенгуру —
    появляется kangaroo_protection, и под этим именем заводится колонка,
    задаётся вопрос и рисуется карточка. Но имя идёт прямо в схему базы,
    поэтому форма проверяется строго.
  */
  it("takes the name the model invented for a requirement of its own", () => {
    const parsed = parseFitContract([
      "FIT_CONTRACT_START",
      "CHECK: kangaroo_protection | SOFT | binary | Защита кенгуру | PASS, если компания связана с защитой кенгуру",
      "PHRASE: kangaroo_protection | связаны с защитой кенгуру",
      "FIT_CONTRACT_END",
    ].join("\n"));

    expect(parsed).toMatchObject({ accepted: true });
    if (!parsed.accepted) return;
    expect(parsed.value.checks[0]).toEqual({
      slug: "kangaroo_protection",
      kind: "SOFT",
      measurement: "binary",
      label: "Защита кенгуру",
      criterion: "PASS, если компания связана с защитой кенгуру",
      phrase: "связаны с защитой кенгуру",
    });
  });

  it.each([
    ["служебное слово блока", "odds"],
    ["слово из блока денег", "floor"],
    ["двойное подчёркивание рядом с колонкой наблюдения", "kangaroo__band"],
    ["заглавные буквы", "KangarooProtection"],
    ["дефис", "kangaroo-protection"],
    ["кириллица", "защита_кенгуру"],
    ["пробел", "kangaroo protection"],
    ["слишком коротко", "ab"],
    ["подчёркивание в конце", "kangaroo_"],
    ["цифра в начале", "1kangaroo"],
  ])("refuses a name that cannot become a column: %s", (_name, slug) => {
    expect(parseFitContract(`FIT_CONTRACT_START\nCHECK: ${slug} | SOFT | binary | Проверка | Критерий\nFIT_CONTRACT_END`))
      .toMatchObject({ accepted: false });
  });

  it("enforces quantity boundaries", () => {
    expect(parseFitContract("FIT_CONTRACT_START\nFIT_CONTRACT_END")).toMatchObject({
      accepted: false,
      reason: "fit_contract_invalid",
    });
    const checks = Array.from({ length: 13 }, (_, index) =>
      `CHECK: custom_${index + 1} | SOFT | Проверка ${index + 1} | Критерий ${index + 1}`).join("\n");
    expect(parseFitContract(`FIT_CONTRACT_START\n${checks}\nFIT_CONTRACT_END`)).toMatchObject({
      accepted: false,
      reason: "fit_contract_invalid",
    });

    const twelveChecks = Array.from({ length: 12 }, (_, index) =>
      `CHECK: custom_${index + 1} | ${index ? "SOFT" : "HARD"} | Проверка ${index + 1} | Критерий ${index + 1}`).join("\n");
    const eightParams = Array.from({ length: 8 }, (_, index) => `PARAM: p${index} = ${index}`).join("\n");
    const sixNotes = Array.from({ length: 6 }, (_, index) => `NOTE: Заметка ${index + 1}`).join("\n");
    expect(parseFitContract(`FIT_CONTRACT_START\n${twelveChecks}\n${eightParams}\n${sixNotes}\nFIT_CONTRACT_END`))
      .toMatchObject({ accepted: true });
    expect(parseFitContract(`FIT_CONTRACT_START\nCHECK: role_feasible | MAYBE | Роль | Подходит\nFIT_CONTRACT_END`))
      .toMatchObject({ accepted: false, reason: "fit_contract_invalid" });
    expect(parseFitContract(`FIT_CONTRACT_START\nCHECK: role_feasible | HARD | Роль | Подходит\n${eightParams}\nPARAM: overflow = no\nFIT_CONTRACT_END`))
      .toMatchObject({ accepted: false, reason: "fit_contract_invalid" });
    expect(parseFitContract(`FIT_CONTRACT_START\nCHECK: role_feasible | HARD | Роль | Подходит\n${sixNotes}\nNOTE: Седьмая\nFIT_CONTRACT_END`))
      .toMatchObject({ accepted: false, reason: "fit_contract_invalid" });
  });

  /*
    Типология критериев. У разных людей разные приоритеты, и меряются они
    по-разному: этичному нужен «да или нет», деньгам — число, карьеристу —
    ступень, меняющему сферу — область. Один пример на каждый тип.
  */
  it("parses measurements, bands, units and dashboard phrases", () => {
    const parsed = parseFitContract([
      "FIT_CONTRACT_START",
      "CHECK: values_filter | HARD | binary | Польза для общества | FAIL для гемблинга и микрозаймов",
      "PHRASE: values_filter | учитывают пользу для общества",
      "CHECK: min_guaranteed_pay | HARD | threshold | Оплата | FAIL ниже 250000 RUB на руки",
      "UNIT: min_guaranteed_pay | RUB",
      "PHRASE: min_guaranteed_pay | дают от 250 000 на руки",
      "CHECK: career_fit | SOFT | scale | Развитие | PASS при описанном переходе к управлению",
      "SCALE: career_fit | роста нет | боковой | понятная лестница",
      "CHECK: domain_fit | SOFT | category | Сфера | PASS для промышленности",
      "FIT_CONTRACT_END",
    ].join("\n"));

    expect(parsed).toMatchObject({ accepted: true });
    if (!parsed.accepted) return;
    expect(parsed.value.checks).toEqual([
      { slug: "values_filter", kind: "HARD", measurement: "binary", label: "Польза для общества", criterion: "FAIL для гемблинга и микрозаймов", phrase: "учитывают пользу для общества" },
      { slug: "min_guaranteed_pay", kind: "HARD", measurement: "threshold", label: "Оплата", criterion: "FAIL ниже 250000 RUB на руки", unit: "RUB", phrase: "дают от 250 000 на руки" },
      { slug: "career_fit", kind: "SOFT", measurement: "scale", label: "Развитие", criterion: "PASS при описанном переходе к управлению", bands: ["роста нет", "боковой", "понятная лестница"] },
      { slug: "domain_fit", kind: "SOFT", measurement: "category", label: "Сфера", criterion: "PASS для промышленности" },
    ]);
  });

  /*
    Оформление — ступени, единица, фраза — нужно только дашборду. Кривое
    оформление чинится, а требование остаётся: терять из-за подписи весь
    контракт человек не должен. Ожидаемая проверка описана рядом с каждым
    случаем, отброшенное — списком поправок.
  */
  it.each([
    ["ступени у небальной проверки", "CHECK: career_fit | SOFT | binary | Развитие | PASS\nSCALE: career_fit | нет | есть",
      { slug: "career_fit", kind: "SOFT", measurement: "binary", label: "Развитие", criterion: "PASS" }],
    ["шкала без ступеней", "CHECK: career_fit | SOFT | scale | Развитие | PASS",
      { slug: "career_fit", kind: "SOFT", measurement: "binary", label: "Развитие", criterion: "PASS" }],
    ["единственная ступень", "CHECK: career_fit | SOFT | scale | Развитие | PASS\nSCALE: career_fit | только одна",
      { slug: "career_fit", kind: "SOFT", measurement: "binary", label: "Развитие", criterion: "PASS" }],
    ["оформление без своей проверки", "CHECK: career_fit | SOFT | binary | Развитие | PASS\nPHRASE: values_filter | растут",
      { slug: "career_fit", kind: "SOFT", measurement: "binary", label: "Развитие", criterion: "PASS" }],
    ["повтор оформления", "CHECK: career_fit | SOFT | binary | Развитие | PASS\nPHRASE: career_fit | растут\nPHRASE: career_fit | тоже растут",
      { slug: "career_fit", kind: "SOFT", measurement: "binary", label: "Развитие", criterion: "PASS", phrase: "растут" }],
    ["фраза с отрицанием", "CHECK: career_fit | SOFT | binary | Развитие | PASS\nPHRASE: career_fit | не предполагают роста",
      { slug: "career_fit", kind: "SOFT", measurement: "binary", label: "Развитие", criterion: "PASS" }],
    ["единица у проверки без числа", "CHECK: career_fit | SOFT | binary | Развитие | PASS\nUNIT: career_fit | RUB",
      { slug: "career_fit", kind: "SOFT", measurement: "binary", label: "Развитие", criterion: "PASS" }],
  ])("keeps the check and drops the broken decoration: %s", (_name, block, check) => {
    const parsed = parseFitContract(`FIT_CONTRACT_START\n${block}\nFIT_CONTRACT_END`);

    expect(parsed).toMatchObject({ accepted: true });
    if (!parsed.accepted) return;
    expect(parsed.value.checks).toEqual([check]);
    expect(parsed.adjustments.length).toBeGreaterThan(0);
  });

  it("keeps a good contract free of adjustments", () => {
    const parsed = parseFitContract("FIT_CONTRACT_START\nCHECK: career_fit | SOFT | scale | Развитие | PASS\nSCALE: career_fit | нет | есть\nFIT_CONTRACT_END");

    expect(parsed).toMatchObject({ accepted: true });
    if (!parsed.accepted) return;
    expect(parsed.adjustments).toEqual([]);
    expect(parsed.value.checks[0]).toMatchObject({ measurement: "scale", bands: ["нет", "есть"] });
  });

  it("still reads a contract compiled before measurements existed", () => {
    const parsed = parseFitContract("FIT_CONTRACT_START\nCHECK: role_feasible | HARD | Роль | Подходит по опыту\nFIT_CONTRACT_END");

    expect(parsed).toMatchObject({ accepted: true });
    if (!parsed.accepted) return;
    expect(parsed.value.checks[0]).toEqual({ slug: "role_feasible", kind: "HARD", label: "Роль", criterion: "Подходит по опыту" });
  });
});
