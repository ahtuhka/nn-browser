import { describe, expect, it } from "vitest";
import { sanitizeStage1FactsBlock } from "../../../domain/ai/stage1StructuredData";
import { parseStage1RouteFitCapsule } from "../stage1RouteFitCapsuleParser";

const pay = `PAY_START
BUY: TIME, WINS
FLOOR: 120 000 ₽
TYPICAL: 180000
DREAM: null
CUR: RUB
NET: true
TRUST: OPEN
STRINGS: BOSS, FUTURE
PERKS: TOOL=CRM и телефония; PUSH=рост до руководителя
EV: «оклад 120 000 ₽ на руки»
PAY_END`;

const facts = `FACTS_START
FORMAT: REMOTE
BIZ: B2B
SECTOR: финтех
JOB: продажи корпоративным клиентам
SELLER: PRODUCT
LOAD: TRACKING
EV: удалённая работа
FACTS_END`;

const fit = `FIT_DETAIL_START
REMOTE: PASS
BASE_PAY: PASS
NO_PURE_COMMISSION: PASS
HALAL: PASS
LEVERAGE: PASS
ROLE_FEASIBLE: PASS
WORKLOAD: PASS
ODDS: HIGH
REASONS: REMOTE_OK, PAY_OK, LEVERAGE_FIT
WHY: Опыт и условия совпадают.
FIT_DETAIL_END`;

const capsule = `FIT_CAPSULE_START
ROUTE: вакансия хорошая
ROLE: B2B sales
MATCH: Опыт совпадает
MISMATCH: Нет
SALARY: 120 000 ₽
CONTACTS: нет
FIT_CAPSULE_END`;

function answer(parts = { pay, facts, fit, route: "ROUTE_GOOD" }) {
  return `Рассуждение
${parts.pay}
${parts.facts}
${parts.fit}
${parts.route}
${capsule}`;
}

describe("Stage 1 machine blocks", () => {
  it("parses a complete answer without diagnostics", () => {
    const result = parseStage1RouteFitCapsule(answer());
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.value.diagnostics).toBeUndefined();
    expect(result.value.pay).toMatchObject({
      buy: ["TIME", "WINS"],
      floor: 120000,
      typical: 180000,
      dream: null,
      currency: "RUB",
      net: true,
      strings: ["BOSS", "FUTURE"],
      perks: [{ tag: "TOOL", text: "CRM и телефония" }, { tag: "PUSH", text: "рост до руководителя" }],
    });
    expect(result.value.facts).toMatchObject({ format: "REMOTE", business: "B2B", load: ["TRACKING"] });
    expect(result.value.fitDetail).toMatchObject({ leverage: "PASS", odds: "HIGH", reasons: ["REMOTE_OK", "PAY_OK", "LEVERAGE_FIT"] });
  });

  it("accepts old answers and reports missing machine blocks", () => {
    const result = parseStage1RouteFitCapsule(`ROUTE_MEH\n${capsule}`);
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.value.diagnostics).toEqual(["pay_block_missing", "facts_block_missing", "fit_detail_block_missing"]);
  });

  it("distinguishes malformed structure from invalid values", () => {
    const duplicatePay = `${pay}\n${pay}`;
    const badTag = pay.replace("BUY: TIME, WINS", "BUY: MAGIC");
    const badPerk = pay.replace("PERKS: TOOL=CRM и телефония; PUSH=рост до руководителя", "PERKS: сломано");

    for (const [value, diagnostic] of [
      [duplicatePay, "pay_block_malformed"],
      [badTag, "pay_block_invalid"],
      [badPerk, "pay_block_invalid"],
    ] as const) {
      const result = parseStage1RouteFitCapsule(answer({ pay: value, facts, fit, route: "ROUTE_GOOD" }));
      expect(result.accepted).toBe(true);
      if (result.accepted) expect(result.value.diagnostics).toContain(diagnostic);
    }
  });

  it("degrades FACTS and FIT_DETAIL independently and diagnoses block order", () => {
    const malformedFacts = facts.replace("FACTS_END", "");
    const invalidFit = fit.replace("REMOTE: PASS", "REMOTE: MAYBE");
    const wrongOrder = answer({ pay: facts, facts: pay, fit, route: "ROUTE_GOOD" });
    const cases = [
      [answer({ pay, facts: malformedFacts, fit, route: "ROUTE_GOOD" }), "facts_block_malformed"],
      [answer({ pay, facts, fit: invalidFit, route: "ROUTE_GOOD" }), "fit_detail_block_invalid"],
      [wrongOrder, "stage1_blocks_out_of_order"],
    ] as const;
    for (const [text, diagnostic] of cases) {
      const result = parseStage1RouteFitCapsule(text);
      expect(result.accepted).toBe(true);
      if (result.accepted) expect(result.value.diagnostics).toContain(diagnostic);
    }
  });

  it("preserves null and explicit zero and accepts empty lists", () => {
    const result = parseStage1RouteFitCapsule(answer({
      pay: pay
        .replace("FLOOR: 120 000 ₽", "FLOOR: 0")
        .replace("TYPICAL: 180000", "TYPICAL: null")
        .replace("STRINGS: BOSS, FUTURE", "STRINGS: -")
        .replace("PERKS: TOOL=CRM и телефония; PUSH=рост до руководителя", "PERKS: -"),
      facts: facts.replace("LOAD: TRACKING", "LOAD: -"),
      fit,
      route: "ROUTE_GOOD",
    }));
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.value.pay).toMatchObject({ floor: 0, typical: null, strings: [], perks: [] });
    expect(result.value.facts?.load).toEqual([]);
  });

  it("removes code fences before parsing", () => {
    const result = parseStage1RouteFitCapsule(`\`\`\`text\n${answer()}\n\`\`\``);
    expect(result.accepted).toBe(true);
    if (result.accepted) expect(result.value.diagnostics).toBeUndefined();
  });

  it("keeps typed blocks when DeepSeek slightly exceeds a free-text limit", () => {
    const longSector = "с".repeat(51);
    const longJob = "р".repeat(63);
    const result = parseStage1RouteFitCapsule(answer({
      pay,
      facts: facts.replace("финтех", longSector).replace("продажи корпоративным клиентам", longJob),
      fit,
      route: "ROUTE_GOOD",
    }));
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.value.facts).toMatchObject({ sector: longSector.slice(0, 50), job: longJob.slice(0, 60) });
    expect(result.value.diagnostics).toBeUndefined();
    expect(sanitizeStage1FactsBlock({ ...result.value.facts, job: `${longJob}ещё` })?.job).toBe(longJob.slice(0, 60));
  });
});
