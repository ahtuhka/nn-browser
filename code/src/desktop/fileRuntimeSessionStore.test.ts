import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  encryptStringAsync: vi.fn(async (value: string) => Buffer.from(`cipher:${value}`, "utf8")),
  decryptStringAsync: vi.fn(async (value: Buffer) => ({ result: value.toString("utf8").replace(/^cipher:/u, ""), shouldReEncrypt: false })),
}));

vi.mock("electron", () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: vi.fn(async () => true),
    encryptStringAsync: storage.encryptStringAsync,
    decryptStringAsync: storage.decryptStringAsync,
  },
}));
import { RUNTIME_COLLECTION_PREFIX_DELETE_SQL, closeFileRuntimeSessionStores, createFileRuntimeSessionStore, runtimeSessionDatabasePath } from "../../electron/fileRuntimeSessionStore";
import { buildHhResponseSubmissionHistory } from "../runtime/hh-response-pacing/HhResponseSubmissionHistory";
import { buildAmbiguousAfterClickResponseLedgerRecord } from "../runtime/ledgers/ResponseLedger";
import { buildHhVacancyTerminalRecord } from "../runtime/hh-vacancy-processing/markHhVacancyTerminal";
import { createInitialRuntimeState, type RuntimeState } from "../runtime/state/RuntimeState";

const NOW = "2026-07-11T08:00:00.000Z";
const roots: string[] = [];

afterEach(async () => {
  await closeFileRuntimeSessionStores();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("file runtime session store", () => {
  it("round-trips extended Stage 1 while old states remain readable", async () => {
    const root = await temporaryRoot();
    const store = createFileRuntimeSessionStore(join(root, "runtime-sessions.v1.json"));
    const state = createInitialRuntimeState("stage1-roundtrip", NOW);
    state.stage1 = {
      route: "ROUTE_MEH",
      pay: { buy: ["TIME"], floor: 0, typical: null, dream: null, currency: "RUB", net: null, trust: "VAGUE", strings: [], perks: [], evidence: null },
      facts: { format: "REMOTE", business: "B2B", sector: "IT", job: "Продажи", seller: "PRODUCT", load: [], evidence: "Удалённо" },
      fitDetail: { remote: "PASS", basePay: "UNKNOWN", noPureCommission: "PASS", halal: "PASS", leverage: "WEAK", roleFeasible: "PASS", workload: "PASS", odds: "MID", reasons: ["PAY_UNKNOWN"], why: "Оклад неизвестен." },
      derivedRoute: "ROUTE_MEH",
      vacancyTextHash: "a".repeat(64),
    };

    await store.writeSession(state);

    await expect(store.readSession(state.sessionId)).resolves.toMatchObject({
      stage1: {
        route: "ROUTE_MEH",
        pay: { floor: 0, typical: null },
        facts: { format: "REMOTE" },
        fitDetail: { leverage: "WEAK" },
      },
    });
    const legacy = createInitialRuntimeState("stage1-legacy", NOW);
    await store.writeSession(legacy);
    const restoredLegacy = await store.readSession(legacy.sessionId);
    expect(restoredLegacy?.sessionId).toBe("stage1-legacy");
    expect(restoredLegacy?.stage1).toBeUndefined();
  });
  it("deletes collection prefixes through the composite session/path index", async () => {
    const root = await temporaryRoot();
    const filePath = join(root, "runtime-sessions.v1.json");
    const store = createFileRuntimeSessionStore(filePath);
    await store.writeSession(createInitialRuntimeState("query-plan-session", NOW));
    const database = new DatabaseSync(runtimeSessionDatabasePath(filePath));
    try {
      const plan = database.prepare(`EXPLAIN QUERY PLAN ${RUNTIME_COLLECTION_PREFIX_DELETE_SQL}`)
        .all("query-plan-session", "k:queue/", "k:queue0") as Array<{ detail: string }>;
      expect(plan.map((row) => row.detail).join("\n")).toContain("session_id=? AND path>? AND path<?");
      const insert = database.prepare("INSERT OR REPLACE INTO runtime_collection_items(session_id,path,item_index,revision,payload) VALUES (?,?,?,?,?)");
      for (const path of ["k:foo", "k:foo/k:child", "k:foo%20", "k:foobar"]) insert.run("query-plan-session", path, 0, 1, Buffer.from("x"));
      database.prepare("DELETE FROM runtime_collection_items WHERE session_id=? AND path=?").run("query-plan-session", "k:foo");
      database.prepare(RUNTIME_COLLECTION_PREFIX_DELETE_SQL).run("query-plan-session", "k:foo/", "k:foo0");
      expect(database.prepare("SELECT path FROM runtime_collection_items WHERE session_id=? AND path LIKE 'k:foo%' ORDER BY path").all("query-plan-session"))
        .toEqual([{ path: "k:foo%20" }, { path: "k:foobar" }]);
    } finally {
      database.close();
    }
  });

  it("commits encrypted runtime batches through the background SQLite writer", async () => {
    const root = await temporaryRoot();
    const filePath = join(root, "runtime-sessions.v1.json");
    const traces: Array<{ event: string; sqliteOffMainThread?: boolean }> = [];
    const store = createFileRuntimeSessionStore(filePath, (record) => traces.push(record), { backgroundSqliteWrites: true });
    const state = { ...createInitialRuntimeState("worker-session", NOW), queue: [vacancy("worker-vacancy")] };

    await store.writeSession(state);

    await expect(store.readSession(state.sessionId)).resolves.toMatchObject({ sessionId: "worker-session", queue: [expect.objectContaining({ vacancyId: "worker-vacancy" })] });
    expect(traces).toContainEqual(expect.objectContaining({ event: "runtime_store_write", sqliteOffMainThread: true }));
  });

  it("does not rewrite unchanged collection rows from an equivalent restored state", async () => {
    const root = await temporaryRoot();
    const filePath = join(root, "runtime-sessions.v1.json");
    const traces: Array<{ event: string; changedRowCount?: number }> = [];
    const store = createFileRuntimeSessionStore(filePath, (record) => traces.push(record));
    const state = { ...createInitialRuntimeState("stable-session", NOW), queue: [vacancy("stable-vacancy")] };
    await store.writeSession(state);
    const equivalent = structuredClone((await store.readSession(state.sessionId))!);

    await store.writeSession(equivalent);

    expect(traces.at(-1)).toMatchObject({ event: "runtime_store_write", changedRowCount: 0 });
  });

  /*
    «Снежный ком» долгих сессий: раньше блоб ядра перешифровывался и
    переписывался на каждой записи, даже когда не изменилось вообще ничего.
    Эти два теста прибивают обе экономии: полный no-op и запись без ядра.
  */
  it("touches neither the cipher nor sqlite when nothing in the state changed", async () => {
    const root = await temporaryRoot();
    const filePath = join(root, "runtime-sessions.v1.json");
    const traces: Array<{ event: string; payloadBytes?: number; sqliteMs?: number }> = [];
    const store = createFileRuntimeSessionStore(filePath, (record) => traces.push(record));
    const state = { ...createInitialRuntimeState("noop-session", NOW), queue: [vacancy("noop-vacancy")] };
    await store.writeSession(state);
    const encryptCallsAfterFirstWrite = storage.encryptStringAsync.mock.calls.length;

    await store.writeSession(structuredClone((await store.readSession(state.sessionId))!));

    expect(storage.encryptStringAsync.mock.calls.length).toBe(encryptCallsAfterFirstWrite);
    expect(traces.at(-1)).toMatchObject({ event: "runtime_store_write", payloadBytes: 0, sqliteMs: 0 });
    const database = new DatabaseSync(runtimeSessionDatabasePath(filePath), { readOnly: true });
    try {
      expect(database.prepare("SELECT revision FROM runtime_sessions WHERE session_id=?").get(state.sessionId)?.revision).toBe(1);
    } finally {
      database.close();
    }
  });

  it("bumps only the revision when collections change and the core does not", async () => {
    const root = await temporaryRoot();
    const filePath = join(root, "runtime-sessions.v1.json");
    const store = createFileRuntimeSessionStore(filePath);
    const state = { ...createInitialRuntimeState("core-stable-session", NOW), queue: [vacancy("first")] };
    await store.writeSession(state);
    const encryptCallsAfterFirstWrite = storage.encryptStringAsync.mock.calls.length;

    await store.writeSession({ ...structuredClone(state), queue: [vacancy("first"), vacancy("second")] });

    /* Ровно одно шифрование — новый элемент очереди; ядро не шифровалось. */
    expect(storage.encryptStringAsync.mock.calls.length).toBe(encryptCallsAfterFirstWrite + 1);
    const databasePath = runtimeSessionDatabasePath(filePath);
    const database = new DatabaseSync(databasePath);
    try {
      expect(database.prepare("SELECT revision FROM runtime_sessions WHERE session_id=?").get(state.sessionId)?.revision).toBe(2);
      /* Чужая ревизия в базе делает кэш недействительным — следующее чтение
         пойдёт с диска и обязано собрать полное состояние: ядро от первой
         записи плюс строки коллекций от второй. */
      database.prepare("UPDATE runtime_sessions SET revision=99 WHERE session_id=?").run(state.sessionId);
    } finally {
      database.close();
    }
    await expect(store.readSession(state.sessionId)).resolves.toMatchObject({
      sessionId: "core-stable-session",
      queue: [expect.objectContaining({ vacancyId: "first" }), expect.objectContaining({ vacancyId: "second" })],
    });
  });

  it("keeps unchanged nested arrays intact when one parent collection item changes", async () => {
    const root = await temporaryRoot();
    const filePath = join(root, "runtime-sessions.v1.json");
    const store = createFileRuntimeSessionStore(filePath);
    const initial = {
      ...createInitialRuntimeState("nested-incremental-session", NOW),
      currentVacancy: {
        vacancyId: "vacancy-a", sourceId: "search", url: "https://hh.ru/vacancy/vacancy-a", title: "Role",
        descriptionText: "Description", observedAt: NOW,
        employerContacts: [{ name: "Recruiter", phones: ["+7 000 000-00-00"] }],
      },
    };
    await store.writeSession(initial);
    await store.writeSession({
      ...initial,
      currentVacancy: { ...initial.currentVacancy, employerContacts: [{ ...initial.currentVacancy.employerContacts[0], name: "Hiring manager" }] },
    });

    const database = new DatabaseSync(runtimeSessionDatabasePath(filePath), { readOnly: true });
    try {
      expect(database.prepare(`SELECT revision FROM runtime_collection_items
        WHERE session_id=? AND path='k:currentVacancy/k:employerContacts/i:0/k:phones' AND item_index=0`).get(initial.sessionId)?.revision).toBe(1);
    } finally {
      database.close();
    }
  });

  it("restores sessions, active id and response history after concurrent writes", async () => {
    const root = await temporaryRoot();
    const filePath = join(root, "runtime-sessions.v1.json");
    const firstStore = createFileRuntimeSessionStore(filePath);
    const secondStore = createFileRuntimeSessionStore(filePath);
    const first = stateWithResponse("session-a", "vacancy-a", NOW);
    const second = stateWithResponse("session-b", "vacancy-b", "2026-07-11T08:01:00.000Z");

    expect(await firstStore.readActiveSessionId()).toBeUndefined();
    expect(await firstStore.readResponseSubmissionHistory()).toEqual({ source: "response_ledger", records: [] });
    await Promise.all([
      firstStore.writeSession(first),
      secondStore.writeSession(first),
      firstStore.writeSession(first),
      secondStore.writeSession(second),
    ]);
    await firstStore.writeActiveSessionId("session-a");
    await firstStore.writeSessionPreservingActiveId({ ...first, controlEpoch: 7 });

    const restored = createFileRuntimeSessionStore(filePath);
    expect(await restored.readActiveSessionId()).toBe("session-a");
    expect(await restored.readSession("session-a")).toMatchObject({ sessionId: "session-a", controlEpoch: 7 });
    expect((await restored.readSession("session-a"))?.responseSubmissionHistory.records.map((record) => record.responseLedgerRecordId)).toEqual([
      "response_ledger_session-a_vacancy-a_2026-07-11T08:00:00.000Z",
      "response_ledger_session-b_vacancy-b_2026-07-11T08:01:00.000Z",
    ]);
    expect(await restored.readSession("session-b")).toMatchObject({ sessionId: "session-b" });
    expect((await restored.readResponseSubmissionHistory()).records).toHaveLength(2);

    const db = new DatabaseSync(runtimeSessionDatabasePath(filePath));
    try {
      expect(Number(db.prepare("SELECT COUNT(*) AS count FROM runtime_sessions").get()?.count)).toBe(2);
      const corePayload = db.prepare("SELECT core_payload FROM runtime_sessions WHERE session_id='session-a'").get()?.core_payload;
      const core = JSON.parse((await storage.decryptStringAsync(Buffer.from(corePayload as Uint8Array))).result) as RuntimeState;
      expect(core.events).toEqual([]);
      expect(core.responseLedger.records).toEqual([]);
      expect(core.responseSubmissionHistory.records).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("reads legacy state containing the removed usage ledger without migration", async () => {
    const root = await temporaryRoot();
    const filePath = join(root, "runtime-sessions.v1.json");
    const store = createFileRuntimeSessionStore(filePath);
    const legacyState = {
      ...createInitialRuntimeState("legacy-usage-ledger", NOW),
      usageLedger: { sessionId: "legacy-usage-ledger", records: [] },
    };

    await store.writeSession(legacyState);

    expect(await store.readSession("legacy-usage-ledger")).toMatchObject({
      sessionId: "legacy-usage-ledger",
      sessionState: "planned",
    });
  });

  it("prunes inactive crash-recovery sessions but keeps the active session and global response history", async () => {
    const root = await temporaryRoot();
    const filePath = join(root, "runtime-sessions.v1.json");
    const store = createFileRuntimeSessionStore(filePath);
    const first = stateWithResponse("session-a", "vacancy-a", NOW);
    const second = stateWithResponse("session-b", "vacancy-b", "2026-07-11T08:01:00.000Z");
    await store.writeSession(first);
    await store.writeSession(second);

    await store.pruneInactiveSessions?.("session-b");

    expect(await store.readSession("session-a")).toBeUndefined();
    expect(await store.readSession("session-b")).toMatchObject({ sessionId: "session-b" });
    expect((await store.readResponseSubmissionHistory()).records).toHaveLength(2);
    const db = new DatabaseSync(runtimeSessionDatabasePath(filePath), { readOnly: true });
    try {
      expect(Number(db.prepare("SELECT COUNT(*) AS count FROM runtime_sessions").get()?.count)).toBe(1);
      expect(Number(db.prepare("SELECT COUNT(*) AS count FROM runtime_collection_items WHERE session_id='session-a'").get()?.count)).toBe(0);
      expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='runtime_persist_markers'").get()).toBeUndefined();
    } finally {
      db.close();
    }
  });

  it("stores each appended vacancy as one new row without rewriting prior vacancy rows", async () => {
    const root = await temporaryRoot();
    const filePath = join(root, "runtime-sessions.v1.json");
    const store = createFileRuntimeSessionStore(filePath);
    const vacancyA = vacancy("vacancy-a");
    const vacancyB = vacancy("vacancy-b");
    const first = {
      ...createInitialRuntimeState("session-a", NOW),
      queue: [vacancyA],
      hhVacancyTerminals: [terminal("session-a", "vacancy-a", NOW)],
    };
    await store.writeSession(first);
    await store.writeSession({
      ...first,
      queue: [...first.queue, vacancyB],
      hhVacancyTerminals: [...first.hhVacancyTerminals, terminal("session-a", "vacancy-b", "2026-07-11T08:01:00.000Z")],
    });

    const db = new DatabaseSync(runtimeSessionDatabasePath(filePath));
    try {
      const queueRows = db.prepare("SELECT item_index, revision FROM runtime_collection_items WHERE session_id=? AND path='k:queue' ORDER BY item_index").all("session-a") as Array<{ item_index: number; revision: number }>;
      const terminalRows = db.prepare("SELECT item_index, revision FROM runtime_collection_items WHERE session_id=? AND path='k:hhVacancyTerminals' ORDER BY item_index").all("session-a") as Array<{ item_index: number; revision: number }>;
      expect(queueRows).toEqual([{ item_index: 0, revision: 1 }, { item_index: 1, revision: 2 }]);
      expect(terminalRows).toEqual([{ item_index: 0, revision: 1 }, { item_index: 1, revision: 2 }]);
    } finally {
      db.close();
    }
    expect((await store.readSession("session-a"))?.queue.map((item) => item.vacancyId)).toEqual(["vacancy-a", "vacancy-b"]);
  });

  it("drops the legacy duplicate collection index and keeps the primary-key query plan", async () => {
    const root = await temporaryRoot();
    const filePath = join(root, "runtime-sessions.v1.json");
    const databasePath = runtimeSessionDatabasePath(filePath);
    const legacy = new DatabaseSync(databasePath);
    legacy.exec(`
      CREATE TABLE runtime_metadata(key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
      CREATE TABLE runtime_sessions(session_id TEXT PRIMARY KEY, control_epoch INTEGER NOT NULL, revision INTEGER NOT NULL, core_payload BLOB NOT NULL) STRICT;
      CREATE TABLE runtime_collection_items(
        session_id TEXT NOT NULL REFERENCES runtime_sessions(session_id) ON DELETE CASCADE,
        path TEXT NOT NULL, item_index INTEGER NOT NULL, revision INTEGER NOT NULL, payload BLOB NOT NULL,
        PRIMARY KEY(session_id, path, item_index)
      ) STRICT;
      CREATE INDEX runtime_collection_path_idx ON runtime_collection_items(session_id, path, item_index);
      CREATE TABLE runtime_response_history(record_id TEXT PRIMARY KEY, effective_at TEXT NOT NULL, payload BLOB NOT NULL) STRICT;
      PRAGMA user_version=2;
    `);
    legacy.close();

    await expect(createFileRuntimeSessionStore(filePath).readActiveSessionId()).resolves.toBeUndefined();

    const migrated = new DatabaseSync(databasePath, { readOnly: true });
    try {
      const indexes = migrated.prepare("PRAGMA index_list(runtime_collection_items)").all() as Array<{ name: string }>;
      expect(indexes.map((index) => index.name)).not.toContain("runtime_collection_path_idx");
      expect(indexes.some((index) => index.name.startsWith("sqlite_autoindex_runtime_collection_items"))).toBe(true);
      const plan = migrated.prepare("EXPLAIN QUERY PLAN SELECT path,item_index,payload FROM runtime_collection_items WHERE session_id=? ORDER BY path,item_index").all("session-index") as Array<{ detail: string }>;
      expect(plan.map((step) => step.detail).join(" ")).toContain("sqlite_autoindex_runtime_collection_items");
      expect(Number(migrated.prepare("PRAGMA user_version").get()?.user_version)).toBe(4);
    } finally {
      migrated.close();
    }
  });

  it("removes nested collection rows when their parent object disappears", async () => {
    const root = await temporaryRoot();
    const filePath = join(root, "runtime-sessions.v1.json");
    const store = createFileRuntimeSessionStore(filePath);
    const initial = {
      ...createInitialRuntimeState("session-parent-transition", NOW),
      currentVacancy: {
        vacancyId: "vacancy-a",
        sourceId: "search",
        url: "https://hh.ru/vacancy/vacancy-a",
        title: "Role",
        descriptionText: "Description",
        observedAt: NOW,
        employerContacts: [{ name: "Recruiter", phones: ["+7 000 000-00-00"] }],
      },
    };
    await store.writeSession(initial);
    await store.writeSession({ ...initial, currentVacancy: undefined });

    const db = new DatabaseSync(runtimeSessionDatabasePath(filePath));
    try {
      expect(Number(db.prepare("SELECT COUNT(*) AS count FROM runtime_collection_items WHERE session_id=? AND path GLOB 'k:currentVacancy/*'").get(initial.sessionId)?.count)).toBe(0);
    } finally {
      db.close();
    }
  });

  it("prunes legacy orphaned collection rows instead of failing startup", async () => {
    const root = await temporaryRoot();
    const filePath = join(root, "runtime-sessions.v1.json");
    const store = createFileRuntimeSessionStore(filePath);
    const initial = {
      ...createInitialRuntimeState("session-orphan-recovery", NOW),
      currentVacancy: {
        vacancyId: "vacancy-a",
        sourceId: "search",
        url: "https://hh.ru/vacancy/vacancy-a",
        title: "Role",
        descriptionText: "Description",
        observedAt: NOW,
        employerContacts: [{ name: "Recruiter", phones: ["+7 000 000-00-00"] }],
      },
    };
    await store.writeSession(initial);
    const databasePath = runtimeSessionDatabasePath(filePath);
    const before = new DatabaseSync(databasePath);
    const orphanRows = before.prepare("SELECT path, item_index, revision, payload FROM runtime_collection_items WHERE session_id=? AND path GLOB 'k:currentVacancy/*'").all(initial.sessionId) as Array<{
      path: string; item_index: number; revision: number; payload: Uint8Array;
    }>;
    before.close();

    await store.writeSession({ ...initial, currentVacancy: undefined });
    const damaged = new DatabaseSync(databasePath);
    try {
      const insert = damaged.prepare("INSERT INTO runtime_collection_items(session_id, path, item_index, revision, payload) VALUES (?, ?, ?, ?, ?)");
      for (const row of orphanRows) insert.run(initial.sessionId, row.path, row.item_index, row.revision, row.payload);
      damaged.prepare("UPDATE runtime_sessions SET revision=revision+1 WHERE session_id=?").run(initial.sessionId);
    } finally {
      damaged.close();
    }

    const restored = await store.readSession(initial.sessionId);
    expect(restored?.sessionId).toBe(initial.sessionId);
    expect(restored?.currentVacancy).toBeUndefined();
    const repaired = new DatabaseSync(databasePath);
    try {
      expect(Number(repaired.prepare("SELECT COUNT(*) AS count FROM runtime_collection_items WHERE session_id=? AND path GLOB 'k:currentVacancy/*'").get(initial.sessionId)?.count)).toBe(0);
    } finally {
      repaired.close();
    }
  });

  it("keeps a 1000-vacancy session incremental when vacancy 1001 arrives", async () => {
    const root = await temporaryRoot();
    const filePath = join(root, "runtime-sessions.v1.json");
    const store = createFileRuntimeSessionStore(filePath);
    const queue = Array.from({ length: 1_000 }, (_, index) => vacancy(`vacancy-${index + 1}`));
    const first = { ...createInitialRuntimeState("session-scale", NOW), queue };
    await store.writeSession(first);
    const encryptionCallsBeforeAppend = storage.encryptStringAsync.mock.calls.length;

    await store.writeSession({ ...first, queue: [...queue, vacancy("vacancy-1001")] });

    const appendEncryptionCalls = storage.encryptStringAsync.mock.calls.length - encryptionCallsBeforeAppend;
    expect(appendEncryptionCalls).toBeLessThan(50);
    const db = new DatabaseSync(runtimeSessionDatabasePath(filePath));
    try {
      expect(Number(db.prepare("SELECT COUNT(*) AS count FROM runtime_collection_items WHERE session_id=? AND path='k:queue'").get("session-scale")?.count)).toBe(1_001);
      expect(db.prepare("SELECT revision FROM runtime_collection_items WHERE session_id=? AND path='k:queue' AND item_index=0").get("session-scale")?.revision).toBe(1);
      expect(db.prepare("SELECT revision FROM runtime_collection_items WHERE session_id=? AND path='k:queue' AND item_index=1000").get("session-scale")?.revision).toBe(2);
    } finally {
      db.close();
    }
  });

  it("migrates a legacy plaintext session document once and encrypts the legacy backup", async () => {
    const root = await temporaryRoot();
    const filePath = join(root, "runtime-sessions.v1.json");
    const state = stateWithResponse("legacy-session", "legacy-vacancy", NOW);
    const document = legacyDocument(state);
    await writeFile(filePath, JSON.stringify(document), "utf8");

    const store = createFileRuntimeSessionStore(filePath);
    expect(await store.readActiveSessionId()).toBe("legacy-session");
    const restored = await store.readSession("legacy-session");
    expect(restored).toMatchObject({ sessionId: "legacy-session" });
    await store.writeSession({ ...restored!, controlEpoch: 1 });
    expect((await readFile(filePath, "utf8")).trim().startsWith("{")).toBe(false);
    expect(await readFile(filePath, "utf8")).not.toContain("legacy-session");
    const db = new DatabaseSync(runtimeSessionDatabasePath(filePath));
    try {
      expect(Number(db.prepare("SELECT COUNT(*) AS count FROM runtime_sessions").get()?.count)).toBe(1);
      const corePayload = db.prepare("SELECT core_payload FROM runtime_sessions WHERE session_id='legacy-session'").get()?.core_payload;
      const core = JSON.parse((await storage.decryptStringAsync(Buffer.from(corePayload as Uint8Array))).result) as RuntimeState;
      expect(core.responseLedger.records).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("imports the independently fsynced legacy backup when the primary is corrupt", async () => {
    const root = await temporaryRoot();
    const filePath = join(root, "runtime-sessions.v1.json");
    const document = legacyDocument(stateWithResponse("recover-session", "recover-vacancy", NOW));
    const encrypted = Buffer.from(`cipher:${JSON.stringify(document)}`, "utf8").toString("base64");
    await writeFile(filePath, "corrupted-primary\n", "utf8");
    await writeFile(`${filePath}.bak`, `${encrypted}\n`, "utf8");

    expect(await createFileRuntimeSessionStore(filePath).readActiveSessionId()).toBe("recover-session");
  });

  it("fails closed when both legacy copies are malformed", async () => {
    const root = await temporaryRoot();
    const filePath = join(root, "runtime-sessions.v1.json");
    await writeFile(filePath, "{broken", "utf8");

    await expect(createFileRuntimeSessionStore(filePath).readActiveSessionId()).rejects.toThrow("file_runtime_session_store_unreadable");
  });

  it("never lets an older control epoch overwrite a user pause", async () => {
    const root = await temporaryRoot();
    const store = createFileRuntimeSessionStore(join(root, "runtime-sessions.v1.json"));
    const initial = createInitialRuntimeState("session-a", NOW);
    const paused = { ...initial, sessionState: "paused_by_user" as const, controlEpoch: 2 };
    await store.writeSession(paused);

    await expect(store.writeSession({ ...initial, controlEpoch: 1 })).rejects.toThrow("runtime_session_stale_control_epoch");
    expect(await store.readSession(initial.sessionId)).toMatchObject({ sessionState: "paused_by_user", controlEpoch: 2 });
  });
});

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "nn-runtime-sessions-"));
  roots.push(root);
  return root;
}

function stateWithResponse(sessionId: string, vacancyId: string, recordedAt: string): RuntimeState {
  const state = createInitialRuntimeState(sessionId, NOW);
  return {
    ...state,
    responseLedger: {
      ...state.responseLedger,
      records: [buildAmbiguousAfterClickResponseLedgerRecord({ sessionId, vacancyId, recordedAt, evidenceRefs: ["adapter:submit_uncertain"] })],
    },
  };
}

function legacyDocument(state: RuntimeState) {
  const responseSubmissionHistory = buildHhResponseSubmissionHistory(state);
  return {
    schemaVersion: 1,
    activeSessionId: state.sessionId,
    sessions: { [state.sessionId]: { ...state, responseSubmissionHistory } },
    persistMarkers: {},
    responseSubmissionHistory,
  };
}

function vacancy(vacancyId: string) {
  return { vacancyId, sourceId: "search", sourceAttributionKey: `search:${vacancyId}`, url: `https://hh.ru/vacancy/${vacancyId}` };
}

function terminal(sessionId: string, vacancyId: string, recordedAt: string) {
  return buildHhVacancyTerminalRecord({ sessionId, vacancyId, terminalKind: "route_bad", reasonCode: "route_bad", recordedAt, evidenceRefs: [], route: "ROUTE_BAD" });
}
