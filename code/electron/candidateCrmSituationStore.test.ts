import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createInitialRuntimeState } from "../src/runtime/state/RuntimeState";
import type { RuntimeState } from "../src/runtime/state/RuntimeState";
import { CandidateCrmSituationStore, candidateSituationCompanyKey, candidateSituationResumeKey } from "./candidateCrmSituationStore";
import type { CandidateCrmEntityInput } from "./candidateCrmStore";

const START = "2026-07-01T09:00:00.000Z";
const END = "2026-07-01T10:00:00.000Z";

describe("CandidateCrmSituationStore", () => {
  it("persists the source revision and subject-scope checkpoint atomically", () => {
    const directory = mkdtempSync(join(tmpdir(), "nn-situation-checkpoint-"));
    const path = join(directory, "analytics.sqlite");
    try {
      const checkpoint = {
        sourceRevision: 17,
        scopeHash: "a".repeat(64),
        updatedAt: "2026-07-24T10:00:00.000Z",
      };
      const store = new CandidateCrmSituationStore(path);
      expect(store.readCrmBackfillCheckpoint()).toBeNull();
      store.writeCrmBackfillCheckpoint(checkpoint);
      expect(store.readCrmBackfillCheckpoint()).toEqual(checkpoint);
      store.close();

      const reopened = new CandidateCrmSituationStore(path);
      expect(reopened.readCrmBackfillCheckpoint()).toEqual(checkpoint);
      reopened.close();
      const database = new DatabaseSync(path, { readOnly: true });
      expect(Number(database.prepare("PRAGMA user_version").get()?.user_version)).toBe(15);
      database.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("migrates legacy v1 and v2 sidecars and rejects a newer schema", () => {
    const directory = mkdtempSync(join(tmpdir(), "nn-situation-migration-"));
    try {
      for (const version of [1, 2]) {
        const path = join(directory, `legacy-v${version}.sqlite`);
        const legacy = new DatabaseSync(path);
        if (version === 1) {
          legacy.exec(`
            CREATE TABLE autoapply_sessions (completed_at TEXT, started_at TEXT);
            CREATE TABLE crm_collection_runs (started_at TEXT);
            CREATE TABLE resume_view_facts (occurred_at TEXT);
            CREATE TABLE message_facts (occurred_at TEXT);
            CREATE TABLE opportunity_stage_events (occurred_at TEXT);
            CREATE TABLE opportunity_latest_stage (opportunity_key TEXT);
            INSERT INTO autoapply_sessions (completed_at, started_at) VALUES ('2026-07-01T10:00:00.000Z', '2026-07-01T09:00:00.000Z');
            PRAGMA user_version=1;
          `);
        } else {
          legacy.exec(`
            CREATE TABLE autoapply_sessions (completed_at TEXT, started_at TEXT);
            INSERT INTO autoapply_sessions (completed_at, started_at) VALUES ('2026-07-01T10:00:00.000Z', '2026-07-01T09:00:00.000Z');
            PRAGMA user_version=2;
          `);
        }
        legacy.close();

        new CandidateCrmSituationStore(path).close();
        const migrated = new DatabaseSync(path);
        expect(Number(migrated.prepare("PRAGMA user_version").get()?.user_version)).toBe(15);
        expect(migrated.prepare("SELECT ended_at, end_reason FROM autoapply_sessions").get()).toMatchObject({ ended_at: "2026-07-01T10:00:00.000Z", end_reason: "completed" });
        migrated.close();
      }

      const newerPath = join(directory, "newer.sqlite");
      const newer = new DatabaseSync(newerPath);
      newer.exec("PRAGMA user_version=99;");
      newer.close();
      const bytesBefore = readFileSync(newerPath);
      expect(() => new CandidateCrmSituationStore(newerPath)).toThrow("candidate_crm_situation_schema_newer_than_runtime");
      expect(readFileSync(newerPath)).toEqual(bytesBefore);
      expect(existsSync(`${newerPath}-wal`)).toBe(false);
      expect(existsSync(`${newerPath}-shm`)).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("refuses a future schema with uncheckpointed WAL without changing any database file", () => {
    const directory = mkdtempSync(join(tmpdir(), "nn-situation-future-wal-"));
    const path = join(directory, "future.sqlite");
    try {
      const script = `const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.argv[1]); db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE future_owner(value TEXT) STRICT; PRAGMA user_version=99; INSERT INTO future_owner VALUES('untouched');"); process.exit(23);`;
      const child = spawnSync(process.execPath, ["-e", script, path], { stdio: "ignore" });
      expect(child.status).toBe(23);
      const paths = [path, `${path}-wal`, `${path}-shm`];
      expect(paths.every(existsSync)).toBe(true);
      const before = new Map(paths.map((file) => [file, readFileSync(file)]));

      expect(() => new CandidateCrmSituationStore(path)).toThrow("candidate_crm_situation_schema_newer_than_runtime");

      for (const file of paths) expect(readFileSync(file)).toEqual(before.get(file));
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("stores pseudonymous identifiers and never persists raw salary text", () => {
    const directory = mkdtempSync(join(tmpdir(), "nn-situation-privacy-"));
    const path = join(directory, "analytics.sqlite");
    try {
      const store = new CandidateCrmSituationStore(path);
      store.ingestRuntimeState(runtimeSession("raw-session-id", START, "raw-vacancy-id", "ROUTE_GOOD", "respond_good_only", undefined, "от 200 000 до 260 000 ₽ на руки"));
      store.close();

      const database = new DatabaseSync(path, { readOnly: true });
      const session = database.prepare("SELECT session_id FROM autoapply_sessions").get() as Record<string, unknown>;
      const vacancy = database.prepare("SELECT vacancy_id, employer_id, salary_raw FROM vacancy_attempts").get() as Record<string, unknown>;
      expect(String(session.session_id)).toMatch(/^[a-f0-9]{64}$/u);
      expect(String(vacancy.vacancy_id)).toMatch(/^[a-f0-9]{64}$/u);
      expect(String(vacancy.employer_id)).toMatch(/^[a-f0-9]{64}$/u);
      expect(vacancy).toMatchObject({ salary_raw: null });
      expect(JSON.stringify({ session, vacancy })).not.toMatch(/raw-session-id|raw-vacancy-id|200 000/u);
      database.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("stores private-safe market capsules and reads null, zero, checks, tags, and salary gaps", () => {
    const directory = mkdtempSync(join(tmpdir(), "nn-situation-market-"));
    const path = join(directory, "analytics.sqlite");
    try {
      const store = new CandidateCrmSituationStore(path);
      const subject = `hh_subject_v2_${"e".repeat(64)}`;
      for (const [index, floor] of [null, 0, 100_000].entries()) {
        const state = runtimeSession(`market-${index}`, `2026-07-01T0${index + 6}:00:00.000Z`, `market-${index}`, "ROUTE_GOOD", "respond_good_only", subject, "200 000 ₽ в месяц") as RuntimeState;
        state.hhVacancyTerminals = [{
          ...state.hhVacancyTerminals[0]!,
          stage1: {
            route: "ROUTE_GOOD",
            pay: {
              buy: index === 2 ? ["TIME", "WINS"] : ["ROLE"],
              floor,
              typical: null,
              dream: null,
              currency: "RUB",
              net: null,
              trust: index === 2 ? "OPEN" : "VAGUE",
              strings: ["BOSS"],
              perks: [{ tag: "TOOL", text: "секретный CRM" }],
              evidence: "секретная цитата",
            },
            facts: { format: "REMOTE", business: "B2B", sector: "секретный сектор", job: "секретная роль", seller: "PRODUCT", load: ["TRACKING"], evidence: "секретный факт" },
            fitDetail: {
              remote: "PASS",
              basePay: index === 0 ? "FAIL" : "PASS",
              noPureCommission: "PASS",
              halal: "PASS",
              leverage: "PASS",
              roleFeasible: "PASS",
              workload: "PASS",
              odds: index === 0 ? "LOW" : "HIGH",
              reasons: index === 0 ? ["PAY_UNKNOWN"] : ["PAY_OK"],
              why: "секретное объяснение",
            },
            derivedRoute: index === 0 ? "ROUTE_BAD" : "ROUTE_GOOD",
            diagnostics: index === 0 ? ["route_checks_conflict"] : undefined,
          },
        }];
        store.ingestRuntimeState(state);
      }

      const analytics = store.readMarketCapsuleAnalytics(
        { from: "2026-07-01T00:00:00.000Z", to: "2026-07-02T00:00:00.000Z" },
        new Set([subject]),
      );
      expect(analytics).toMatchObject({
        sampleSize: 3,
        floor: { knownCount: 1, explicitZeroCount: 1, unknownCount: 1, percentiles: { p50: 100_000 } },
        salaryGap: { sampleSize: 2, positiveGapCount: 2, medianAdvertisedMinimumMinusFloor: 150_000 },
      });
      expect(analytics.checkFailRates.find((check) => check.check === "base_pay")).toMatchObject({ failCount: 1, observedCount: 3 });
      expect(analytics.reasons).toEqual(expect.arrayContaining([{ value: "PAY_OK", count: 2 }, { value: "PAY_UNKNOWN", count: 1 }]));
      expect(analytics.buyCombinations).toContainEqual({ value: "TIME,WINS", count: 1 });
      store.close();

      const database = new DatabaseSync(path, { readOnly: true });
      const marketRows = database.prepare("SELECT * FROM market_capsules").all() as Array<Record<string, unknown>>;
      const serialized = JSON.stringify(marketRows);
      expect(serialized).not.toContain("секрет");
      expect(marketRows.every((row) => typeof row.employer_key === "string" && /^[a-f0-9]{64}$/u.test(row.employer_key))).toBe(true);
      expect(marketRows.flatMap((row) => JSON.parse(String(row.diagnostics)) as string[])).toEqual(["route_checks_conflict"]);
      expect(Object.keys(marketRows[0] ?? {})).not.toEqual(expect.arrayContaining(["evidence", "why", "sector", "job", "perk_text"]));
      expect(database.prepare("SELECT floor FROM market_capsules WHERE floor=0").get()).toMatchObject({ floor: 0 });
      expect(Number(database.prepare("PRAGMA user_version").get()?.user_version)).toBe(15);
      database.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("keeps contract-scoped checks in latest state and append-only timeline history without private labels", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const subject = `hh_subject_v2_${"d".repeat(64)}`;
    const revisions = [
      {
        contractRev: 1,
        confirmedAt: "2026-07-01T06:00:00.000Z",
        source: "compiled" as const,
        checks: [{ slug: "work_format_fit" as const, kind: "HARD" as const, label: "Секретный формат", criterion: "Секретный критерий" }],
      },
      {
        contractRev: 2,
        confirmedAt: "2026-07-01T08:00:00.000Z",
        source: "compiled_edited" as const,
        checks: [{ slug: "values_filter" as const, kind: "HARD" as const, label: "Секретные ценности", criterion: "Другой секретный критерий" }],
      },
    ];
    for (const revision of revisions) {
      store.recordFitContractRevision({
        ...revision,
        candidateProfileId: "candidate",
        profileSha256: `sha256:${"a".repeat(64)}`,
        params: {},
        notes: ["Секретная заметка"],
        compilerPromptHash: null,
        bindingEvidence: [],
      });
      const state = runtimeSession(`contract-${revision.contractRev}`, revision.contractRev === 1 ? "2026-07-01T06:30:00.000Z" : "2026-07-01T08:30:00.000Z", `contract-${revision.contractRev}`, "ROUTE_GOOD", "respond_good_only", subject) as RuntimeState;
      state.sessionSnapshot = {
        ...state.sessionSnapshot!,
        fitContract: {
          contractRev: revision.contractRev,
          candidateProfileId: "candidate",
          profileSha256: `sha256:${"a".repeat(64)}`,
          checks: revision.checks,
          params: {},
        },
      };
      state.hhVacancyTerminals[0]!.stage1 = {
        route: "ROUTE_GOOD",
        fitContractDetail: {
          checks: revision.checks.map((check) => ({ slug: check.slug, kind: check.kind, verdict: revision.contractRev === 1 ? "FAIL" as const : "PASS" as const })),
          odds: "HIGH",
          why: "Коротко.",
        },
        derivedRoute: revision.contractRev === 1 ? "ROUTE_BAD" : "ROUTE_GOOD",
      };
      store.ingestRuntimeState(state);
    }

    const range = { from: "2026-07-01T00:00:00.000Z", to: "2026-07-02T00:00:00.000Z" };
    expect(store.readMarketCapsuleAnalytics(range).personal.checkFailRates).toEqual(expect.arrayContaining([
      expect.objectContaining({ contractRev: 1, check: "work_format_fit", share: expect.objectContaining({ count: 1, denominator: 1 }) }),
      expect.objectContaining({ contractRev: 2, check: "values_filter", share: expect.objectContaining({ count: 0, denominator: 1 }) }),
    ]));
    expect(store.readFitContractTimeline(range).segments).toEqual([
      expect.objectContaining({ contractRev: 1, endsAt: revisions[1]!.confirmedAt, addedSlugs: ["work_format_fit"], removedSlugs: [], evaluatedCount: 1, mostFrequentFail: { slug: "work_format_fit", count: 1 } }),
      expect.objectContaining({ contractRev: 2, endsAt: null, addedSlugs: ["values_filter"], removedSlugs: ["work_format_fit"], evaluatedCount: 1, mostFrequentFail: null }),
    ]);

    const serialized = JSON.stringify(store.readFitContractTimeline(range));
    expect(serialized).not.toMatch(/Секрет/u);
    store.close();
  });

  /*
    Дашборд под конкретного человека. Контракт из четырёх проверок разного
    типа проходит весь путь — запись ревизии, разметка десяти вакансий,
    агрегат, — и на выходе каждая проверка меряется своей меркой: бинарная
    долями, порог числами, шкала ступенями, категория областями.
  */
  it("aggregates every measurement kind into its own personal dashboard card", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const subject = `hh_subject_v2_${"e".repeat(64)}`;
    const bands = ["роста нет", "боковой", "лестница"];
    const checks = [
      { slug: "values_filter" as const, kind: "HARD" as const, measurement: "binary" as const, label: "Польза", criterion: "Не вредить", phrase: "учитывают пользу для общества" },
      { slug: "min_guaranteed_pay" as const, kind: "HARD" as const, measurement: "threshold" as const, unit: "RUB", label: "Оплата", criterion: "От 250000" },
      { slug: "career_fit" as const, kind: "SOFT" as const, measurement: "scale" as const, bands, label: "Развитие", criterion: "Нужен рост", phrase: "предполагают карьерный рост" },
      { slug: "domain_fit" as const, kind: "SOFT" as const, measurement: "category" as const, label: "Сфера", criterion: "Промышленность" },
    ];
    store.recordFitContractRevision({
      contractRev: 7,
      confirmedAt: "2026-07-01T06:00:00.000Z",
      source: "compiled",
      checks,
      candidateProfileId: "candidate",
      profileSha256: `sha256:${"a".repeat(64)}`,
      params: {},
      notes: [],
      compilerPromptHash: null,
      bindingEvidence: [],
    });
    const tags = ["логистика", "логистика", "логистика", "логистика", "логистика", "финтех", "финтех", "финтех", "медицина", "медицина"];
    for (let index = 0; index < 10; index += 1) {
      const pay = 100_000 + index * 30_000;
      const bandIndex = index % 3;
      const state = runtimeSession(`dash-${index}`, `2026-07-01T07:${String(index).padStart(2, "0")}:00.000Z`, `dash-${index}`, "ROUTE_GOOD", "respond_good_only", subject) as RuntimeState;
      state.sessionSnapshot = {
        ...state.sessionSnapshot!,
        fitContract: { contractRev: 7, candidateProfileId: "candidate", profileSha256: `sha256:${"a".repeat(64)}`, checks, params: {} },
      };
      state.hhVacancyTerminals[0]!.stage1 = {
        route: "ROUTE_GOOD",
        fitContractDetail: {
          checks: [
            { slug: "values_filter", kind: "HARD", verdict: index < 5 ? "FAIL" : "PASS" },
            { slug: "min_guaranteed_pay", kind: "HARD", verdict: pay < 250_000 ? "FAIL" : "PASS", value: pay },
            { slug: "career_fit", kind: "SOFT", verdict: bandIndex === 0 ? "FAIL" : bandIndex === 1 ? "PARTIAL" : "PASS", band: bands[bandIndex]! },
            { slug: "domain_fit", kind: "SOFT", verdict: "PASS", tag: tags[index]! },
          ],
          odds: "HIGH",
          why: "Коротко.",
        },
        derivedRoute: "ROUTE_GOOD",
      };
      store.ingestRuntimeState(state);
    }

    const stats = store.readMarketCapsuleAnalytics({ from: "2026-07-01T00:00:00.000Z", to: "2026-07-02T00:00:00.000Z" }).personal.checkStats;
    expect(stats.map((stat) => stat.slug)).toEqual(["values_filter", "min_guaranteed_pay", "career_fit", "domain_fit"]);
    expect(stats[0]).toMatchObject({
      contractRev: 7,
      applicableCount: 10,
      phrase: "учитывают пользу для общества",
      missed: { count: 5, denominator: 10, weightedShare: expect.closeTo(0.5, 6), presentation: "percent" },
      bands: [],
      tags: [],
      numbers: null,
    });
    expect(stats[1]!.numbers).toMatchObject({ unit: "RUB", sampleSize: 10, sufficient: true, p10: 127_000, p50: 235_000, p90: 343_000 });
    /* Ступени — в порядке контракта, а не по популярности. */
    expect(stats[2]!.bands).toEqual([
      { band: "роста нет", share: expect.objectContaining({ count: 4 }) },
      { band: "боковой", share: expect.objectContaining({ count: 3 }) },
      { band: "лестница", share: expect.objectContaining({ count: 3 }) },
    ]);
    expect(stats[2]).toMatchObject({ met: expect.objectContaining({ count: 3 }), partial: expect.objectContaining({ count: 3 }) });
    expect(stats[3]!.tags.map((row) => [row.tag, row.share.count])).toEqual([["логистика", 5], ["финтех", 3], ["медицина", 2]]);
    store.close();
  });

  /*
    Авторское устройство: требования человека разбирает ИИ, и под них тут же
    закладываются колонки. Обработка вакансии их наполняет, дашборд читает
    готовое. Проверяем, что колонки настоящие — их видно в самой базе.
  */
  it("lays a column per criterion when rules are confirmed and fills it while processing", () => {
    const directory = mkdtempSync(join(tmpdir(), "nn-situation-columns-"));
    const path = join(directory, "analytics.sqlite");
    const subject = `hh_subject_v2_${"1".repeat(64)}`;
    const checks = [
      { slug: "values_filter" as const, kind: "HARD" as const, measurement: "binary" as const, label: "Польза", criterion: "Не вредить" },
      { slug: "min_guaranteed_pay" as const, kind: "HARD" as const, measurement: "threshold" as const, unit: "RUB", label: "Оплата", criterion: "От 250000" },
      { slug: "career_fit" as const, kind: "SOFT" as const, measurement: "scale" as const, bands: ["нет", "есть"], label: "Рост", criterion: "Нужен рост" },
      { slug: "domain_fit" as const, kind: "SOFT" as const, measurement: "category" as const, label: "Сфера", criterion: "Промышленность" },
    ];
    try {
      const store = new CandidateCrmSituationStore(path);
      store.recordFitContractRevision({
        contractRev: 9,
        confirmedAt: "2026-08-01T06:00:00.000Z",
        source: "compiled",
        checks,
        candidateProfileId: "candidate",
        profileSha256: `sha256:${"a".repeat(64)}`,
        params: {},
        notes: [],
        compilerPromptHash: null,
        bindingEvidence: [],
      });
      const state = runtimeSession("col-1", "2026-08-01T07:00:00.000Z", "col-1", "ROUTE_MEH", "respond_good_and_meh", subject) as RuntimeState;
      state.sessionSnapshot = {
        ...state.sessionSnapshot!,
        fitContract: { contractRev: 9, candidateProfileId: "candidate", profileSha256: `sha256:${"a".repeat(64)}`, checks, params: {} },
      };
      state.hhVacancyTerminals[0]!.stage1 = {
        route: "ROUTE_MEH",
        fitContractDetail: {
          checks: [
            { slug: "values_filter", kind: "HARD", verdict: "PASS" },
            { slug: "min_guaranteed_pay", kind: "HARD", verdict: "FAIL", value: 180_000 },
            { slug: "career_fit", kind: "SOFT", verdict: "PARTIAL", band: "нет" },
            { slug: "domain_fit", kind: "SOFT", verdict: "PASS", tag: "логистика" },
          ],
          odds: "MID",
          why: "Коротко.",
        },
        derivedRoute: "ROUTE_MEH",
      };
      store.ingestRuntimeState(state);
      store.close();

      const database = new DatabaseSync(path, { readOnly: true });
      const columns = (database.prepare("PRAGMA table_info(market_capsules)").all() as Array<Record<string, unknown>>).map((row) => String(row.name));
      expect(columns).toEqual(expect.arrayContaining([
        "fit_values_filter",
        "fit_min_guaranteed_pay", "fit_min_guaranteed_pay__num",
        "fit_career_fit", "fit_career_fit__band",
        "fit_domain_fit", "fit_domain_fit__tag",
      ]));
      /* Бинарной проверке соседняя колонка не нужна — мерить нечего. */
      expect(columns).not.toContain("fit_values_filter__band");
      expect(columns).not.toContain("checks_json");
      expect(database.prepare(`SELECT fit_values_filter, fit_min_guaranteed_pay, fit_min_guaranteed_pay__num,
        fit_career_fit, fit_career_fit__band, fit_domain_fit, fit_domain_fit__tag FROM market_capsules`).get()).toEqual({
        fit_values_filter: "PASS",
        fit_min_guaranteed_pay: "FAIL",
        fit_min_guaranteed_pay__num: 180_000,
        fit_career_fit: "PARTIAL",
        fit_career_fit__band: "нет",
        fit_domain_fit: "PASS",
        fit_domain_fit__tag: "логистика",
      });
      database.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  /*
    Имя критерия придумывает ИИ по рассказу кандидата, и это имя становится
    именем колонки. Пересборка правил не должна начинать статистику заново:
    та же колонка продолжает наполняться, а новое требование получает свою.
  */
  it("keeps a criterion's own column across a rules rebuild", () => {
    const directory = mkdtempSync(join(tmpdir(), "nn-situation-slug-life-"));
    const path = join(directory, "analytics.sqlite");
    const revision = (contractRev: number, checks: Parameters<CandidateCrmSituationStore["recordFitContractRevision"]>[0]["checks"]) => ({
      contractRev,
      confirmedAt: `2026-08-0${contractRev}T06:00:00.000Z`,
      source: "compiled" as const,
      checks,
      candidateProfileId: "candidate",
      profileSha256: `sha256:${"a".repeat(64)}` as const,
      params: {},
      notes: [],
      compilerPromptHash: null,
      bindingEvidence: [],
    });
    try {
      const store = new CandidateCrmSituationStore(path);
      store.recordFitContractRevision(revision(1, [
        { slug: "kangaroo_protection", kind: "SOFT", measurement: "binary", label: "Защита кенгуру", criterion: "PASS если связано", phrase: "связаны с защитой кенгуру" },
      ]));
      /* Правила пересобраны: то же требование, другая формулировка и другая
         важность — но имя то же, значит и колонка та же. */
      store.recordFitContractRevision(revision(2, [
        { slug: "night_shifts_absent", kind: "HARD", measurement: "binary", label: "Без ночных смен", criterion: "FAIL при ночных сменах" },
        { slug: "kangaroo_protection", kind: "HARD", measurement: "scale", bands: ["не участвуют", "своя программа"], label: "Защита кенгуру", criterion: "Насколько глубоко участвуют" },
      ]));
      store.close();

      const database = new DatabaseSync(path, { readOnly: true });
      const columns = (database.prepare("PRAGMA table_info(market_capsules)").all() as Array<Record<string, unknown>>).map((row) => String(row.name));
      expect(columns.filter((name) => name.startsWith("fit_"))).toEqual([
        "fit_kangaroo_protection",
        "fit_night_shifts_absent",
        "fit_kangaroo_protection__band",
      ]);
      /* Реестр помнит, что значит имя, даже когда ревизия сменилась. */
      expect(database.prepare("SELECT slug,label,measurement FROM contract_check_names ORDER BY slug").all()).toEqual([
        { slug: "kangaroo_protection", label: "Защита кенгуру", measurement: "scale" },
        { slug: "night_shifts_absent", label: "Без ночных смен", measurement: "binary" },
      ]);
      database.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("moves an existing database from the packed blob into columns without losing a verdict", () => {
    const directory = mkdtempSync(join(tmpdir(), "nn-situation-column-migration-"));
    const path = join(directory, "analytics.sqlite");
    const subject = `hh_subject_v2_${"2".repeat(64)}`;
    const checks = [{ slug: "career_fit" as const, kind: "SOFT" as const, measurement: "scale" as const, bands: ["нет", "есть"], label: "Рост", criterion: "Нужен рост" }];
    try {
      const store = new CandidateCrmSituationStore(path);
      store.recordFitContractRevision({
        contractRev: 5,
        confirmedAt: "2026-08-01T06:00:00.000Z",
        source: "compiled",
        checks,
        candidateProfileId: "candidate",
        profileSha256: `sha256:${"a".repeat(64)}`,
        params: {},
        notes: [],
        compilerPromptHash: null,
        bindingEvidence: [],
      });
      const state = runtimeSession("mig-1", "2026-08-01T07:00:00.000Z", "mig-1", "ROUTE_MEH", "respond_good_and_meh", subject) as RuntimeState;
      state.sessionSnapshot = {
        ...state.sessionSnapshot!,
        fitContract: { contractRev: 5, candidateProfileId: "candidate", profileSha256: `sha256:${"a".repeat(64)}`, checks, params: {} },
      };
      state.hhVacancyTerminals[0]!.stage1 = {
        route: "ROUTE_MEH",
        fitContractDetail: { checks: [{ slug: "career_fit", kind: "SOFT", verdict: "PARTIAL", band: "есть" }], odds: "MID", why: "Коротко." },
        derivedRoute: "ROUTE_MEH",
      };
      store.ingestRuntimeState(state);
      store.close();

      /* Откатываем строку к тому виду, в каком она лежит у уже работающего
         кандидата: свёрток на месте, колонок ещё нет. */
      const legacy = new DatabaseSync(path);
      legacy.exec("ALTER TABLE market_capsules ADD COLUMN checks_json TEXT");
      legacy.prepare("UPDATE market_capsules SET checks_json=?").run(JSON.stringify([{ slug: "career_fit", verdict: "PARTIAL", band: "есть" }]));
      legacy.exec("ALTER TABLE market_capsules DROP COLUMN fit_career_fit");
      legacy.exec("ALTER TABLE market_capsules DROP COLUMN fit_career_fit__band");
      legacy.exec("PRAGMA user_version=13");
      legacy.close();

      const migrated = new CandidateCrmSituationStore(path);
      const stats = migrated.readMarketCapsuleAnalytics({ from: "2026-08-01T00:00:00.000Z", to: "2026-08-02T00:00:00.000Z" }).personal.checkStats;
      expect(stats).toEqual([expect.objectContaining({
        slug: "career_fit",
        measurement: "scale",
        partial: expect.objectContaining({ count: 1 }),
        bands: [{ band: "есть", share: expect.objectContaining({ count: 1 }) }],
      })]);
      migrated.close();

      const database = new DatabaseSync(path, { readOnly: true });
      expect((database.prepare("PRAGMA table_info(market_capsules)").all() as Array<Record<string, unknown>>).map((row) => String(row.name)))
        .not.toContain("checks_json");
      database.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("still builds cards for a contract confirmed before measurements existed", () => {
    const directory = mkdtempSync(join(tmpdir(), "nn-situation-legacy-contract-"));
    const path = join(directory, "analytics.sqlite");
    const subject = `hh_subject_v2_${"f".repeat(64)}`;
    const checks = [{ slug: "work_format_fit" as const, kind: "HARD" as const, label: "Формат", criterion: "Только удалённо" }];
    try {
      const first = new CandidateCrmSituationStore(path);
      first.recordFitContractRevision({
        contractRev: 3,
        confirmedAt: "2026-07-01T06:00:00.000Z",
        source: "manual",
        checks,
        candidateProfileId: "candidate",
        profileSha256: `sha256:${"a".repeat(64)}`,
        params: {},
        notes: [],
        compilerPromptHash: null,
        bindingEvidence: [],
      });
      first.close();
      /* Ревизия, записанная сборкой до типизации: мерок в ней нет. */
      const raw = new DatabaseSync(path);
      raw.exec("UPDATE contract_revisions SET checks_meta_json=NULL");
      raw.close();

      const store = new CandidateCrmSituationStore(path);
      const state = runtimeSession("legacy-1", "2026-07-01T07:00:00.000Z", "legacy-1", "ROUTE_BAD", "respond_good_only", subject) as RuntimeState;
      state.sessionSnapshot = {
        ...state.sessionSnapshot!,
        fitContract: { contractRev: 3, candidateProfileId: "candidate", profileSha256: `sha256:${"a".repeat(64)}`, checks, params: {} },
      };
      state.hhVacancyTerminals[0]!.stage1 = {
        route: "ROUTE_BAD",
        fitContractDetail: { checks: [{ slug: "work_format_fit", kind: "HARD", verdict: "FAIL" }], odds: "LOW", why: "Офис." },
        derivedRoute: "ROUTE_BAD",
      };
      store.ingestRuntimeState(state);

      expect(store.readMarketCapsuleAnalytics({ from: "2026-07-01T00:00:00.000Z", to: "2026-07-02T00:00:00.000Z" }).personal.checkStats).toEqual([
        /* Имя берётся из реестра — то самое, что человек видел в контракте,
           а не подстановка из шаблонов. */
        expect.objectContaining({ slug: "work_format_fit", measurement: "binary", label: "Формат", phrase: null, missed: expect.objectContaining({ count: 1 }) }),
      ]);
      store.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("keeps market money percentiles separated by currency", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    for (const [index, input] of [
      { currency: "RUB", floor: 100_000, salary: "200 000 ₽ в месяц" },
      { currency: "USD", floor: 2_000, salary: "5 000 $ в месяц" },
    ].entries()) {
      const state = runtimeSession(`currency-${index}`, `2026-07-01T0${index + 6}:00:00.000Z`, `currency-${index}`, "ROUTE_GOOD", "respond_good_only", undefined, input.salary) as RuntimeState;
      state.hhVacancyTerminals[0]!.stage1 = {
        route: "ROUTE_GOOD",
        pay: {
          buy: ["ROLE"], floor: input.floor, typical: null, dream: null, currency: input.currency,
          net: null, trust: "OPEN", strings: [], perks: [], evidence: null,
        },
      };
      store.ingestRuntimeState(state);
    }

    const analytics = store.readMarketCapsuleAnalytics({
      from: "2026-07-01T00:00:00.000Z",
      to: "2026-07-02T00:00:00.000Z",
    });
    expect(analytics.floor.percentiles.p50).toBeNull();
    expect(analytics.floor.byCurrency).toEqual([
      expect.objectContaining({ currency: "RUB", knownCount: 1, percentiles: expect.objectContaining({ p50: 100_000 }) }),
      expect.objectContaining({ currency: "USD", knownCount: 1, percentiles: expect.objectContaining({ p50: 2_000 }) }),
    ]);
    expect(analytics.salaryGap.medianAdvertisedMinimumMinusFloor).toBeNull();
    expect(analytics.salaryGap.byCurrency).toEqual([
      expect.objectContaining({ currency: "RUB", sampleSize: 1, medianAdvertisedMinimumMinusFloor: 100_000 }),
      expect.objectContaining({ currency: "USD", sampleSize: 1, medianAdvertisedMinimumMinusFloor: 3_000 }),
    ]);
    store.close();
  });

  it("builds weighted archetypes, keeps pipeline loss out of UNSTATED, gates small samples, and ranks weekly targets", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const inputs = [
      ...Array.from({ length: 8 }, (_, index) => ({
        employerId: "employer-a", buy: "ROLE" as const, floor: 100_000 + index * 10_000,
        trust: "OPEN" as const, format: "REMOTE" as const, strings: ["TEAM" as const],
      })),
      ...Array.from({ length: 2 }, () => ({
        employerId: "employer-b", buy: "TIME" as const, floor: 0,
        trust: "VAGUE" as const, format: "CHOICE" as const, strings: ["BOSS" as const],
      })),
      {
        employerId: "employer-c", buy: "WINS" as const, floor: null,
        trust: "HYPE" as const, format: "UNSTATED" as const, strings: ["TRAP" as const],
      },
      {
        employerId: "employer-d", buy: "UNITS" as const, floor: 90_000,
        trust: "OPEN" as const, format: null, strings: [] as const,
      },
    ];
    for (const [index, input] of inputs.entries()) {
      const startedAt = new Date(Date.parse("2026-07-01T00:00:00.000Z") + index * 60_000).toISOString();
      const state = runtimeSession(`portfolio-${index}`, startedAt, `portfolio-${index}`, "ROUTE_GOOD", "respond_good_only", undefined) as RuntimeState;
      const terminal = state.hhVacancyTerminals[0]!;
      terminal.vacancySnapshot = { ...terminal.vacancySnapshot!, employerId: input.employerId };
      terminal.stage1 = {
        route: "ROUTE_GOOD",
        pay: {
          buy: [input.buy],
          floor: input.floor,
          typical: null,
          dream: typeof input.floor === "number" && input.floor > 0 ? input.floor * 2 : null,
          currency: "RUB",
          net: null,
          trust: input.trust,
          strings: [...input.strings],
          perks: [],
          evidence: null,
        },
        ...(input.format ? {
          facts: {
            format: input.format,
            business: "B2B",
            sector: null,
            job: null,
            seller: "PRODUCT",
            load: [],
            evidence: null,
          },
        } : {}),
        fitDetail: {
          remote: "PASS",
          basePay: "PASS",
          noPureCommission: "PASS",
          halal: "PASS",
          leverage: "PASS",
          roleFeasible: "PASS",
          workload: "PASS",
          odds: "HIGH",
          reasons: ["LEVERAGE_FIT"],
          why: "Подходит.",
        },
        derivedRoute: "ROUTE_GOOD",
        ...(input.format ? {} : { diagnostics: ["facts_block_missing" as const] }),
      };
      store.ingestRuntimeState(state);
    }

    const market = store.readMarketCapsuleAnalytics({
      from: "2026-07-01T00:00:00.000Z",
      to: "2026-07-02T00:00:00.000Z",
    });
    expect(market.health).toMatchObject({
      totalEvaluated: 12,
      payRecognized: 12,
      factsRecognized: 11,
      fitDetailRecognized: 12,
      diagnostics: [{ code: "facts_block_missing", count: 1 }],
    });
    expect(market.portfolio).toMatchObject({ eligibleCount: 12, weightedTotal: 4.6, coveredShare: 3.6 / 4.6 });
    expect(market.portfolio.groups).toHaveLength(4);
    expect(market.portfolio.groups[0]).toMatchObject({
      kind: "archetype",
      name: "Платят за роль, оклад назван, условия ясны",
      share: { count: 8, denominator: 12, presentation: "percent" },
      floorBands: [{ currency: "RUB", sampleSize: 8, sufficient: true, p50: 135_000 }],
    });
    expect(market.portfolio.groups[0]!.share.weightedShare).toBeCloseTo(1.6 / 4.6);
    expect(market.portfolio.groups.at(-1)).toMatchObject({ kind: "tail", name: "Остальные сделки", share: { count: 1 } });
    expect(market.portfolio.groups.at(-1)!.share.weightedShare).toBeCloseTo(1 / 4.6);
    expect(market.format).toEqual(expect.arrayContaining([{ value: "UNSTATED", count: 1 }]));
    expect(market.format).not.toEqual(expect.arrayContaining([{ value: "UNKNOWN", count: 1 }]));
    expect(market.guaranteedFloor.bands).toEqual([expect.objectContaining({ currency: "RUB", sampleSize: 9, sufficient: true })]);
    expect(market.personal.targets).toHaveLength(10);
    expect(market.personal.targets[0]).toMatchObject({ score: 8, bonuses: expect.arrayContaining(["STRONG_FLOOR", "REMOTE", "OPEN"]) });
    store.close();
  });

  it("returns counts and no percentile values below the configured sample gates", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const state = runtimeSession("small-market", START, "small-market", "ROUTE_GOOD", "respond_good_only", `hh_subject_v2_${"f".repeat(64)}`) as RuntimeState;
    state.hhVacancyTerminals[0]!.stage1 = {
      route: "ROUTE_GOOD",
      pay: {
        buy: ["ROLE"], floor: 100_000, typical: null, dream: 200_000, currency: "RUB",
        net: null, trust: "OPEN", strings: [], perks: [], evidence: null,
      },
    };
    store.ingestRuntimeState(state);
    store.syncMarketCapsuleMetadata([{
      accountSpaceId: "hh-1",
      vacancyId: "small-market",
      employerId: "99",
      stage1Diagnostics: ["facts_block_missing"],
    }]);
    const market = store.readMarketCapsuleAnalytics({ from: "2026-07-01T00:00:00.000Z", to: "2026-07-02T00:00:00.000Z" });
    expect(market.health.diagnostics).toEqual([expect.objectContaining({ code: "facts_block_missing", count: 1 })]);
    expect(market.portfolio.groups[0]?.share).toMatchObject({ presentation: "count", count: 1, denominator: 1 });
    expect(market.guaranteedFloor.bands[0]).toMatchObject({
      sampleSize: 1,
      minimumSampleSize: 8,
      sufficient: false,
      p10: null,
      p25: null,
      p50: null,
      p75: null,
      p90: null,
    });
    expect(market.portfolio.groups[0]?.dreamToFloor).toMatchObject({ sampleSize: 1, minimumSampleSize: 5, sufficient: false, value: null });
    store.close();
  });

  it("indexes evaluated and applied ranges used by long history queries", () => {
    const directory = mkdtempSync(join(tmpdir(), "nn-situation-query-plan-"));
    const path = join(directory, "analytics.sqlite");
    try {
      new CandidateCrmSituationStore(path).close();
      const database = new DatabaseSync(path, { readOnly: true });
      const evaluatedPlan = database.prepare("EXPLAIN QUERY PLAN SELECT * FROM vacancy_attempts WHERE evaluated_at>=? AND evaluated_at<? ORDER BY evaluated_at").all(START, END).map((row) => String(row.detail)).join("\n");
      const appliedPlan = database.prepare("EXPLAIN QUERY PLAN SELECT COUNT(*) FROM vacancy_attempts WHERE applied_at>=? AND applied_at<? AND resume_key IS NOT NULL").all(START, END).map((row) => String(row.detail)).join("\n");
      const indexes = database.prepare("PRAGMA index_list(vacancy_attempts)").all().map((row) => String(row.name));
      database.close();

      expect(indexes).toEqual(expect.arrayContaining(["vacancy_attempts_evaluated_idx", "vacancy_attempts_applied_idx"]));
      expect(evaluatedPlan).toContain("vacancy_attempts_evaluated_idx");
      expect(appliedPlan).toContain("vacancy_attempts_applied_idx");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("pages the complete resume-view timeline with a stable keyset cursor", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestCrmRun(Array.from({ length: 7 }, (_, index) => entity("resume_view", `timeline-${index}`, {
      resumeHash: "resume-a",
      date: new Date(Date.UTC(2026, 6, 1, 9, index)).toISOString(),
      view: { employerId: String(index), employerName: `Company ${index}`, time: `09:0${index}`, count: index + 1 },
    })), summary("timeline", "2026-07-01T10:00:00.000Z"));

    const query = { from: "2026-07-01T00:00:00.000Z", to: "2026-07-02T00:00:00.000Z", limit: 3 };
    const first = store.readResumeViewTimeline(query);
    const second = store.readResumeViewTimeline({ ...query, after: first.nextCursor ?? undefined });
    const third = store.readResumeViewTimeline({ ...query, after: second.nextCursor ?? undefined });

    expect([...first.rows, ...second.rows, ...third.rows].map((row) => row.viewCount)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(first.nextCursor).not.toBeNull();
    expect(second.nextCursor).not.toBeNull();
    expect(third.nextCursor).toBeNull();
    store.close();
  });

  it("does not invent a current timestamp for a resume view with an unknown provider date", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestCrmRun([
      entity("resume_view", "unknown-date", {
        resumeHash: "resume-a",
        date: null,
        dateLabel: "неизвестная дата",
        view: { employerId: "99", employerName: "ACME", time: "09:30", count: 1 },
      }),
    ], summary("unknown-date", "2026-07-01T10:00:00.000Z"));

    const page = store.readResumeViewTimeline({ from: "2026-07-01T00:00:00.000Z", to: "2026-07-02T00:00:00.000Z", limit: 10 });
    expect(page.rows).toEqual([]);
    store.close();
  });

  it("retracts an undisclosed grouped remainder after HH reveals all exact view times", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const exact = (index: number, time: string) => entity("resume_view", `hh-1:resume_view:resume-a:2026-07-01:99:${time}:${index}`, {
      resumeHash: "resume-a", date: "2026-07-01", precision: "exact", view: { employerId: "99", employerName: "ACME", time, count: 1 },
    });
    const groupedKey = "hh-1:resume_view:resume-a:2026-07-01:99:grouped";
    store.ingestCrmRun([
      exact(0, "09:00"),
      entity("resume_view", groupedKey, { resumeHash: "resume-a", date: "2026-07-01", precision: "grouped", view: { employerId: "99", employerName: "ACME", time: null, count: 2 } }),
    ], summary("partial-disclosure", "2026-07-01T12:00:00.000Z"));
    store.ingestCrmRun([
      exact(0, "09:00"), exact(1, "10:00"), exact(2, "11:00"),
      entity("resume_view", groupedKey, { resumeHash: "resume-a", date: "2026-07-01", precision: "grouped", retracted: true, view: { employerId: "99", employerName: "ACME", time: null, count: 0 } }),
    ], summary("full-disclosure", "2026-07-01T13:00:00.000Z"));

    const page = store.readResumeViewTimeline({ from: "2026-07-01T00:00:00.000Z", to: "2026-07-02T00:00:00.000Z", limit: 20 });
    expect(page.rows.reduce((total, row) => total + row.viewCount, 0)).toBe(3);
    store.close();
  });

  it("replaces exact view details when HH later exposes only the grouped daily total", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const exact = (index: number, time: string) => entity("resume_view", `hh-1:resume_view:resume-a:2026-07-01:99:${time}:${index}`, {
      resumeHash: "resume-a", date: "2026-07-01", precision: "exact", sourceCompleteness: "complete",
      view: { employerId: "99", employerName: "ACME", time, count: 1 },
    });
    store.ingestCrmRun([
      exact(0, "09:00"), exact(1, "10:00"), exact(2, "11:00"),
      entity("resume_view", "hh-1:resume_view:resume-a:2026-07-01:99:grouped", {
        resumeHash: "resume-a", date: "2026-07-01", precision: "grouped", retracted: true, sourceCompleteness: "complete",
        view: { employerId: "99", employerName: "ACME", time: null, count: 0 },
      }),
    ], summary("exact-details", "2026-07-01T12:00:00.000Z"));
    store.ingestCrmRun([
      { ...entity("resume_view", "hh-1:resume_view:resume-a:2026-07-01:99:grouped", {
        resumeHash: "resume-a", date: "2026-07-01", precision: "grouped", sourceCompleteness: "complete",
        view: { employerId: "99", employerName: "ACME", time: null, count: 3 },
      }), observedAt: "2026-07-10T12:00:00.000Z" },
    ], summary("grouped-total", "2026-07-10T12:00:00.000Z"));

    const page = store.readResumeViewTimeline({ from: "2026-07-01T00:00:00.000Z", to: "2026-07-02T00:00:00.000Z", limit: 20 });
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0]).toMatchObject({ viewCount: 3, approximate: true });
    store.close();

    const rebuilt = new CandidateCrmSituationStore(":memory:");
    rebuilt.backfillCrmEntities([
      ...["09:00", "10:00", "11:00"].map((time, index) => ({ ...exact(index, time), observedAt: "2026-07-01T12:00:00.000Z" })),
      { ...entity("resume_view", "hh-1:resume_view:resume-a:2026-07-01:99:grouped", {
        resumeHash: "resume-a", date: "2026-07-01", precision: "grouped", sourceCompleteness: "complete",
        view: { employerId: "99", employerName: "ACME", time: null, count: 3 },
      }), observedAt: "2026-07-10T12:00:00.000Z" },
    ], new Map());
    const rebuiltPage = rebuilt.readResumeViewTimeline({ from: "2026-07-01T00:00:00.000Z", to: "2026-07-02T00:00:00.000Z", limit: 20 });
    expect(rebuiltPage.rows).toHaveLength(1);
    expect(rebuiltPage.rows[0]).toMatchObject({ viewCount: 3, approximate: true });
    rebuilt.close();
  });

  it("replaces stale resume-view facts after a complete lifetime snapshot", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestCrmRun([
      entity("resume_view", "old-view", {
        resumeHash: "resume-a", date: "2026-06-30", precision: "grouped",
        view: { employerId: "98", employerName: "Old company", count: 4, time: null },
      }),
    ], summary("old-snapshot", "2026-07-01T08:00:00.000Z"));
    store.ingestCrmRun([
      { ...entity("resume_view", "current-view", {
        resumeHash: "resume-a", date: "2026-07-01", precision: "exact",
        view: { employerId: "99", employerName: "Current company", count: 1, time: "09:30" },
      }), observedAt: "2026-07-01T10:00:00.000Z" },
      {
        ...entity("resume_metric_snapshot", "hh-1:resume_metric_snapshot:resume-a:resume_history_snapshot", {
          resumeHash: "resume-a",
          capturedAt: "2026-07-01T10:00:00.000Z",
          historySnapshotComplete: true,
          historyTotalViews: 1,
          historyObservedViews: 1,
          sourceSurface: "resume_history",
          sourceCompleteness: "complete",
        }),
        observedAt: "2026-07-01T10:00:00.000Z",
      },
    ], summary("complete-snapshot", "2026-07-01T10:00:00.000Z"));

    const page = store.readResumeViewTimeline({
      from: "2026-06-01T00:00:00.000Z",
      to: "2026-07-02T00:00:00.000Z",
      limit: 20,
    });
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0]).toMatchObject({ viewCount: 1 });
    store.close();
  });

  it("migrates v4 vacancy duplicates to one row per HH identity", () => {
    const directory = mkdtempSync(join(tmpdir(), "nn-situation-v4-vacancies-"));
    const path = join(directory, "analytics.sqlite");
    try {
      const legacy = new DatabaseSync(path);
      legacy.exec(`
        CREATE TABLE autoapply_sessions (
          session_id TEXT PRIMARY KEY, account_space_hash TEXT NOT NULL, hh_subject_hash TEXT, response_policy TEXT NOT NULL
        ) STRICT;
        CREATE TABLE vacancy_attempts (
          session_id TEXT NOT NULL REFERENCES autoapply_sessions(session_id) ON DELETE CASCADE,
          vacancy_id TEXT NOT NULL, employer_id TEXT, collected_at TEXT NOT NULL, evaluated_at TEXT, route TEXT, terminal_kind TEXT,
          resume_key TEXT, salary_raw TEXT, salary_minimum INTEGER, salary_maximum INTEGER, salary_midpoint INTEGER,
          salary_currency TEXT, salary_period TEXT, salary_gross INTEGER, applied_at TEXT, viewed_at TEXT, contacted_at TEXT,
          interview_at TEXT, offer_at TEXT, PRIMARY KEY(session_id, vacancy_id)
        ) STRICT;
        INSERT INTO autoapply_sessions VALUES ('session-a1', 'space-a1', 'subject-a', 'respond_good_only');
        INSERT INTO autoapply_sessions VALUES ('session-a2', 'space-a2', 'subject-a', 'respond_good_only');
        INSERT INTO autoapply_sessions VALUES ('session-b', 'space-b', 'subject-b', 'respond_good_only');
        INSERT INTO vacancy_attempts (session_id, vacancy_id, collected_at, evaluated_at, route, terminal_kind, applied_at)
          VALUES ('session-a1', 'vacancy', '2026-07-01T08:00:00.000Z', '2026-07-01T08:10:00.000Z', 'ROUTE_GOOD', 'sent_confirmed', '2026-07-01T08:12:00.000Z');
        INSERT INTO vacancy_attempts (session_id, vacancy_id, collected_at, evaluated_at, route, terminal_kind)
          VALUES ('session-a2', 'vacancy', '2026-07-01T09:00:00.000Z', '2026-07-01T09:10:00.000Z', 'ROUTE_BAD', 'route_bad');
        INSERT INTO vacancy_attempts (session_id, vacancy_id, collected_at, evaluated_at, route, terminal_kind)
          VALUES ('session-b', 'vacancy', '2026-07-01T10:00:00.000Z', '2026-07-01T10:10:00.000Z', 'ROUTE_BAD', 'route_bad');
        PRAGMA user_version=4;
      `);
      legacy.close();

      new CandidateCrmSituationStore(path).close();
      const migrated = new DatabaseSync(path, { readOnly: true });
      expect(Number(migrated.prepare("PRAGMA user_version").get()?.user_version)).toBe(15);
      expect(Number(migrated.prepare("SELECT COUNT(*) AS count FROM vacancy_attempts").get()?.count)).toBe(2);
      expect(migrated.prepare("SELECT route, applied_at FROM vacancy_attempts WHERE owner_key='subject:subject-a'").get()).toMatchObject({
        route: "ROUTE_GOOD",
        applied_at: "2026-07-01T08:12:00.000Z",
      });
      migrated.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("preserves legacy v3 CRM history and replaces retained duplicates during encrypted backfill", () => {
    const directory = mkdtempSync(join(tmpdir(), "nn-situation-v3-rebuild-"));
    const path = join(directory, "analytics.sqlite");
    let store: CandidateCrmSituationStore | null = null;
    try {
      new CandidateCrmSituationStore(path).close();
      const subject = `hh_subject_v2_${"a".repeat(64)}`;
      const subjectHash = createHash("sha256").update(subject).digest("hex");
      const legacyOccurredAt = new Date(2026, 6, 1, 9, 30, 0, 0).toISOString();
      const legacy = new DatabaseSync(path);
      legacy.prepare(`INSERT INTO resume_view_facts
        (event_key, account_space_hash, hh_subject_hash, resume_key, employer_id, company_key, occurred_at, view_count, approximate)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0)`).run("legacy-event", "legacy-space", subjectHash, "hash-1", "99", "hh:99", legacyOccurredAt);
      legacy.exec("PRAGMA user_version=3");
      legacy.close();

      store = new CandidateCrmSituationStore(path);
      const beforeBackfill = store.readAnalytics(
        { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
        { now: "2026-07-02T00:00:00.000Z", subjectKeys: new Set([subject]) },
      );
      expect(beforeBackfill.resumePerformance[0]?.views).toBe(1);
      store.backfillCrmEntities([
        entity("resume_view", "view", { resumeHash: "hash-1", date: "2026-07-01", view: { employerId: "99", employerName: "ACME", count: 1, time: "09:30" } }),
      ], new Map([["hh-1", subject]]));
      const analytics = store.readAnalytics(
        { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
        { now: "2026-07-02T00:00:00.000Z", subjectKeys: new Set([subject]) },
      );
      expect(analytics.resumePerformance[0]?.views).toBe(1);
      store.close();
      store = null;
    } finally {
      store?.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("archives runtime and CRM facts idempotently and builds bounded analytics", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const base = createInitialRuntimeState("session-1", START);
    const state = {
      ...base,
      sessionState: "done" as const,
      events: [
        { eventId: "start", sessionId: "session-1", correlationId: "corr", type: "SESSION_STARTED", occurredAt: START, payload: {} },
        { eventId: "done", sessionId: "session-1", correlationId: "corr", type: "SESSION_DONE", occurredAt: END, payload: {} },
      ],
      hhQueueCandidates: [{ sourceId: "source", sourceAttributionKey: "page", vacancyId: "123", canonicalUrl: "https://hh.ru/vacancy/123", employerId: "99" }],
      hhVacancyTerminals: [{
        terminalRecordId: "terminal-1", sessionId: "session-1", vacancyId: "123", terminalKind: "sent_confirmed" as const,
        reasonCode: "sent", recordedAt: "2026-07-01T09:20:00.000Z", evidenceRefs: [], route: "ROUTE_GOOD" as const,
        fitCapsule: { salary: "от 200 000 до 260 000 ₽ на руки" }, selectedResumeId: "resume-5",
        vacancySnapshot: { vacancyId: "123", sourceId: "source", url: "https://hh.ru/vacancy/123", title: "Role", employerId: "99", descriptionText: "Text", salary: "от 200 000 до 260 000 ₽ на руки", observedAt: "2026-07-01T09:10:00.000Z" },
      }],
      responseLedger: { sessionId: "session-1", records: [] },
    };
    store.ingestRuntimeState(state);
    store.ingestRuntimeState(state);

    const entities: CandidateCrmEntityInput[] = [
      entity("negotiation", "neg-1", { negotiationTopicId: "topic-1", vacancyId: "123", employerId: "99", employerName: "ACME", chatId: "chat-1", resumeId: "resume-5", providerState: "INTERVIEW", viewedByOpponent: true }),
      entity("message", "msg-1", { chatId: "chat-1", messageId: "m1", actorKind: "recruiter", createdAt: "2026-07-01T09:40:00.000Z" }),
      entity("message", "msg-2", { chatId: "chat-1", messageId: "m2", actorKind: "automation", createdAt: "2026-07-01T09:41:00.000Z" }),
      entity("resume_view", "view-1", { resumeHash: "hash-1", date: "2026-07-01T09:00:00.000Z", view: { employerId: "99", employerName: "ACME", count: 2, time: "09:30" } }),
      entity("resume_view", "view-2", { resumeHash: "hash-1", date: "2026-07-01T09:00:00.000Z", view: { employerId: "100", employerName: "VIEW ONLY", count: 3, time: "09:35" } }),
    ];
    const summary = { event: "candidate_crm_collection_completed" as const, runId: "run-1", startedAt: "2026-07-01T09:45:00.000Z", finishedAt: "2026-07-01T09:46:00.000Z", lookbackDays: 14, collectionKind: "activity" as const, accountCount: 1, observedEntities: 3, status: "completed" as const, errors: [] };
    store.ingestCrmRun(entities, summary);
    store.ingestCrmRun(entities, summary);

    const analytics = store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "Europe/Moscow" },
      {
        now: "2026-07-02T00:00:00.000Z",
        resumeLabels: new Map([[candidateSituationResumeKey("hash-1"), "Head of Sales"]]),
        companies: new Map([[candidateSituationCompanyKey("99", "ACME"), { companyId: "company-99", label: "ACME" }]]),
      },
    );
    expect(analytics.coverage).toMatchObject({ runtimeSessionCount: 1, crmCollectionCount: 1 });
    expect(Object.fromEntries(analytics.funnel.stages.map((stage) => [stage.stage, stage.count]))).toMatchObject({ taken_into_work: 1, eligible: 1, applied: 1, seen: 1, replied: 1, negotiations: 0 });
    expect(analytics.salary).toMatchObject({ knownCount: 1, unknownCount: 0, median: 230_000 });
    expect(analytics.companyRanking.rows[0]).toMatchObject({ companyId: "company-99", label: "ACME", views: 2, humanMessages: 1, bestStage: "human_contact" });
    expect(analytics.companyRanking.total).toBe(1);
    expect(analytics.portfolio.activeCompanyCount).toBe(2);
    expect(analytics.resumePerformance).toContainEqual(expect.objectContaining({ label: "Head of Sales", views: 5 }));
    expect(analytics.resumePerformance).toHaveLength(1);
    expect(analytics.unmappedResumeOutcomes).toMatchObject({ applications: 1, interviews: 0, reason: "resume_id_hash_alias_unverified" });
    expect(analytics.funnel.messageDistribution).toEqual({ people: 1, bots: 1 });
    store.close();
  });

  it("backfills retained encrypted CRM facts without inventing a collection run", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    store.backfillCrmEntities([
      entity("negotiation", "legacy-neg", { negotiationTopicId: "legacy-topic", vacancyId: "123", employerId: "99", employerName: "ACME", chatId: "legacy-chat", providerState: "INTERVIEW" }),
      entity("message", "legacy-message", { chatId: "legacy-chat", messageId: "legacy-message", actorKind: "recruiter", text: "Приглашаем на интервью", createdAt: "2026-07-01T09:40:00.000Z" }),
      entity("resume_view", "legacy-view", { resumeHash: "hash-1", date: "2026-07-01", view: { employerId: "99", employerName: "ACME", count: 1, time: "09:30" } }),
    ], new Map([["hh-1", subject]]));

    const analytics = store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      { now: "2026-07-02T00:00:00.000Z", subjectKeys: new Set([subject]) },
    );
    expect(analytics.coverage.crmCollectionCount).toBe(0);
    expect(analytics.companyRanking.rows[0]).toMatchObject({ views: 1, humanMessages: 1, bestStage: "human_contact" });
    store.close();
  });

  it("keeps open salary bounds out of the comparable midpoint histogram", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestRuntimeState(runtimeSession("open-salary", START, "salary-open", "ROUTE_GOOD", "respond_good_only", undefined, "от 200 000 ₽ в месяц"));

    const analytics = store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      { now: "2026-07-02T00:00:00.000Z" },
    );

    expect(analytics.salary).toMatchObject({ knownCount: 0, unknownCount: 1, median: null });
    expect(analytics.salary.coverage.openBoundCount).toBe(1);
    expect(analytics.salary.bins).toEqual([]);
    store.close();
  });

  it("cohorts salary Fit Capsules by evaluation time rather than link collection time", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestRuntimeState(runtimeSession("salary-range", "2026-07-01T08:00:00.000Z", "salary-range", "ROUTE_GOOD", "respond_good_only"));

    const analytics = store.readAnalytics({
      range: { kind: "custom", from: "2026-07-01T08:10:00.000Z", to: "2026-07-01T09:00:00.000Z" },
      salaryScope: "good",
      timeZone: "UTC",
    });

    expect(analytics.funnel.cohortSize).toBe(1);
    expect(analytics.routeTrend).toEqual([{ date: "2026-07-01", good: 1, meh: 0, bad: 0 }]);
    expect(analytics.salary).toMatchObject({ knownCount: 1, unknownCount: 0, median: 200_000 });
    store.close();
  });

  it("projects the funnel route breakdown and counts only terminal processing errors", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestRuntimeState(runtimeSession("route-good", "2026-07-01T08:00:00.000Z", "good", "ROUTE_GOOD", "respond_good_only"));
    store.ingestRuntimeState(runtimeSession("route-meh", "2026-07-01T09:00:00.000Z", "meh", "ROUTE_MEH", "respond_good_and_meh"));
    store.ingestRuntimeState(runtimeSession("route-bad", "2026-07-01T10:00:00.000Z", "bad", "ROUTE_BAD", "respond_good_only"));
    const errorSession = runtimeSession("route-error", "2026-07-01T11:00:00.000Z", "error", "ROUTE_GOOD", "respond_good_only");
    store.ingestRuntimeState({
      ...errorSession,
      hhVacancyTerminals: [{
        ...errorSession.hhVacancyTerminals[0]!,
        route: undefined,
        terminalKind: "local_error_before_submit",
        reasonCode: "page_agent_timeout",
      }],
    });

    const analytics = store.readAnalytics({
      range: { kind: "custom", from: "2026-07-01T00:00:00.000Z", to: "2026-07-02T00:00:00.000Z" },
      salaryScope: "good",
      timeZone: "UTC",
    });

    expect(analytics.funnel.routeDistribution).toEqual({ good: 1, meh: 1, bad: 1, errors: 1 });
    store.close();
  });

  it("shows known resumes with zero views in the selected period", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const viewedResume = candidateSituationResumeKey("hash-viewed");
    const quietResume = candidateSituationResumeKey("hash-quiet");
    store.ingestCrmRun([
      entity("resume_view", "viewed-resume", { resumeHash: "hash-viewed", date: "2026-07-01", view: { employerId: "99", employerName: "ACME", count: 2, time: "09:30" } }),
    ], summary("resume-run", "2026-07-01T10:00:00.000Z"));

    const analytics = store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      { now: "2026-07-02T00:00:00.000Z", resumeLabels: new Map([[viewedResume, "Sales"], [quietResume, "Operations"]]) },
    );

    expect(analytics.resumePerformance).toEqual([
      expect.objectContaining({ resumeKey: viewedResume, label: "Sales", views: 2 }),
      expect.objectContaining({ resumeKey: quietResume, label: "Operations", views: 0 }),
    ]);
    store.close();
  });

  it("keeps an earlier recruiter signal after a later refusal without counting the refusal as interest", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const invitation = entity("message", "invite", { chatId: "chat-1", actorKind: "recruiter", text: "Приглашаем вас на интервью", createdAt: "2026-07-01T09:40:00.000Z" });
    store.ingestCrmRun([
      entity("negotiation", "neg-1", { negotiationTopicId: "topic-1", vacancyId: "123", employerId: "99", employerName: "ACME", chatId: "chat-1", providerState: "INTERVIEW" }),
      invitation,
      entity("resume_view", "view-1", { resumeHash: "hash-1", date: "2026-07-01", view: { employerId: "99", employerName: "ACME", count: 1, time: "09:30" } }),
    ], summary("interest-run", "2026-07-01T09:46:00.000Z"));
    store.ingestCrmRun([
      entity("negotiation", "neg-1", { negotiationTopicId: "topic-1", vacancyId: "123", employerId: "99", employerName: "ACME", chatId: "chat-1", providerState: "REJECTED" }),
      invitation,
      entity("message", "refusal", { chatId: "chat-1", actorKind: "recruiter", text: "К сожалению, мы не готовы продолжать общение.", createdAt: "2026-07-01T10:40:00.000Z" }),
    ], summary("refusal-run", "2026-07-01T10:46:00.000Z"));

    const analytics = store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      { now: "2026-07-02T00:00:00.000Z" },
    );
    expect(analytics.companyRanking.rows[0]).toMatchObject({ humanMessages: 1, bestStage: "human_contact", currentStage: "rejected" });
    store.close();
  });

  it("counts an external chat link without requiring two views and keeps the historical signal after a later rejection", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestRuntimeState(runtimeSession("external-interest", "2026-07-01T08:00:00.000Z", "901", "ROUTE_GOOD", "respond_good_only"));
    const externalContact = entity("message", "external-contact", {
      chatId: "chat-901",
      messageId: "message-901",
      actorKind: "automation",
      text: "Выберите время: https://calendar.example/interview/901",
      createdAt: "2026-07-01T10:00:00.000Z",
    });
    store.ingestCrmRun([
      entity("negotiation", "neg-901", {
        negotiationTopicId: "topic-901",
        vacancyId: "901",
        employerId: "99",
        employerName: "ACME",
        chatId: "chat-901",
        providerState: "RESPONSE",
      }),
      externalContact,
    ], summary("external-interest-run", "2026-07-01T10:05:00.000Z"));

    const active = store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      { now: "2026-07-02T00:00:00.000Z" },
    );
    expect(active.funnel.stages.find((stage) => stage.stage === "interest")?.count).toBe(1);

    store.ingestCrmRun([
      entity("negotiation", "neg-901", {
        negotiationTopicId: "topic-901",
        vacancyId: "901",
        employerId: "99",
        employerName: "ACME",
        chatId: "chat-901",
        providerState: "REJECTED",
      }),
      externalContact,
      entity("message", "rejection-901", {
        chatId: "chat-901",
        messageId: "rejection-message-901",
        actorKind: "recruiter",
        text: "К сожалению, мы решили продолжить с другим кандидатом.",
        createdAt: "2026-07-01T11:00:00.000Z",
      }),
    ], summary("external-rejection-run", "2026-07-01T11:05:00.000Z"));

    const rejected = store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      { now: "2026-07-02T00:00:00.000Z" },
    );
    expect(rejected.funnel.stages.find((stage) => stage.stage === "interest")?.count).toBe(0);
    expect(rejected.funnel.outcomes.rejected).toBe(1);
    const timeline = store.readSituationTimeline({
      from: "2026-07-01T00:00:00.000Z",
      to: "2026-07-02T00:00:00.000Z",
      bucketMinutes: 60,
    });
    expect(timeline.buckets.reduce((total, bucket) => total + bucket.interests, 0)).toBe(1);

    store.ingestCrmRun([
      entity("negotiation", "neg-901", {
        negotiationTopicId: "topic-901",
        vacancyId: "901",
        employerId: "99",
        employerName: "ACME",
        chatId: "chat-901",
        providerState: "REJECTED",
      }),
      externalContact,
      entity("message", "rejection-901", {
        chatId: "chat-901",
        messageId: "rejection-message-901",
        actorKind: "recruiter",
        text: "К сожалению, мы решили продолжить с другим кандидатом.",
        createdAt: "2026-07-01T11:00:00.000Z",
      }),
      entity("message", "reopened-901", {
        chatId: "chat-901",
        messageId: "reopened-message-901",
        actorKind: "recruiter",
        text: "Появилась новая возможность, выберите слот: https://calendar.example/interview/901-again",
        createdAt: "2026-07-01T12:00:00.000Z",
      }),
    ], summary("external-reopened-run", "2026-07-01T12:05:00.000Z"));
    const reopened = store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      { now: "2026-07-02T00:00:00.000Z" },
    );
    expect(reopened.funnel.stages.find((stage) => stage.stage === "interest")?.count).toBe(1);
    store.close();
  });

  it("keeps trusted human contact history when a later explicit refusal closes the relationship", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const base = createInitialRuntimeState("session-1", START);
    store.ingestRuntimeState({
      ...base,
      events: [{ eventId: "start", sessionId: "session-1", correlationId: "corr", type: "SESSION_STARTED", occurredAt: START, payload: {} }],
      hhQueueCandidates: [{ sourceId: "source", sourceAttributionKey: "page", vacancyId: "123", canonicalUrl: "https://hh.ru/vacancy/123", employerId: "99" }],
    });
    store.ingestCrmRun([
      entity("negotiation", "neg-1", { negotiationTopicId: "topic-1", vacancyId: "123", employerId: "99", employerName: "ACME", chatId: "chat-1", providerState: "INTERVIEW" }),
      entity("message", "msg-1", { chatId: "chat-1", actorKind: "recruiter", createdAt: "2026-07-01T09:40:00.000Z" }),
      entity("resume_view", "view-1", { resumeHash: "hash-1", date: "2026-07-01", view: { employerId: "99", employerName: "ACME", count: 1, time: "09:30" } }),
    ], summary("run-1", "2026-07-01T09:46:00.000Z"));
    store.ingestCrmRun([
      entity("negotiation", "neg-1", { negotiationTopicId: "topic-1", vacancyId: "123", employerId: "99", employerName: "ACME", chatId: "chat-1", providerState: "REJECTED" }),
    ], summary("run-2", "2026-07-01T10:46:00.000Z"));

    const analytics = store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      { now: "2026-07-02T00:00:00.000Z" },
    );
    expect(analytics.companyRanking.rows[0]).toMatchObject({ bestStage: "human_contact", currentStage: "rejected", isActive: false, activeOpportunities: 0 });
    expect(analytics.portfolio.activeCompanyCount).toBe(0);

    const historical = store.readAnalytics(
      { range: { kind: "custom", from: "2026-07-01T00:00:00.000Z", to: "2026-07-01T10:00:00.000Z" }, salaryScope: "good", timeZone: "UTC" },
    );
    expect(historical.companyRanking.rows[0]).toMatchObject({ currentStage: "human_contact", isActive: true, activeOpportunities: 1 });
    store.close();
  });

  it("keeps a company active while any one of its opportunities remains active", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestCrmRun([
      entity("negotiation", "active", { negotiationTopicId: "topic-active", vacancyId: "101", employerId: "99", employerName: "ACME", chatId: "chat-active", providerState: "INTERVIEW" }),
      entity("negotiation", "later-rejected", { negotiationTopicId: "topic-rejected", vacancyId: "102", employerId: "99", employerName: "ACME", chatId: "chat-rejected", providerState: "INTERVIEW" }),
      entity("message", "msg-active", { chatId: "chat-active", actorKind: "recruiter", text: "Приглашаем на интервью", createdAt: "2026-07-01T09:40:00.000Z" }),
      entity("resume_view", "view-active", { resumeHash: "hash-1", date: "2026-07-01", view: { employerId: "99", employerName: "ACME", count: 1, time: "09:30" } }),
    ], summary("run-active", "2026-07-01T09:46:00.000Z"));
    store.ingestCrmRun([
      entity("negotiation", "later-rejected", { negotiationTopicId: "topic-rejected", vacancyId: "102", employerId: "99", employerName: "ACME", chatId: "chat-rejected", providerState: "REJECTED" }),
    ], summary("run-rejected", "2026-07-01T10:46:00.000Z"));

    const analytics = store.readAnalytics({ range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" }, { now: "2026-07-02T00:00:00.000Z" });
    expect(analytics.companyRanking.rows[0]).toMatchObject({ currentStage: "human_contact", isActive: true, activeOpportunities: 1 });
    expect(analytics.portfolio.activeCompanyCount).toBe(1);
    store.close();
  });

  it("keeps trusted human contact when a newer vacancy is only applied", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestCrmRun([
      entity("negotiation", "interview", { negotiationTopicId: "topic-interview", vacancyId: "101", employerId: "99", employerName: "ACME", chatId: "chat-interview", providerState: "INTERVIEW" }),
      entity("message", "invite", { chatId: "chat-interview", actorKind: "recruiter", text: "Приглашаем на интервью", createdAt: "2026-07-01T09:40:00.000Z" }),
      entity("resume_view", "view", { resumeHash: "hash-1", date: "2026-07-01", view: { employerId: "99", employerName: "ACME", count: 1, time: "09:30" } }),
    ], summary("strong-stage", "2026-07-01T09:46:00.000Z"));
    store.ingestCrmRun([
      entity("negotiation", "applied", { negotiationTopicId: "topic-applied", vacancyId: "102", employerId: "99", employerName: "ACME", providerState: "RESPONSE" }),
    ], summary("newer-applied", "2026-07-01T10:46:00.000Z"));

    const analytics = store.readAnalytics({ range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" }, { now: "2026-07-02T00:00:00.000Z" });
    expect(analytics.companyRanking.rows[0]).toMatchObject({ currentStage: "human_contact", bestStage: "human_contact", isActive: true, activeOpportunities: 2 });
    store.close();
  });

  it("reopens a rejected company relationship after a later positive recruiter message", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestCrmRun([
      entity("negotiation", "rejected", { negotiationTopicId: "topic-rejected", vacancyId: "101", employerId: "99", employerName: "ACME", chatId: "chat-1", providerState: "REJECTED" }),
      entity("message", "refusal", { chatId: "chat-1", actorKind: "recruiter", text: "К сожалению, мы не готовы продолжать общение.", createdAt: "2026-07-01T09:40:00.000Z" }),
      entity("resume_view", "view", { resumeHash: "hash-1", date: "2026-07-01", view: { employerId: "99", employerName: "ACME", count: 1, time: "09:30" } }),
    ], summary("rejected-run", "2026-07-01T09:46:00.000Z"));
    store.ingestCrmRun([
      entity("negotiation", "rejected", { negotiationTopicId: "topic-rejected", vacancyId: "101", employerId: "99", employerName: "ACME", chatId: "chat-1", providerState: "REJECTED" }),
      entity("message", "late-invite", { chatId: "chat-1", actorKind: "recruiter", text: "Мы пересмотрели решение и приглашаем вас на интервью", createdAt: "2026-07-01T10:40:00.000Z" }),
    ], summary("reopened-run", "2026-07-01T10:46:00.000Z"));

    const analytics = store.readAnalytics({ range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" }, { now: "2026-07-02T00:00:00.000Z" });
    expect(analytics.companyRanking.rows[0]).toMatchObject({ currentStage: "human_contact", isActive: true, humanMessages: 1 });
    expect(analytics.portfolio.activeCompanyCount).toBe(1);
    store.close();
  });

  it("does not treat a provider screening status as proof of recruiter contact", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestRuntimeState(runtimeSession("screening", "2026-07-01T08:00:00.000Z", "screening", "ROUTE_GOOD", "respond_good_only"));
    store.ingestCrmRun([
      entity("negotiation", "screening", { negotiationTopicId: "topic-screening", vacancyId: "screening", employerId: "99", employerName: "ACME", providerState: "SCREENING" }),
    ], summary("screening-run", "2026-07-01T10:00:00.000Z"));

    const analytics = store.readAnalytics({ range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" }, { now: "2026-07-02T00:00:00.000Z" });
    const counts = Object.fromEntries(analytics.funnel.stages.map((stage) => [stage.stage, stage.count]));
    expect(counts).toMatchObject({ applied: 1, seen: 0, replied: 0 });
    store.close();
  });

  it("keeps one vacancy row across sessions and does not invent prior-stage timing", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestRuntimeState(runtimeSession("applied", "2026-07-01T08:00:00.000Z", "555", "ROUTE_GOOD", "respond_good_only"));
    store.ingestRuntimeState(runtimeSession("later-bad", "2026-07-01T10:00:00.000Z", "555", "ROUTE_BAD", "respond_good_only"));
    store.ingestCrmRun([
      entity("negotiation", "neg-555", { negotiationTopicId: "topic-555", vacancyId: "555", employerId: "99", employerName: "ACME", chatId: "chat-555", providerState: "INTERVIEW" }),
    ], summary("run-interview", "2026-07-01T12:00:00.000Z"));

    const analytics = store.readAnalytics({ range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" }, { now: "2026-07-02T00:00:00.000Z" });
    const counts = Object.fromEntries(analytics.funnel.stages.map((stage) => [stage.stage, stage.count]));
    expect(counts).toMatchObject({ taken_into_work: 1, applied: 1, seen: 0, replied: 0, negotiations: 0 });
    expect(analytics.funnel.timings.every((timing) => timing.sampleSize === 0)).toBe(true);
    store.close();
  });

  it("applies the historical as-of boundary and each session response policy", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestRuntimeState(runtimeSession("good", "2026-07-01T08:00:00.000Z", "101", "ROUTE_GOOD", "respond_good_only"));
    store.ingestRuntimeState(runtimeSession("meh", "2026-07-01T10:00:00.000Z", "202", "ROUTE_MEH", "respond_good_only"));
    store.ingestCrmRun([
      entity("negotiation", "neg-101", { negotiationTopicId: "topic-101", vacancyId: "101", employerId: "99", employerName: "ACME", chatId: "chat-101", providerState: "INTERVIEW" }),
    ], summary("run-late", "2026-07-10T12:00:00.000Z"));

    const analytics = store.readAnalytics({
      range: { kind: "custom", from: "2026-07-01T00:00:00.000Z", to: "2026-07-02T00:00:00.000Z" },
      salaryScope: "good_and_meh",
      timeZone: "UTC",
    });
    const counts = Object.fromEntries(analytics.funnel.stages.map((stage) => [stage.stage, stage.count]));
    expect(counts).toMatchObject({ taken_into_work: 2, eligible: 1, applied: 1, negotiations: 0 });
    store.close();
  });

  it("isolates archived facts by verified HH subject even when a Space and entity keys are reused", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const subjectA = `hh_subject_v2_${"a".repeat(64)}`;
    const subjectB = `hh_subject_v2_${"b".repeat(64)}`;
    store.ingestRuntimeState(runtimeSession("subject-a", "2026-07-01T08:00:00.000Z", "301", "ROUTE_BAD", "respond_good_only", subjectA));
    store.ingestRuntimeState(runtimeSession("subject-b", "2026-07-01T09:00:00.000Z", "302", "ROUTE_BAD", "respond_good_only", subjectB));
    const sharedView = entity("resume_view", "shared-view", { resumeHash: "hash-1", date: "2026-07-01T09:00:00.000Z", view: { employerId: "99", employerName: "ACME", count: 1, time: "09:30" } });
    store.ingestCrmRun([sharedView], summary("run-a", "2026-07-01T10:00:00.000Z"), new Map([["hh-1", subjectA]]));
    store.ingestCrmRun([{ ...sharedView, payload: { ...sharedView.payload, view: { employerId: "99", employerName: "ACME", count: 7, time: "09:30" } } }], summary("run-b", "2026-07-01T11:00:00.000Z"), new Map([["hh-1", subjectB]]));

    const analytics = store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      { now: "2026-07-02T00:00:00.000Z", subjectKeys: new Set([subjectA]) },
    );
    expect(analytics.funnel.cohortSize).toBe(1);
    expect(analytics.resumePerformance[0]?.views).toBe(1);
    expect(analytics.coverage.runtimeSessionCount).toBe(1);
    store.close();
  });

  it("deduplicates identical provider facts when the same HH subject moves to another Space", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    const facts = (spaceId: string) => [
      { ...entity("negotiation", `${spaceId}:neg`, { negotiationTopicId: "topic-1", vacancyId: "123", employerId: "99", employerName: "ACME", chatId: "chat-1", providerState: "INTERVIEW" }), accountSpaceId: spaceId },
      { ...entity("message", `${spaceId}:message`, { chatId: "chat-1", messageId: "provider-message-1", actorKind: "recruiter", text: "Приглашаем на интервью", createdAt: "2026-07-01T09:40:00.000Z" }), accountSpaceId: spaceId },
      { ...entity("resume_view", `${spaceId}:view`, { resumeHash: "hash-1", date: "2026-07-01", view: { employerId: "99", employerName: "ACME", count: 1, time: "09:30" } }), accountSpaceId: spaceId },
    ];
    store.ingestCrmRun(facts("hh-1"), summary("space-one", "2026-07-01T10:00:00.000Z"), new Map([["hh-1", subject]]));
    store.ingestCrmRun(facts("hh-2"), summary("space-two", "2026-07-01T11:00:00.000Z"), new Map([["hh-2", subject]]));

    const analytics = store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      { now: "2026-07-02T00:00:00.000Z", subjectKeys: new Set([subject]) },
    );
    expect(analytics.resumePerformance[0]?.views).toBe(1);
    expect(analytics.companyRanking.rows[0]).toMatchObject({ views: 1, humanMessages: 1 });
    store.close();
  });

  it("keeps two exact resume views disclosed for the same employer in the same minute", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestCrmRun([
      entity("resume_view", "hh-1:resume_view:hash-1:2026-07-01:99:09:30:0", { resumeHash: "hash-1", date: "2026-07-01", precision: "exact", view: { employerId: "99", employerName: "ACME", count: 1, time: "09:30" } }),
      entity("resume_view", "hh-1:resume_view:hash-1:2026-07-01:99:09:30:1", { resumeHash: "hash-1", date: "2026-07-01", precision: "exact", view: { employerId: "99", employerName: "ACME", count: 1, time: "09:30" } }),
    ], summary("same-minute", "2026-07-01T10:00:00.000Z"));

    const analytics = store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      { now: "2026-07-02T00:00:00.000Z" },
    );
    expect(analytics.resumePerformance[0]?.views).toBe(2);
    store.close();
  });

  it("merges a name-only view with a later employer-id conversation", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestCrmRun([
      entity("resume_view", "name-view", { resumeHash: "hash-1", date: "2026-07-01", view: { employerName: "ACME, Inc.", count: 1, time: "09:30" } }),
    ], summary("name-only", "2026-07-01T10:00:00.000Z"));
    store.ingestCrmRun([
      entity("negotiation", "id-neg", { negotiationTopicId: "topic-1", vacancyId: "123", employerId: "99", employerName: "ACME, Inc.", chatId: "chat-1", providerState: "INTERVIEW" }),
      entity("message", "id-message", { chatId: "chat-1", messageId: "provider-message-1", actorKind: "recruiter", text: "Приглашаем на интервью", createdAt: "2026-07-01T10:40:00.000Z" }),
    ], summary("with-id", "2026-07-01T11:00:00.000Z"));

    const analytics = store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      { now: "2026-07-02T00:00:00.000Z", companies: new Map([[candidateSituationCompanyKey("99", "ACME, Inc."), { companyId: "company-99", label: "ACME" }]]) },
    );
    expect(analytics.companyRanking.rows).toHaveLength(1);
    expect(analytics.companyRanking.rows[0]).toMatchObject({ companyId: "company-99", views: 1, humanMessages: 1 });
    store.close();
  });

  it("does not assign a name-only signal when the same normalized name maps to several employers", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestCrmRun([
      entity("resume_view", "ambiguous-view", { resumeHash: "hash-1", date: "2026-07-01", view: { employerName: "ООО Ромашка", count: 1, time: "09:30" } }),
    ], summary("ambiguous-name", "2026-07-01T10:00:00.000Z"));
    for (const [employerId, chatId] of [["101", "chat-101"], ["202", "chat-202"]] as const) {
      store.ingestCrmRun([
        entity("negotiation", `neg-${employerId}`, { negotiationTopicId: `topic-${employerId}`, vacancyId: employerId, employerId, employerName: "ООО Ромашка", chatId, providerState: "INTERVIEW" }),
        entity("message", `message-${employerId}`, { chatId, messageId: `provider-${employerId}`, actorKind: "recruiter", text: "Приглашаем на интервью", createdAt: `2026-07-01T10:${employerId === "101" ? "10" : "20"}:00.000Z` }),
      ], summary(`run-${employerId}`, `2026-07-01T11:${employerId === "101" ? "10" : "20"}:00.000Z`));
    }

    const analytics = store.readAnalytics({ range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" }, { now: "2026-07-02T00:00:00.000Z" });
    expect(analytics.companyRanking.rows).toEqual([]);
    store.close();
  });

  it("deletes only collection coverage belonging to the removed Account Space", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const subjectA = `hh_subject_v2_${"a".repeat(64)}`;
    const subjectB = `hh_subject_v2_${"b".repeat(64)}`;
    const view = (spaceId: string, key: string) => ({ ...entity("resume_view", key, { resumeHash: key, date: "2026-07-01", view: { employerId: key, employerName: key, count: 1, time: "09:30" } }), accountSpaceId: spaceId });
    store.ingestCrmRun([view("hh-1", "a")], summary("run-a", "2026-07-01T10:00:00.000Z"), new Map([["hh-1", subjectA]]));
    store.ingestCrmRun([view("hh-2", "b")], summary("run-b", "2026-07-01T11:00:00.000Z"), new Map([["hh-2", subjectB]]));

    store.deleteAccountSpace("hh-1");
    const query = { range: { kind: "preset" as const, preset: "30d" as const }, salaryScope: "good" as const, timeZone: "UTC" };
    expect(store.readAnalytics(query, { now: "2026-07-02T00:00:00.000Z", subjectKeys: new Set([subjectA]) }).coverage.crmCollectionCount).toBe(0);
    expect(store.readAnalytics(query, { now: "2026-07-02T00:00:00.000Z", subjectKeys: new Set([subjectB]) }).coverage.crmCollectionCount).toBe(1);
    store.close();
  });

  it("never advances another HH subject's attempt for the same vacancy", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const subjectA = `hh_subject_v2_${"a".repeat(64)}`;
    const subjectB = `hh_subject_v2_${"b".repeat(64)}`;
    store.ingestRuntimeState(runtimeSession("attempt-a", "2026-07-01T08:00:00.000Z", "555", "ROUTE_GOOD", "respond_good_only", subjectA));
    store.ingestRuntimeState(runtimeSession("attempt-b", "2026-07-01T09:00:00.000Z", "555", "ROUTE_GOOD", "respond_good_only", subjectB));
    store.ingestCrmRun([
      entity("negotiation", "neg-a", { negotiationTopicId: "topic-a", vacancyId: "555", employerId: "99", employerName: "ACME", providerState: "REJECTED" }),
    ], summary("run-a", "2026-07-01T12:00:00.000Z"), new Map([["hh-1", subjectA]]));

    const query = { range: { kind: "preset" as const, preset: "30d" as const }, salaryScope: "good" as const, timeZone: "UTC" };
    const rejected = (subject: string) => store.readAnalytics(query, { now: "2026-07-02T00:00:00.000Z", subjectKeys: new Set([subject]) }).funnel.outcomes.rejected;
    expect(rejected(subjectA)).toBe(1);
    expect(rejected(subjectB)).toBe(0);
    store.close();
  });

  it("archives an interrupted runtime only after an explicit terminal boundary", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const completed = runtimeSession("interrupted", START, "777", "ROUTE_GOOD", "respond_good_only");
    const processing = { ...completed, sessionState: "processing" as const, events: completed.events.slice(0, 1) };
    store.ingestRuntimeState(processing);
    let analytics = store.readAnalytics({ range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" }, { now: "2026-07-02T00:00:00.000Z" });
    expect(analytics.coverage.runtimeSessionCount).toBe(0);

    store.ingestRuntimeState(processing, { endedAt: END, endReason: "browser_closed" });
    analytics = store.readAnalytics({ range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" }, { now: "2026-07-02T00:00:00.000Z" });
    const counts = Object.fromEntries(analytics.funnel.stages.map((stage) => [stage.stage, stage.count]));
    expect(analytics.coverage.runtimeSessionCount).toBe(1);
    expect(counts).toMatchObject({ taken_into_work: 1, applied: 1 });
    store.close();
  });

  it("does not archive an untouched planned runtime as a historical session", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestRuntimeState(createInitialRuntimeState("planned", "2026-07-01T09:00:00.000Z"));
    const analytics = store.readAnalytics({ range: { kind: "preset", preset: "all" }, salaryScope: "good", timeZone: "UTC" }, { now: "2026-07-02T00:00:00.000Z" });
    expect(analytics.coverage).toMatchObject({ startedAt: null, runtimeSessionCount: 0 });
    expect(analytics.funnel.cohortSize).toBe(0);
    store.close();
  });

  it("does not present failed or empty collection attempts as historical coverage", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestCrmRun([], {
      ...summary("failed-run", "2026-07-01T10:00:00.000Z"),
      observedEntities: 0,
      status: "failed",
      errors: ["network"],
    });
    const analytics = store.readAnalytics({ range: { kind: "preset", preset: "all" }, salaryScope: "good", timeZone: "UTC" }, { now: "2026-07-02T00:00:00.000Z" });
    expect(analytics.coverage).toMatchObject({ startedAt: null, lastArchivedAt: null, crmCollectionCount: 0, stageTiming: "unavailable" });
    store.close();
  });

  it("rejects invalid custom ranges at the boundary", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    expect(() => store.readAnalytics({ range: { kind: "custom", from: END, to: START }, salaryScope: "good", timeZone: "UTC" })).toThrow("candidate_crm_situation_range_invalid");
    store.close();
  });

  it("counts provider-observed applications in the funnel without any locally confirmed submit", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    // Collect-only install: sessions never confirm a submit, HH negotiations are the
    // only evidence that applications exist.
    store.ingestRuntimeState(runtimeSession("collect-only", START, "888", "ROUTE_BAD", "respond_good_only", subject));
    store.ingestCrmRun([
      entity("negotiation", "neg-applied", { negotiationTopicId: "topic-applied", vacancyId: "901", employerId: "99", employerName: "ACME", providerState: "RESPONSE" }),
      entity("negotiation", "neg-viewed", { negotiationTopicId: "topic-viewed", vacancyId: "902", employerId: "99", employerName: "ACME", viewedByOpponent: true }),
      entity("negotiation", "neg-interview", { negotiationTopicId: "topic-interview", vacancyId: "903", employerId: "98", employerName: "Other", chatId: "chat-903", providerState: "INTERVIEW" }),
      entity("negotiation", "neg-unknown", { negotiationTopicId: "topic-unknown", vacancyId: "907", employerId: "97", employerName: "Unknown", providerState: "HH_CHANGED_THIS_AGAIN" }),
      entity("message", "msg-903", { chatId: "chat-903", messageId: "m1", actorKind: "recruiter", createdAt: "2026-07-01T12:30:00.000Z" }),
    ], summary("provider-run", "2026-07-01T12:00:00.000Z"), new Map([["hh-1", subject]]));

    const analytics = store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      { now: "2026-07-02T00:00:00.000Z", subjectKeys: new Set([subject]) },
    );
    const counts = Object.fromEntries(analytics.funnel.stages.map((stage) => [stage.stage, stage.count]));
    expect(counts).toMatchObject({ applied: 4, seen: 1, replied: 1, negotiations: 0, offer: 0 });
    store.close();
  });

  it("ignores positive HH stages already cached by an older build", () => {
    const directory = mkdtempSync(join(tmpdir(), "nn-situation-untrusted-stages-"));
    const path = join(directory, "analytics.sqlite");
    try {
      const store = new CandidateCrmSituationStore(path);
      store.ingestRuntimeState(runtimeSession("legacy-positive", START, "906", "ROUTE_GOOD", "respond_good_only"));
      store.close();

      const legacy = new DatabaseSync(path);
      legacy.prepare("UPDATE vacancy_attempts SET viewed_at=?, contacted_at=?, interview_at=?, offer_at=?, reaction_at=?")
        .run(END, END, END, END, END);
      legacy.close();

      const reopened = new CandidateCrmSituationStore(path);
      const analytics = reopened.readAnalytics(
        { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
        { now: "2026-07-02T00:00:00.000Z" },
      );
      const counts = Object.fromEntries(analytics.funnel.stages.map((stage) => [stage.stage, stage.count]));
      expect(counts).toMatchObject({ seen: 0, replied: 0, negotiations: 0, offer: 0 });
      expect(analytics.unmappedResumeOutcomes).toMatchObject({ externalContacts: 0, interviews: 0, offers: 0 });
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("dates a provider-observed application by HH creation time rather than first synchronization", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestCrmRun([
      entity("negotiation", "historic-application", {
        negotiationTopicId: "topic-historic",
        vacancyId: "904",
        employerId: "99",
        employerName: "ACME",
        providerState: "VIEWED",
        createdAt: "2025-11-03T08:15:00.000Z",
      }),
    ], summary("first-sync", "2026-07-01T12:00:00.000Z"));

    const applied = store.readFunnelStageBreakdown({ from: "2025-01-01T00:00:00.000Z", to: "2026-07-02T00:00:00.000Z", stage: "applied", mode: "cohort" });
    expect(applied.rows[0]?.appliedAt).toBe("2025-11-03T08:15:00.000Z");
    store.close();
  });

  it("repairs an approximate applied time when the same provider stage later gains creation time", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const sparse = entity("negotiation", "historic-repair", {
      negotiationTopicId: "topic-repair",
      vacancyId: "905",
      employerId: "99",
      employerName: "ACME",
      providerState: "VIEWED",
    });
    store.ingestCrmRun([sparse], summary("sparse-sync", "2026-07-01T12:00:00.000Z"));
    store.ingestCrmRun([{ ...sparse, payload: { ...sparse.payload, createdAt: "2025-10-02T07:30:00.000Z" } }], summary("rich-sync", "2026-07-02T12:00:00.000Z"));

    const applied = store.readFunnelStageBreakdown({ from: "2025-01-01T00:00:00.000Z", to: "2026-07-03T00:00:00.000Z", stage: "applied", mode: "cohort" });
    expect(applied.rows[0]?.appliedAt).toBe("2025-10-02T07:30:00.000Z");
    store.close();
  });

  it("keeps provider-observed rows after a rejected negotiation and dates them by first observation", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestCrmRun([
      entity("negotiation", "neg-rejected", { negotiationTopicId: "topic-r", vacancyId: "700", employerId: "99", employerName: "ACME", providerState: "REJECTED" }),
    ], summary("rejected-only", "2026-07-01T12:00:00.000Z"));
    const analytics = store.readAnalytics({ range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" }, { now: "2026-07-02T00:00:00.000Z" });
    const counts = Object.fromEntries(analytics.funnel.stages.map((stage) => [stage.stage, stage.count]));
    expect(counts).toMatchObject({ taken_into_work: 1, applied: 1, seen: 1 });
    store.close();
  });

  it("keeps an explicit HH rejection when the same negotiation is archived", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestCrmRun([
      entity("negotiation", "neg-rejected-archived", {
        negotiationTopicId: "topic-r",
        vacancyId: "701",
        employerId: "99",
        employerName: "ACME",
        providerState: "REJECTED",
        archived: true,
      }),
    ], summary("rejected-archived", "2026-07-01T12:00:00.000Z"));

    const analytics = store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      { now: "2026-07-02T00:00:00.000Z" },
    );
    expect(analytics.funnel.outcomes.rejected).toBe(1);
    expect(analytics.funnel.outcomes.archived).toBe(0);
    store.close();
  });

  it("recovers historical applications from complete chat history without treating every bot-first chat as an application", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.backfillCrmEntities([
      entity("conversation", "candidate-chat", {
        chatId: "candidate-chat",
        vacancyId: "801",
        employerId: "99",
        historyComplete: true,
      }),
      entity("message", "candidate-first", {
        chatId: "candidate-chat",
        messageId: "candidate-first",
        actorKind: "candidate",
        createdAt: "2026-05-01T09:00:00.000Z",
      }),
      entity("conversation", "response-bot-chat", {
        chatId: "response-bot-chat",
        vacancyId: "802",
        employerId: "100",
        initialTopicType: "RESPONSE",
        topicSource: "APPLICANT",
        historyComplete: true,
      }),
      entity("message", "response-bot-first", {
        chatId: "response-bot-chat",
        messageId: "response-bot-first",
        actorKind: "automation",
        createdAt: "2026-05-02T09:00:00.000Z",
      }),
      entity("conversation", "invitation-bot-chat", {
        chatId: "invitation-bot-chat",
        vacancyId: "803",
        employerId: "101",
        initialTopicType: "INVITATION",
        topicSource: "EMPLOYER",
        historyComplete: true,
      }),
      entity("message", "invitation-bot-first", {
        chatId: "invitation-bot-chat",
        messageId: "invitation-bot-first",
        actorKind: "automation",
        createdAt: "2026-05-03T09:00:00.000Z",
      }),
    ], new Map());

    const timeline = store.readSituationTimeline({
      from: "2026-05-01T00:00:00.000Z",
      to: "2026-05-04T00:00:00.000Z",
      bucketMinutes: 1440,
    });
    expect(timeline.buckets.reduce((total, bucket) => total + bucket.applications, 0)).toBe(2);
    expect(store.readFunnelStageBreakdown({
      from: "2026-05-01T00:00:00.000Z",
      to: "2026-05-04T00:00:00.000Z",
      stage: "applied",
      mode: "cohort",
    }).total).toBe(2);
    store.close();
  });

  it("counts funnel stage transitions inside the window in events mode", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestCrmRun([
      entity("negotiation", "neg-old", { negotiationTopicId: "topic-old", vacancyId: "801", employerId: "99", employerName: "ACME", providerState: "RESPONSE" }),
    ], summary("old-run", "2026-06-01T12:00:00.000Z"));
    store.ingestCrmRun([
      entity("negotiation", "neg-old", { negotiationTopicId: "topic-old", vacancyId: "801", employerId: "99", employerName: "ACME", providerState: "REJECTED" }),
    ], summary("new-run", "2026-07-01T12:00:00.000Z"));

    const events = store.readAnalytics(
      { range: { kind: "custom", from: "2026-06-20T00:00:00.000Z", to: "2026-07-02T00:00:00.000Z" }, salaryScope: "good", timeZone: "UTC", funnelMode: "events" },
    );
    const eventCounts = Object.fromEntries(events.funnel.stages.map((stage) => [stage.stage, stage.count]));
    // The application itself happened before the window; only the view transition is inside it.
    expect(events.funnel.mode).toBe("events");
    expect(eventCounts).toMatchObject({ taken_into_work: 0, applied: 0, seen: 1 });

    const cohort = store.readAnalytics(
      { range: { kind: "custom", from: "2026-06-20T00:00:00.000Z", to: "2026-07-02T00:00:00.000Z" }, salaryScope: "good", timeZone: "UTC", funnelMode: "cohort" },
    );
    const cohortCounts = Object.fromEntries(cohort.funnel.stages.map((stage) => [stage.stage, stage.count]));
    expect(cohortCounts).toMatchObject({ taken_into_work: 0, applied: 0, seen: 0 });
    store.close();
  });

  it("lists funnel stage vacancies with provider origin for drill-down", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestRuntimeState(runtimeSession("local-applied", START, "555", "ROUTE_GOOD", "respond_good_only"));
    store.ingestCrmRun([
      entity("negotiation", "neg-901", { negotiationTopicId: "topic-901", vacancyId: "901", employerId: "99", employerName: "ACME", providerState: "REJECTED" }),
    ], summary("stage-run", "2026-07-01T12:00:00.000Z"));

    const applied = store.readFunnelStageBreakdown({ from: "2026-06-25T00:00:00.000Z", to: "2026-07-02T00:00:00.000Z", stage: "applied", mode: "cohort" });
    expect(applied.total).toBe(2);
    expect(applied.rows.map((row) => row.origin).sort()).toEqual(["autoapply", "provider_observed"]);
    const seen = store.readFunnelStageBreakdown({ from: "2026-06-25T00:00:00.000Z", to: "2026-07-02T00:00:00.000Z", stage: "seen", mode: "cohort" });
    expect(seen.total).toBe(1);
    expect(seen.rows[0]).toMatchObject({ origin: "provider_observed", appliedAt: "2026-07-01T12:00:00.000Z" });
    store.close();
  });

  it("builds the CRM2 timeline from applications, HH reactions, interests, and sessions", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestRuntimeState(runtimeSession("timeline-session", START, "444", "ROUTE_GOOD", "respond_good_only"));
    store.ingestCrmRun([
      entity("negotiation", "neg-444", { negotiationTopicId: "topic-444", vacancyId: "444", employerId: "99", employerName: "ACME", chatId: "chat-444", providerState: "INTERVIEW" }),
      entity("message", "msg-1", { chatId: "chat-444", messageId: "m1", actorKind: "recruiter", createdAt: "2026-07-01T10:10:00.000Z" }),
      entity("message", "msg-2", { chatId: "chat-444", messageId: "m2", actorKind: "automation", createdAt: "2026-07-01T10:20:00.000Z" }),
      entity("resume_view", "view-1", { resumeHash: "resume-5", date: "2026-07-01T00:00:00.000Z", view: { employerId: "99", employerName: "ACME", count: 2, time: "13:30" } }),
    ], summary("timeline-run", "2026-07-01T11:00:00.000Z"));

    const timeline = store.readSituationTimeline({ from: "2026-07-01T00:00:00.000Z", to: "2026-07-02T00:00:00.000Z", bucketMinutes: 60 });
    expect(timeline.bucketMinutes).toBe(60);
    const totals = timeline.buckets.reduce((sum, bucket) => ({
      views: sum.views + bucket.resumeViews + bucket.approximateResumeViews,
      applications: sum.applications + bucket.applications,
      responses: sum.responses + bucket.responses,
      interests: sum.interests + bucket.interests,
    }), { views: 0, applications: 0, responses: 0, interests: 0 });
    expect(totals).toEqual({ views: 2, applications: 1, responses: 2, interests: 1 });
    expect(timeline.sessions).toHaveLength(1);
    store.close();
  });

  it("builds a timeline when the application predates the visible interest", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    store.ingestRuntimeState(runtimeSession("older-application", "2026-07-01T09:00:00.000Z", "445", "ROUTE_GOOD", "respond_good_only"));
    store.ingestCrmRun([
      { ...entity("opportunity_stage_evidence", "stage-445", {
        vacancyId: "445",
        stage: "negotiations",
        source: "user",
        active: true,
        occurredAt: "2026-07-02T11:00:00.000Z",
      }), observedAt: "2026-07-02T11:00:00.000Z" },
    ], summary("later-interest", "2026-07-02T11:00:00.000Z"));

    const timeline = store.readSituationTimeline({
      from: "2026-07-02T00:00:00.000Z",
      to: "2026-07-03T00:00:00.000Z",
      bucketMinutes: 60,
    });
    expect(timeline.buckets.reduce((sum, bucket) => sum + bucket.applications, 0)).toBe(0);
    expect(timeline.buckets.reduce((sum, bucket) => sum + bucket.interests, 0)).toBe(1);
    store.close();
  });

  it("builds the unified action and market funnel from HH facts", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    const subjectMap = new Map([["hh-1", subject]]);
    const now = { now: "2026-07-02T00:00:00.000Z", subjectKeys: new Set([subject]) };

    for (const [index, route] of (["ROUTE_GOOD", "ROUTE_GOOD", "ROUTE_GOOD", "ROUTE_BAD", "ROUTE_GOOD"] as const).entries()) {
      const vacancyId = String(101 + index);
      const hour = String(7 + index).padStart(2, "0");
      const state = runtimeSession(`funnel-${vacancyId}`, `2026-07-01T${hour}:00:00.000Z`, vacancyId, route, "respond_good_only", subject);
      state.hhVacancyTerminals[0]!.selectedResumeId = `resume-${vacancyId}`;
      state.hhVacancyTerminals[0]!.vacancySnapshot!.employerId = vacancyId;
      state.hhQueueCandidates![0]!.employerId = vacancyId;
      store.ingestRuntimeState(state);
    }

    store.ingestCrmRun([
      entity("negotiation", "good-human", { negotiationTopicId: "topic-101", vacancyId: "101", employerId: "101", employerName: "Human", chatId: "chat-101", resumeId: "resume-101", providerState: "RESPONSE" }),
      entity("message", "human-message", { chatId: "chat-101", messageId: "m-101", actorKind: "recruiter", text: "Когда удобно созвониться?", createdAt: "2026-07-01T12:10:00.000Z" }),
      entity("resume_view", "human-views", { resumeHash: "resume-101", date: "2026-07-01", precision: "grouped", view: { employerId: "101", employerName: "Human", count: 2, time: "12:00" } }),

      entity("negotiation", "good-link", { negotiationTopicId: "topic-102", vacancyId: "102", employerId: "102", employerName: "Link", chatId: "chat-102", resumeId: "resume-102", providerState: "RESPONSE" }),
      entity("message", "bot-link", { chatId: "chat-102", messageId: "m-102", actorKind: "automation", text: "Тест: https://hh.ru/away?url=https%3A%2F%2Ftests.example.com%2F42", createdAt: "2026-07-01T12:20:00.000Z" }),
      entity("resume_view", "link-views", { resumeHash: "resume-102", date: "2026-07-01", precision: "grouped", view: { employerId: "102", employerName: "Link", count: 2, time: "12:05" } }),

      entity("negotiation", "good-bot", { negotiationTopicId: "topic-103", vacancyId: "103", employerId: "103", employerName: "Bot", chatId: "chat-103", resumeId: "resume-103", providerState: "RESPONSE" }),
      entity("message", "bot-message", { chatId: "chat-103", messageId: "m-103", actorKind: "automation", text: "Ваш отклик получен", createdAt: "2026-07-01T12:30:00.000Z" }),
      entity("resume_view", "bot-views", { resumeHash: "resume-103", date: "2026-07-01", precision: "grouped", view: { employerId: "103", employerName: "Bot", count: 2, time: "12:10" } }),

      entity("negotiation", "rejected", { negotiationTopicId: "topic-104", vacancyId: "104", employerId: "104", employerName: "Rejected", resumeId: "resume-104", providerState: "REJECTED" }),

      entity("negotiation", "rejected-in-chat", { negotiationTopicId: "topic-105", vacancyId: "105", employerId: "105", employerName: "Chat rejection", chatId: "chat-105", resumeId: "resume-105", providerState: "RESPONSE" }),
      entity("message", "chat-rejection", { chatId: "chat-105", messageId: "m-105", actorKind: "recruiter", text: "К сожалению, мы не готовы продолжать общение.", createdAt: "2026-07-01T12:40:00.000Z" }),
      entity("resume_view", "rejected-views", { resumeHash: "resume-105", date: "2026-07-01", precision: "grouped", view: { employerId: "105", employerName: "Chat rejection", count: 2, time: "12:15" } }),
    ], summary("unified-funnel", "2026-07-01T13:00:00.000Z"), subjectMap);

    const counts = Object.fromEntries(store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      now,
    ).funnel.stages.map((stage) => [stage.stage, stage.count]));

    expect(counts).toEqual({
      taken_into_work: 5,
      eligible: 5,
      applied: 5,
      seen: 5,
      replied: 4,
      interest: 2,
      negotiations: 0,
      offer: 0,
    });
    store.close();
  });

  it("joins numeric negotiation resume ids to hashed resume histories before deriving interest", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const subject = `hh_subject_v2_${"d".repeat(64)}`;
    store.ingestRuntimeState(runtimeSession("mapped-resume", "2026-07-01T08:00:00.000Z", "501", "ROUTE_GOOD", "respond_good_only", subject));
    store.ingestCrmRun([
      entity("conversation", "mapped-conversation", {
        chatId: "chat-501",
        vacancyId: "501",
        ownerEmployerId: "99",
        resumeHashById: { "5": "resume-hash-501" },
      }),
      entity("negotiation", "mapped-negotiation", {
        negotiationTopicId: "topic-501",
        vacancyId: "501",
        employerId: "99",
        employerName: "ACME",
        chatId: "chat-501",
        resumeId: "5",
        providerState: "RESPONSE",
      }),
      entity("message", "mapped-human-message", {
        chatId: "chat-501",
        messageId: "m-501",
        actorKind: "recruiter",
        text: "Когда удобно созвониться?",
        createdAt: "2026-07-01T12:10:00.000Z",
      }),
      entity("resume_view", "mapped-views", {
        resumeHash: "resume-hash-501",
        date: "2026-07-01",
        precision: "grouped",
        view: { employerId: "99", employerName: "ACME", count: 2, time: "12:00" },
      }),
    ], summary("mapped-resume-run", "2026-07-01T13:00:00.000Z"), new Map([["hh-1", subject]]));

    const counts = Object.fromEntries(store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      { now: "2026-07-02T00:00:00.000Z", subjectKeys: new Set([subject]) },
    ).funnel.stages.map((stage) => [stage.stage, stage.count]));
    expect(counts).toMatchObject({ replied: 1, interest: 1 });
    store.close();
  });

  it("does not attribute company resume views when two vacancies are plausible owners", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const subject = `hh_subject_v2_${"b".repeat(64)}`;
    for (const vacancyId of ["201", "202"]) {
      const state = runtimeSession(`ambiguous-${vacancyId}`, "2026-07-01T08:00:00.000Z", vacancyId, "ROUTE_GOOD", "respond_good_only", subject);
      state.hhVacancyTerminals[0]!.selectedResumeId = "shared-resume";
      store.ingestRuntimeState(state);
    }
    store.ingestCrmRun([
      entity("negotiation", "ambiguous-201", { negotiationTopicId: "topic-201", vacancyId: "201", employerId: "99", employerName: "ACME", chatId: "chat-201", resumeId: "shared-resume", providerState: "RESPONSE" }),
      entity("negotiation", "ambiguous-202", { negotiationTopicId: "topic-202", vacancyId: "202", employerId: "99", employerName: "ACME", chatId: "chat-202", resumeId: "shared-resume", providerState: "RESPONSE" }),
      entity("message", "ambiguous-human", { chatId: "chat-201", messageId: "m-201", actorKind: "recruiter", text: "Давайте обсудим", createdAt: "2026-07-01T11:00:00.000Z" }),
      entity("resume_view", "ambiguous-views", { resumeHash: "shared-resume", date: "2026-07-01", precision: "grouped", view: { employerId: "99", employerName: "ACME", count: 4, time: "10:30" } }),
    ], summary("ambiguous-views", "2026-07-01T12:00:00.000Z"), new Map([["hh-1", subject]]));

    const counts = Object.fromEntries(store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      { now: "2026-07-02T00:00:00.000Z", subjectKeys: new Set([subject]) },
    ).funnel.stages.map((stage) => [stage.stage, stage.count]));
    expect(counts.interest).toBe(0);
    store.close();
  });

  it("accepts reversible user stage evidence and versioned AI evidence only", () => {
    const store = new CandidateCrmSituationStore(":memory:");
    const subject = `hh_subject_v2_${"c".repeat(64)}`;
    const subjectMap = new Map([["hh-1", subject]]);
    store.ingestRuntimeState(runtimeSession("manual-stage", "2026-07-01T08:00:00.000Z", "301", "ROUTE_GOOD", "respond_good_only", subject));
    store.ingestRuntimeState(runtimeSession("ai-stage", "2026-07-01T09:00:00.000Z", "302", "ROUTE_GOOD", "respond_good_only", subject));

    const manual = entity("opportunity_stage_evidence", "hh-1:opportunity_stage_evidence:301:user:negotiations", {
      vacancyId: "301", stage: "negotiations", source: "user", active: true, occurredAt: "2026-07-01T12:00:00.000Z",
    });
    const invalidAi = entity("opportunity_stage_evidence", "hh-1:opportunity_stage_evidence:302:ai:offer", {
      vacancyId: "302", stage: "offer", source: "ai", active: true, occurredAt: "2026-07-01T12:10:00.000Z",
    });
    const validAi = {
      ...invalidAi,
      payload: {
        ...invalidAi.payload,
        evidenceRefs: ["message:provider-42"],
        classifier: { model: "deepseek-chat", promptVersion: "crm-stage-v1", taxonomyVersion: "hiring-stage-v1" },
      },
    };

    store.backfillCrmEntities([manual, invalidAi], subjectMap);
    let counts = Object.fromEntries(store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      { now: "2026-07-02T00:00:00.000Z", subjectKeys: new Set([subject]) },
    ).funnel.stages.map((stage) => [stage.stage, stage.count]));
    expect(counts).toMatchObject({ negotiations: 1, offer: 0 });

    store.backfillCrmEntities([validAi], subjectMap);
    counts = Object.fromEntries(store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      { now: "2026-07-02T00:00:00.000Z", subjectKeys: new Set([subject]) },
    ).funnel.stages.map((stage) => [stage.stage, stage.count]));
    expect(counts).toMatchObject({ negotiations: 2, offer: 1 });

    store.backfillCrmEntities([{ ...manual, payload: { ...manual.payload, active: false } }], subjectMap);
    counts = Object.fromEntries(store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      { now: "2026-07-02T00:00:00.000Z", subjectKeys: new Set([subject]) },
    ).funnel.stages.map((stage) => [stage.stage, stage.count]));
    expect(counts).toMatchObject({ negotiations: 1, offer: 1 });

    store.backfillCrmEntities([{ ...validAi, payload: {
      vacancyId: "302", stage: "offer", source: "ai", active: false, occurredAt: "2026-07-01T13:00:00.000Z",
    } }], subjectMap);
    counts = Object.fromEntries(store.readAnalytics(
      { range: { kind: "preset", preset: "30d" }, salaryScope: "good", timeZone: "UTC" },
      { now: "2026-07-02T00:00:00.000Z", subjectKeys: new Set([subject]) },
    ).funnel.stages.map((stage) => [stage.stage, stage.count]));
    expect(counts).toMatchObject({ negotiations: 0, offer: 0 });
    store.close();
  });
});

function entity(entityType: CandidateCrmEntityInput["entityType"], entityKey: string, payload: Record<string, unknown>): CandidateCrmEntityInput {
  return { entityType, entityKey, accountSpaceId: "hh-1", observedAt: "2026-07-01T09:46:00.000Z", payload };
}

function summary(runId: string, finishedAt: string) {
  return { event: "candidate_crm_collection_completed" as const, runId, startedAt: finishedAt, finishedAt, lookbackDays: 14, collectionKind: "activity" as const, accountCount: 1, observedEntities: 3, status: "completed" as const, errors: [] };
}

function runtimeSession(
  sessionId: string,
  startedAt: string,
  vacancyId: string,
  route: "ROUTE_GOOD" | "ROUTE_MEH" | "ROUTE_BAD",
  responsePolicy: "respond_good_only" | "respond_good_and_meh",
  hhSubjectKey?: string,
  salary = "200 000 ₽ в месяц",
) {
  const base = createInitialRuntimeState(sessionId, startedAt);
  const recordedAt = new Date(Date.parse(startedAt) + 20 * 60_000).toISOString();
  const completedAt = new Date(Date.parse(startedAt) + 40 * 60_000).toISOString();
  const terminalKind = route === "ROUTE_GOOD" ? "sent_confirmed" as const : route === "ROUTE_MEH" ? "route_meh_excluded" as const : "route_bad" as const;
  return {
    ...base,
    sessionState: "done" as const,
    routeResponsePolicy: responsePolicy,
    ...(hhSubjectKey ? { sessionSnapshot: { hhSpaceId: "hh-1", hhSubjectKey, createdAt: startedAt } as NonNullable<typeof base.sessionSnapshot> } : {}),
    events: [
      { eventId: `${sessionId}-start`, sessionId, correlationId: "corr", type: "SESSION_STARTED", occurredAt: startedAt, payload: {} },
      { eventId: `${sessionId}-done`, sessionId, correlationId: "corr", type: "SESSION_DONE", occurredAt: completedAt, payload: {} },
    ],
    hhQueueCandidates: [{ sourceId: "source", sourceAttributionKey: "page", vacancyId, canonicalUrl: `https://hh.ru/vacancy/${vacancyId}`, employerId: "99" }],
    hhVacancyTerminals: [{
      terminalRecordId: `${sessionId}-terminal`, sessionId, vacancyId, terminalKind, reasonCode: terminalKind, recordedAt, evidenceRefs: [], route,
      selectedResumeId: "resume-5", fitCapsule: { salary },
      vacancySnapshot: { vacancyId, sourceId: "source", url: `https://hh.ru/vacancy/${vacancyId}`, title: "Role", employerId: "99", descriptionText: "Text", salary, observedAt: recordedAt },
    }],
  };
}
