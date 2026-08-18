import { mkdir, readFile } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";
import { isDeepStrictEqual } from "node:util";
import { safeStorage } from "electron";
import { createRuntimeCapabilityFlags, ensureRuntimeCapabilityFlags } from "../src/runtime/capability/capabilityFlags";
import { buildHhResponseSubmissionHistory, type HhResponseSubmissionHistory } from "../src/runtime/hh-response-pacing/HhResponseSubmissionHistory";
import type { RuntimeState } from "../src/runtime/state/RuntimeState";
import { assertRuntimeControlEpochCurrent, type RuntimeSessionStore } from "../src/runtime/storage/RuntimeSessionStore";
import { SerialMutationQueue } from "../src/desktop/serialMutationQueue";
import type { RuntimeTraceSink } from "../src/runtime/workflow/executeEffect";
import { writeFileAtomic } from "./atomicFile";

type LegacyRuntimeSessionDocument = {
  schemaVersion: 1;
  activeSessionId: string | null;
  sessions: Record<string, RuntimeState>;
  responseSubmissionHistory: HhResponseSubmissionHistory;
};

/* coreJson — сериализованное ядро последней записи. По нему запись, не изменившая
   ядро, распознаётся без шифрования и без обращения к диску. */
type SessionCache = { revision: number; state: RuntimeState; core: unknown; coreJson: string };
type StoreContext = {
  queue: SerialMutationQueue;
  initialized: boolean;
  activeSessionId: string | undefined;
  sessions: Map<string, SessionCache>;
  responseSubmissionHistory: HhResponseSubmissionHistory;
  writer?: RuntimeSqliteWriteWorker;
};
type CollectionUpsert = { path: string; itemIndex: number; value: unknown };
type SessionDecomposition = { core: unknown; upserts: CollectionUpsert[]; deletePrefixes: string[]; truncateArrays: Array<{ path: string; length: number }> };
type SqlRow = Record<string, unknown>;
type RuntimeSessionStoreOptions = { backgroundSqliteWrites?: boolean };
type RuntimeSqliteWriteBatch = {
  sessionId: string;
  controlEpoch: number;
  revision: number;
  /* null — ядро байт-в-байт совпадает с уже сохранённым: пишем только номер
     ревизии, не перешифровывая и не перезаписывая блоб. */
  corePayload: Buffer | null;
  deletePrefixes: string[];
  truncateArrays: Array<{ path: string; length: number }>;
  upserts: Array<{ path: string; itemIndex: number; payload: Buffer }>;
  historyDeleteIds: string[];
  historyUpserts: Array<{ recordId: string; effectiveAt: string; payload: Buffer }>;
  updateActiveSessionId: boolean;
};

const storeContexts = new Map<string, StoreContext>();
const EMPTY_RESPONSE_HISTORY: HhResponseSubmissionHistory = { source: "response_ledger", records: [] };
const RUNTIME_SQLITE_WRITE_TIMEOUT_MS = 30_000;
const RUNTIME_SQLITE_WORKER_STOP_TIMEOUT_MS = 5_000;
const RUNTIME_COLLECTION_EXACT_DELETE_SQL = "DELETE FROM runtime_collection_items WHERE session_id=? AND path=?";
export const RUNTIME_COLLECTION_PREFIX_DELETE_SQL = "DELETE FROM runtime_collection_items WHERE session_id=? AND path>=? AND path<?";

export function runtimeSessionDatabasePath(filePath: string): string {
  const absolute = resolve(filePath);
  return extname(absolute).toLowerCase() === ".json"
    ? absolute.replace(/\.v1\.json$/iu, ".v2.sqlite").replace(/\.json$/iu, ".sqlite")
    : `${absolute}.sqlite`;
}

export function createFileRuntimeSessionStore(
  filePath: string,
  runtimeTrace?: RuntimeTraceSink,
  options: RuntimeSessionStoreOptions = {},
): RuntimeSessionStore {
  const legacyPath = resolve(filePath);
  const databasePath = runtimeSessionDatabasePath(legacyPath);
  const key = process.platform === "win32" ? databasePath.toLowerCase() : databasePath;
  let context = storeContexts.get(key);
  if (!context) {
    context = {
      queue: new SerialMutationQueue(),
      initialized: false,
      activeSessionId: undefined,
      sessions: new Map(),
      responseSubmissionHistory: EMPTY_RESPONSE_HISTORY,
    };
    storeContexts.set(key, context);
  }
  if (options.backgroundSqliteWrites && !context.writer) context.writer = new RuntimeSqliteWriteWorker(databasePath);
  return new SqliteRuntimeSessionStore(legacyPath, databasePath, context, runtimeTrace);
}

export async function closeFileRuntimeSessionStores(): Promise<void> {
  const writers = [...storeContexts.values()].flatMap((context) => context.writer ? [context.writer] : []);
  for (const context of storeContexts.values()) context.writer = undefined;
  await Promise.all(writers.map((writer) => writer.close()));
  closeOpenDatabases();
}

class SqliteRuntimeSessionStore implements RuntimeSessionStore {
  readonly #legacyPath: string;
  readonly #databasePath: string;
  readonly #context: StoreContext;
  readonly #runtimeTrace?: RuntimeTraceSink;

  constructor(legacyPath: string, databasePath: string, context: StoreContext, runtimeTrace?: RuntimeTraceSink) {
    this.#legacyPath = legacyPath;
    this.#databasePath = databasePath;
    this.#context = context;
    this.#runtimeTrace = runtimeTrace;
  }

  readActiveSessionId(): Promise<string | undefined> {
    return this.#run(async () => this.#context.activeSessionId);
  }

  readSession(sessionId: string): Promise<RuntimeState | undefined> {
    return this.#run(async () => this.#readSession(sessionId));
  }

  readSessions(): Promise<RuntimeState[]> {
    return this.#run(async () => {
      const ids = withDatabase(this.#databasePath, (db) => (db.prepare("SELECT session_id FROM runtime_sessions ORDER BY rowid").all() as SqlRow[]).map((row) => String(row.session_id)));
      const states: RuntimeState[] = [];
      for (const id of ids) {
        const state = await this.#readSession(id);
        if (state) states.push(state);
      }
      return states;
    });
  }

  readResponseSubmissionHistory(): Promise<HhResponseSubmissionHistory> {
    return this.#run(async () => this.#context.responseSubmissionHistory);
  }

  writeActiveSessionId(sessionId: string): Promise<void> {
    return this.#run(async () => {
      withDatabase(this.#databasePath, (db) => setMetadata(db, "active_session_id", sessionId));
      this.#context.activeSessionId = sessionId;
    });
  }

  writeSession(state: RuntimeState): Promise<void> {
    return this.#writeState(state, true);
  }

  writeSessionPreservingActiveId(state: RuntimeState): Promise<void> {
    return this.#writeState(state, false);
  }

  pruneInactiveSessions(activeSessionId: string): Promise<void> {
    return this.#run(async () => {
      if (this.#context.activeSessionId !== activeSessionId) return;
      withDatabase(this.#databasePath, (db) => transaction(db, () => {
        db.prepare("DELETE FROM runtime_sessions WHERE session_id<>?").run(activeSessionId);
      }));
      for (const sessionId of this.#context.sessions.keys()) {
        if (sessionId !== activeSessionId) this.#context.sessions.delete(sessionId);
      }
    });
  }

  #writeState(state: RuntimeState, updateActiveSessionId: boolean): Promise<void> {
    return this.#run(async () => {
      const startedAt = performance.now();
      const previous = await this.#readSession(state.sessionId);
      assertRuntimeControlEpochCurrent(previous, state);
      const authorizedState = restoreCurrentBuildCapabilityAuthority(state);
      const responseSubmissionHistory = buildHhResponseSubmissionHistory({
        ...authorizedState,
        responseSubmissionHistory: this.#context.responseSubmissionHistory,
      });
      const storedState = { ...authorizedState, responseSubmissionHistory: EMPTY_RESPONSE_HISTORY };
      const previousStoredState = previous ? { ...previous, responseSubmissionHistory: EMPTY_RESPONSE_HISTORY } : undefined;
      const cached = this.#context.sessions.get(state.sessionId);
      const decomposeStartedAt = performance.now();
      const decomposition = decomposeState(storedState, previousStoredState, cached?.core);
      const decomposeMs = performance.now() - decomposeStartedAt;
      /*
        Сравнение ядра стоит одну сериализацию (~доли миллисекунды), а экономит
        DPAPI-шифрование и перезапись блоба в десятки килобайт. Ядро совпадает
        байт-в-байт почти на каждом тике рантайма: события уходят в массивы,
        а скаляры ядра между событиями не меняются. Раньше блоб ядра
        перешифровывался и переписывался на каждой записи безусловно — это и был
        «снежный ком»: чем длиннее сессия, тем толще ядро, тем дороже каждый тик.
      */
      const coreJson = JSON.stringify(decomposition.core);
      const coreUnchanged = cached?.coreJson === coreJson;
      /* prepareHistoryChanges шифрует изменённые записи истории, поэтому окно
         замера шифрования открывается до него — как и раньше. */
      const encryptStartedAt = performance.now();
      const historyChanges = await prepareHistoryChanges(this.#context.responseSubmissionHistory, responseSubmissionHistory);
      const noRowChanges = decomposition.upserts.length === 0
        && decomposition.deletePrefixes.length === 0
        && decomposition.truncateArrays.length === 0
        && historyChanges.upserts.length === 0
        && historyChanges.deleteIds.length === 0;
      if (coreUnchanged && noRowChanges && (!updateActiveSessionId || this.#context.activeSessionId === state.sessionId)) {
        /* Полный no-op: на диске уже лежит ровно это состояние. Ревизия не
           растёт, диск не трогаем; запись остаётся в трассе с нулями, чтобы
           частота таких пропусков была видна при разборе. */
        this.#context.sessions.set(state.sessionId, { revision: cached!.revision, state: { ...authorizedState, responseSubmissionHistory }, core: decomposition.core, coreJson });
        this.#traceStoreWrite(state, cached!.revision, 0, 0, decomposeMs, 0, 0, Boolean(this.#context.writer), performance.now() - startedAt);
        return;
      }
      const revision = (cached?.revision ?? 0) + 1;
      const corePayload = coreUnchanged ? null : await encryptJson(decomposition.core);
      const upserts = await Promise.all(decomposition.upserts.map(async (item) => ({ ...item, payload: await encryptJson(item.value) })));
      const encryptMs = performance.now() - encryptStartedAt;
      const writeBatch: RuntimeSqliteWriteBatch = {
        sessionId: state.sessionId,
        controlEpoch: authorizedState.controlEpoch,
        revision,
        corePayload,
        deletePrefixes: decomposition.deletePrefixes,
        truncateArrays: decomposition.truncateArrays,
        upserts,
        historyDeleteIds: historyChanges.deleteIds,
        historyUpserts: historyChanges.upserts,
        updateActiveSessionId,
      };
      const sqliteStartedAt = performance.now();
      const sqliteMs = this.#context.writer
        ? await this.#context.writer.write(writeBatch)
        : (writeRuntimeSqliteBatch(this.#databasePath, writeBatch), performance.now() - sqliteStartedAt);

      const restored = { ...authorizedState, responseSubmissionHistory };
      this.#context.sessions.set(state.sessionId, { revision, state: restored, core: decomposition.core, coreJson });
      this.#context.responseSubmissionHistory = responseSubmissionHistory;
      if (updateActiveSessionId) this.#context.activeSessionId = state.sessionId;
      this.#traceStoreWrite(state, revision, decomposition.upserts.length + historyChanges.upserts.length, (corePayload?.byteLength ?? 0)
        + upserts.reduce((sum, item) => sum + item.payload.byteLength, 0)
        + historyChanges.upserts.reduce((sum, item) => sum + item.payload.byteLength, 0), decomposeMs, encryptMs, sqliteMs, Boolean(this.#context.writer), performance.now() - startedAt);
    });
  }

  #traceStoreWrite(state: RuntimeState, revision: number, changedRowCount: number, payloadBytes: number, decomposeMs: number, encryptMs: number, sqliteMs: number, sqliteOffMainThread: boolean, totalMs: number): void {
    try {
      this.#runtimeTrace?.({ event: "runtime_store_write", occurredAt: new Date().toISOString(), sessionId: state.sessionId, correlationId: state.correlationId, revision, changedRowCount, payloadBytes, decomposeMs, encryptMs, sqliteMs, sqliteOffMainThread, totalMs });
    } catch {
      // Diagnostics must never become a durable-storage dependency.
    }
  }

  #run<T>(operation: () => Promise<T>): Promise<T> {
    return this.#context.queue.run(async () => {
      await this.#initialize();
      return operation();
    });
  }

  async #initialize(): Promise<void> {
    if (this.#context.initialized) return;
    if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error("file_runtime_session_storage_unavailable");
    await mkdir(dirname(this.#databasePath), { recursive: true });
    withDatabase(this.#databasePath, migrateDatabase);
    const migrated = withDatabase(this.#databasePath, (db) => readMetadata(db, "legacy_migrated") === "1");
    if (!migrated) {
      const legacy = await readLegacyDocument(this.#legacyPath);
      if (legacy) await this.#importLegacyDocument(legacy.document);
      if (legacy?.legacyPlaintext) await writeLegacyDocumentAtomic(this.#legacyPath, legacy.document);
      withDatabase(this.#databasePath, (db) => setMetadata(db, "legacy_migrated", "1"));
    }
    this.#context.activeSessionId = withDatabase(this.#databasePath, (db) => readMetadata(db, "active_session_id") ?? undefined);
    this.#context.responseSubmissionHistory = await readResponseHistory(this.#databasePath);
    this.#context.initialized = true;
  }

  async #importLegacyDocument(document: LegacyRuntimeSessionDocument): Promise<void> {
    const historyRows = await Promise.all(document.responseSubmissionHistory.records.map(async (record) => ({
      recordId: record.responseLedgerRecordId,
      effectiveAt: record.effectiveAt,
      payload: await encryptJson(record),
    })));
    for (const state of Object.values(document.sessions)) {
      const authorized = restoreCurrentBuildCapabilityAuthority({ ...state, responseSubmissionHistory: EMPTY_RESPONSE_HISTORY });
      const decomposition = decomposeState(authorized);
      const corePayload = await encryptJson(decomposition.core);
      const rows = await Promise.all(decomposition.upserts.map(async (item) => ({ ...item, payload: await encryptJson(item.value) })));
      withDatabase(this.#databasePath, (db) => transaction(db, () => {
        db.prepare("INSERT OR REPLACE INTO runtime_sessions(session_id, control_epoch, revision, core_payload) VALUES (?, ?, 1, ?)").run(
          state.sessionId, state.controlEpoch, corePayload,
        );
        for (const item of rows) db.prepare("INSERT OR REPLACE INTO runtime_collection_items(session_id, path, item_index, revision, payload) VALUES (?, ?, ?, 1, ?)").run(state.sessionId, item.path, item.itemIndex, item.payload);
      }));
    }
    withDatabase(this.#databasePath, (db) => transaction(db, () => {
      for (const row of historyRows) db.prepare("INSERT OR REPLACE INTO runtime_response_history(record_id, effective_at, payload) VALUES (?, ?, ?)").run(row.recordId, row.effectiveAt, row.payload);
      if (document.activeSessionId) setMetadata(db, "active_session_id", document.activeSessionId);
    }));
  }

  async #readSession(sessionId: string): Promise<RuntimeState | undefined> {
    /* Сначала только номер ревизии: при живом кэше — а он живой на каждой
       записи — нет причин поднимать с диска блоб ядра ради сравнения числа. */
    const header = withDatabase(this.#databasePath, (db) => db.prepare("SELECT revision FROM runtime_sessions WHERE session_id=?").get(sessionId) as SqlRow | undefined);
    if (!header) return undefined;
    const revision = Number(header.revision);
    const cached = this.#context.sessions.get(sessionId);
    if (cached?.revision === revision) return { ...cached.state, responseSubmissionHistory: this.#context.responseSubmissionHistory };
    const payloadRow = withDatabase(this.#databasePath, (db) => db.prepare("SELECT core_payload FROM runtime_sessions WHERE session_id=?").get(sessionId) as SqlRow | undefined);
    if (!payloadRow) return undefined;
    const storedCore = await decryptJson(payloadRow.core_payload) as Record<string, unknown>;
    const core = structuredClone(storedCore);
    const rows = withDatabase(this.#databasePath, (db) => db.prepare(`SELECT path, item_index, payload FROM runtime_collection_items
      WHERE session_id=? ORDER BY (length(path)-length(replace(path,'/',''))), path, item_index`).all(sessionId) as SqlRow[]);
    const stalePaths = new Set<string>();
    for (const row of rows) {
      const path = String(row.path);
      const target = resolveArrayAtPath(core, path);
      if (!target) {
        stalePaths.add(path);
        continue;
      }
      target[Number(row.item_index)] = await decryptJson(row.payload);
    }
    if (stalePaths.size) {
      withDatabase(this.#databasePath, (db) => transaction(db, () => {
        for (const path of stalePaths) {
          const [lowerBound, upperBound] = collectionPathDescendantBounds(path);
          db.prepare(RUNTIME_COLLECTION_EXACT_DELETE_SQL).run(sessionId, path);
          db.prepare(RUNTIME_COLLECTION_PREFIX_DELETE_SQL).run(sessionId, lowerBound, upperBound);
        }
      }));
    }
    if (core.sessionId !== sessionId || !Array.isArray(core.events)) throw new Error("invalid_session");
    const state = restoreCurrentBuildCapabilityAuthority({ ...(core as unknown as RuntimeState), responseSubmissionHistory: this.#context.responseSubmissionHistory });
    /* coreJson из прочитанного ядра может отличаться порядком ключей от свежей
       декомпозиции — тогда сравнение даст «изменилось» и блоб просто запишется.
       Ложного «не изменилось» это дать не может. */
    this.#context.sessions.set(sessionId, { revision, state, core: storedCore, coreJson: JSON.stringify(storedCore) });
    return { ...state };
  }
}

function writeRuntimeSqliteBatch(databasePath: string, batch: RuntimeSqliteWriteBatch): void {
  withDatabase(databasePath, (db) => transaction(db, () => {
    if (batch.corePayload === null) {
      db.prepare("UPDATE runtime_sessions SET control_epoch=?, revision=? WHERE session_id=?").run(batch.controlEpoch, batch.revision, batch.sessionId);
    } else {
      db.prepare(`INSERT INTO runtime_sessions(session_id, control_epoch, revision, core_payload)
        VALUES (?, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET
        control_epoch=excluded.control_epoch, revision=excluded.revision, core_payload=excluded.core_payload`).run(
        batch.sessionId, batch.controlEpoch, batch.revision, batch.corePayload,
      );
    }
    for (const prefix of batch.deletePrefixes) {
      const [lowerBound, upperBound] = collectionPathDescendantBounds(prefix);
      db.prepare(RUNTIME_COLLECTION_EXACT_DELETE_SQL).run(batch.sessionId, prefix);
      db.prepare(RUNTIME_COLLECTION_PREFIX_DELETE_SQL).run(batch.sessionId, lowerBound, upperBound);
    }
    for (const item of batch.truncateArrays) db.prepare("DELETE FROM runtime_collection_items WHERE session_id=? AND path=? AND item_index>=?").run(batch.sessionId, item.path, item.length);
    for (const item of batch.upserts) {
      db.prepare(`INSERT INTO runtime_collection_items(session_id, path, item_index, revision, payload)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT(session_id, path, item_index) DO UPDATE SET
        revision=excluded.revision, payload=excluded.payload`).run(batch.sessionId, item.path, item.itemIndex, batch.revision, item.payload);
    }
    for (const recordId of batch.historyDeleteIds) db.prepare("DELETE FROM runtime_response_history WHERE record_id=?").run(recordId);
    for (const item of batch.historyUpserts) {
      db.prepare(`INSERT INTO runtime_response_history(record_id, effective_at, payload) VALUES (?, ?, ?)
        ON CONFLICT(record_id) DO UPDATE SET effective_at=excluded.effective_at, payload=excluded.payload`).run(item.recordId, item.effectiveAt, item.payload);
    }
    if (batch.updateActiveSessionId) setMetadata(db, "active_session_id", batch.sessionId);
  }));
}

class RuntimeSqliteWriteWorker {
  readonly #databasePath: string;
  #worker: Worker | null = null;
  #nextRequestId = 1;
  readonly #pending = new Map<number, { resolve(durationMs: number): void; reject(error: Error): void }>();

  constructor(databasePath: string) { this.#databasePath = databasePath; }

  async write(batch: RuntimeSqliteWriteBatch): Promise<number> {
    try { return await this.#requestWithinTimeout(batch); }
    catch {
      await this.#reset();
      /*
        Таймаут раньше был единственной ошибкой без повтора — и именно он
        завершил полевую сессию 01–02.08.2026 на пятом часу работы. Повтор
        безопасен: батч идемпотентен (детерминированные upsert/delete в одной
        транзакции), а убитый воркер откатывает незакоммиченное. Значит, после
        сброса воркера применить тот же батч заново — то же конечное состояние,
        успел первый воркер закоммитить или нет. Второй таймаут подряд —
        уже настоящая поломка, она по-прежнему летит наверх.
      */
      return this.#requestWithinTimeout(batch).catch((retryError) => { void this.#reset(); throw retryError; });
    }
  }

  close(): Promise<void> { return this.#reset(); }

  #request(batch: RuntimeSqliteWriteBatch): Promise<number> {
    const worker = this.#worker ?? this.#spawn();
    const requestId = this.#nextRequestId++;
    return new Promise<number>((resolve, reject) => {
      this.#pending.set(requestId, { resolve, reject });
      worker.postMessage({ requestId, batch });
    });
  }

  async #requestWithinTimeout(batch: RuntimeSqliteWriteBatch): Promise<number> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.#request(batch),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("runtime_sqlite_writer_timeout")), RUNTIME_SQLITE_WRITE_TIMEOUT_MS);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  #spawn(): Worker {
    const worker = new Worker(RUNTIME_SQLITE_WRITER_SOURCE, { eval: true, workerData: { databasePath: this.#databasePath } });
    worker.unref();
    worker.on("message", (message: { requestId?: unknown; ok?: unknown; durationMs?: unknown; error?: unknown }) => {
      const requestId = Number(message.requestId);
      const pending = this.#pending.get(requestId);
      if (!pending) return;
      this.#pending.delete(requestId);
      if (message.ok === true) pending.resolve(Number(message.durationMs) || 0);
      else pending.reject(new Error(typeof message.error === "string" ? message.error : "runtime_sqlite_writer_failed"));
    });
    worker.on("error", (error) => this.#fail(worker, error instanceof Error ? error : new Error(String(error))));
    worker.on("exit", (code) => { if (this.#worker === worker && code !== 0) this.#fail(worker, new Error(`runtime_sqlite_writer_exit:${code}`)); });
    this.#worker = worker;
    return worker;
  }

  #fail(worker: Worker, error: Error): void {
    if (this.#worker !== worker) return;
    this.#worker = null;
    for (const pending of this.#pending.values()) pending.reject(error);
    this.#pending.clear();
  }

  async #reset(): Promise<void> {
    const worker = this.#worker;
    this.#worker = null;
    if (!worker) return;
    for (const pending of this.#pending.values()) pending.reject(new Error("runtime_sqlite_writer_closed"));
    this.#pending.clear();
    await Promise.race([
      worker.terminate(),
      new Promise<void>((resolveStop) => setTimeout(resolveStop, RUNTIME_SQLITE_WORKER_STOP_TIMEOUT_MS)),
    ]);
  }
}

const RUNTIME_SQLITE_WRITER_SOURCE = String.raw`
const { parentPort, workerData } = require("node:worker_threads");
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(workerData.databasePath, { enableForeignKeyConstraints: true, defensive: true });
// Контрольные точки WAL воркер ставит сам: автоматические срабатывают внутри
// COMMIT и растягивают ровно ту запись, которой не повезло перешагнуть порог.
// Без них WAL растёт часами, и вместе с ним ползёт время каждой записи —
// в полевом прогоне это закончилось runtime sqlite writer timeout.
db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA wal_autocheckpoint=0;");
const CHECKPOINT_EVERY_COMMITS = 32;
const CHECKPOINT_TRUNCATE_PAGES = 4096;
let commitsSinceCheckpoint = 0;
const checkpointWal = () => {
  try {
    const passive = db.prepare("PRAGMA wal_checkpoint(PASSIVE)").get();
    // Пассивная точка не ждёт читателей; если WAL всё равно толстый (страниц
    // больше порога ~16 МБ), одна усекающая точка возвращает файл к нулю.
    if (passive && Number(passive.log) > CHECKPOINT_TRUNCATE_PAGES) db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } catch {}
};
const upsertSession = db.prepare("INSERT INTO runtime_sessions(session_id, control_epoch, revision, core_payload) VALUES (?, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET control_epoch=excluded.control_epoch, revision=excluded.revision, core_payload=excluded.core_payload");
const bumpSessionRevision = db.prepare("UPDATE runtime_sessions SET control_epoch=?, revision=? WHERE session_id=?");
const deleteExact = db.prepare(${JSON.stringify(RUNTIME_COLLECTION_EXACT_DELETE_SQL)});
// Do not restore GLOB here: it only used session_id from the composite index and
// made every Turbo prefix deletion rescan the entire session database.
const deletePrefix = db.prepare(${JSON.stringify(RUNTIME_COLLECTION_PREFIX_DELETE_SQL)});
const truncateArray = db.prepare("DELETE FROM runtime_collection_items WHERE session_id=? AND path=? AND item_index>=?");
const upsertCollection = db.prepare("INSERT INTO runtime_collection_items(session_id, path, item_index, revision, payload) VALUES (?, ?, ?, ?, ?) ON CONFLICT(session_id, path, item_index) DO UPDATE SET revision=excluded.revision, payload=excluded.payload");
const deleteHistory = db.prepare("DELETE FROM runtime_response_history WHERE record_id=?");
const upsertHistory = db.prepare("INSERT INTO runtime_response_history(record_id, effective_at, payload) VALUES (?, ?, ?) ON CONFLICT(record_id) DO UPDATE SET effective_at=excluded.effective_at, payload=excluded.payload");
const upsertMetadata = db.prepare("INSERT INTO runtime_metadata(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
parentPort.on("message", ({ requestId, batch }) => {
  const startedAt = performance.now();
  try {
    db.exec("BEGIN IMMEDIATE");
    if (batch.corePayload === null) bumpSessionRevision.run(batch.controlEpoch, batch.revision, batch.sessionId);
    else upsertSession.run(batch.sessionId, batch.controlEpoch, batch.revision, Buffer.from(batch.corePayload));
    for (const prefix of batch.deletePrefixes) {
      deleteExact.run(batch.sessionId, prefix);
      deletePrefix.run(batch.sessionId, prefix ? prefix + "/" : "", prefix ? prefix + "0" : "\uffff");
    }
    for (const item of batch.truncateArrays) truncateArray.run(batch.sessionId, item.path, item.length);
    for (const item of batch.upserts) upsertCollection.run(batch.sessionId, item.path, item.itemIndex, batch.revision, Buffer.from(item.payload));
    for (const recordId of batch.historyDeleteIds) deleteHistory.run(recordId);
    for (const item of batch.historyUpserts) upsertHistory.run(item.recordId, item.effectiveAt, Buffer.from(item.payload));
    if (batch.updateActiveSessionId) upsertMetadata.run("active_session_id", batch.sessionId);
    db.exec("COMMIT");
    commitsSinceCheckpoint += 1;
    if (commitsSinceCheckpoint >= CHECKPOINT_EVERY_COMMITS) {
      commitsSinceCheckpoint = 0;
      checkpointWal();
    }
    parentPort.postMessage({ requestId, ok: true, durationMs: performance.now() - startedAt });
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch {}
    parentPort.postMessage({ requestId, ok: false, error: error instanceof Error ? error.message : String(error) });
  }
});
`;

function migrateDatabase(db: DatabaseSync): void {
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;");
  const version = Number(db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
  if (version > 4) throw new Error("runtime_session_store_schema_newer_than_runtime");
  if (version === 4) return;
  if (version === 1) {
    db.exec("DROP TABLE IF EXISTS runtime_persist_markers;");
  }
  if (version === 1 || version === 2) db.exec("DROP INDEX IF EXISTS runtime_collection_path_idx;");
  if (version === 1 || version === 2 || version === 3) {
    pruneDuplicatedTurboLaneCollections(db);
    db.exec("PRAGMA user_version=4;");
    return;
  }
  db.exec(`
    CREATE TABLE runtime_metadata(key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
    CREATE TABLE runtime_sessions(
      session_id TEXT PRIMARY KEY, control_epoch INTEGER NOT NULL, revision INTEGER NOT NULL, core_payload BLOB NOT NULL
    ) STRICT;
    CREATE TABLE runtime_collection_items(
      session_id TEXT NOT NULL REFERENCES runtime_sessions(session_id) ON DELETE CASCADE,
      path TEXT NOT NULL, item_index INTEGER NOT NULL, revision INTEGER NOT NULL, payload BLOB NOT NULL,
      PRIMARY KEY(session_id, path, item_index)
    ) STRICT;
    CREATE TABLE runtime_response_history(
      record_id TEXT PRIMARY KEY, effective_at TEXT NOT NULL, payload BLOB NOT NULL
    ) STRICT;
    PRAGMA user_version=4;
  `);
}

function pruneDuplicatedTurboLaneCollections(db: DatabaseSync): void {
  const remove = db.prepare("DELETE FROM runtime_collection_items WHERE path GLOB ?");
  transaction(db, () => {
    for (const path of [
      "k:turboRuntime/k:lanes/i:*/k:runtime/k:hhSourceCollection*",
      "k:turboRuntime/k:lanes/i:*/k:runtime/k:hhQueueCandidates*",
      "k:turboRuntime/k:lanes/i:*/k:runtime/k:queueFreeze/*",
      "k:turboRuntime/k:lanes/i:*/k:runtime/k:events/i:*/k:payload/k:snapshot/*",
      "k:turboRuntime/k:lanes/i:*/k:runtime/k:events/i:*/k:payload/k:newCandidates*",
      "k:turboRuntime/k:lanes/i:*/k:runtime/k:hhVacancyTerminals*",
      "k:turboRuntime/k:lanes/i:*/k:runtime/k:aiAttemptRecords*",
    ]) remove.run(path);
  });
}

function decomposeState(current: unknown, previous?: unknown, previousCore?: unknown): SessionDecomposition {
  const result: SessionDecomposition = { core: null, upserts: [], deletePrefixes: [], truncateArrays: [] };
  result.core = stripArrays(current, previous, previousCore, [], result);
  return result;
}

function stripArrays(current: unknown, previous: unknown, previousCore: unknown, path: Array<string | number>, result: SessionDecomposition): unknown {
  const currentIsObject = Boolean(current && typeof current === "object");
  const previousIsObject = Boolean(previous && typeof previous === "object");
  if (previousIsObject && (!currentIsObject || Array.isArray(current) !== Array.isArray(previous))) {
    result.deletePrefixes.push(encodePath(path));
  }
  if (Array.isArray(current)) {
    const arrayPath = encodePath(path);
    const before = Array.isArray(previous) ? previous : [];
    if (current !== previous) {
      for (let index = 0; index < current.length; index += 1) {
        if (index < before.length && (Object.is(current[index], before[index]) || isDeepStrictEqual(current[index], before[index]))) continue;
        const itemPrefix = encodePath([...path, index]);
        const previousItem = index < before.length ? before[index] : undefined;
        if (index >= before.length) result.deletePrefixes.push(itemPrefix);
        const itemCore = stripArrays(current[index], previousItem, undefined, [...path, index], result);
        result.upserts.push({ path: arrayPath, itemIndex: index, value: itemCore });
      }
      if (current.length < before.length) {
        result.truncateArrays.push({ path: arrayPath, length: current.length });
        for (let index = current.length; index < before.length; index += 1) result.deletePrefixes.push(encodePath([...path, index]));
      }
    }
    return [];
  }
  if (!current || typeof current !== "object") return current;
  if (current === previous && previousCore && typeof previousCore === "object") return previousCore;
  const currentRecord = current as Record<string, unknown>;
  const previousRecord = previous && typeof previous === "object" && !Array.isArray(previous) ? previous as Record<string, unknown> : {};
  const previousCoreRecord = previousCore && typeof previousCore === "object" && !Array.isArray(previousCore) ? previousCore as Record<string, unknown> : {};
  const core: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(currentRecord)) {
    core[key] = stripArrays(value, previousRecord[key], previousCoreRecord[key], [...path, key], result);
  }
  for (const key of Object.keys(previousRecord)) {
    if (!(key in currentRecord)) result.deletePrefixes.push(encodePath([...path, key]));
  }
  return core;
}

function encodePath(segments: Array<string | number>): string {
  return segments.map((segment) => typeof segment === "number" ? `i:${segment}` : `k:${encodeURIComponent(segment)}`).join("/");
}

function collectionPathDescendantBounds(prefix: string): readonly [string, string] {
  // Encoded descendants start with `${prefix}/`; slash sorts immediately before zero.
  return prefix ? [`${prefix}/`, `${prefix}0`] : ["", "\uffff"];
}

function decodePath(path: string): Array<string | number> {
  if (!path) return [];
  return path.split("/").map((segment) => segment.startsWith("i:") ? Number(segment.slice(2)) : decodeURIComponent(segment.slice(2)));
}

function resolveArrayAtPath(root: Record<string, unknown>, encodedPath: string): unknown[] | null {
  const segments = decodePath(encodedPath);
  let current: unknown = root;
  for (const segment of segments) {
    if (!current || typeof current !== "object") return null;
    current = (current as Record<string | number, unknown>)[segment];
  }
  return Array.isArray(current) ? current : null;
}

async function prepareHistoryChanges(previous: HhResponseSubmissionHistory, next: HhResponseSubmissionHistory): Promise<{
  upserts: Array<{ recordId: string; effectiveAt: string; payload: Buffer }>;
  deleteIds: string[];
}> {
  const previousById = new Map(previous.records.map((record) => [record.responseLedgerRecordId, record]));
  const nextIds = new Set(next.records.map((record) => record.responseLedgerRecordId));
  const changed = next.records.filter((record) => {
    const prior = previousById.get(record.responseLedgerRecordId);
    return !prior || JSON.stringify(prior) !== JSON.stringify(record);
  });
  return {
    upserts: await Promise.all(changed.map(async (record) => ({ recordId: record.responseLedgerRecordId, effectiveAt: record.effectiveAt, payload: await encryptJson(record) }))),
    deleteIds: previous.records.filter((record) => !nextIds.has(record.responseLedgerRecordId)).map((record) => record.responseLedgerRecordId),
  };
}

async function readResponseHistory(databasePath: string): Promise<HhResponseSubmissionHistory> {
  const rows = withDatabase(databasePath, (db) => db.prepare("SELECT payload FROM runtime_response_history ORDER BY effective_at, record_id").all() as SqlRow[]);
  const records = [];
  for (const row of rows) records.push(await decryptJson(row.payload));
  return parseResponseSubmissionHistory({ source: "response_ledger", records });
}

async function encryptJson(value: unknown): Promise<Buffer> {
  if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error("file_runtime_session_storage_unavailable");
  return safeStorage.encryptStringAsync(JSON.stringify(value));
}

async function decryptJson(value: unknown): Promise<unknown> {
  if (!Buffer.isBuffer(value) && !(value instanceof Uint8Array)) throw new Error("runtime_session_payload_invalid");
  const decrypted = await safeStorage.decryptStringAsync(Buffer.from(value));
  return JSON.parse(decrypted.result) as unknown;
}

/*
  Одно соединение на базу вместо открытия и закрытия на каждый запрос: главный
  поток ходит в базу десятки раз в минуту часами, и каждый открыв — это файл,
  WAL и shm заново. Все обращения главного потока сериализованы очередью
  контекста, поэтому одному соединению не с кем конфликтовать; транзакции здесь
  короткие и WAL для контрольных точек воркера не пришпиливают.
*/
const openDatabases = new Map<string, DatabaseSync>();

function withDatabase<T>(path: string, operation: (db: DatabaseSync) => T): T {
  let db = openDatabases.get(path);
  if (!db) {
    db = new DatabaseSync(path, { enableForeignKeyConstraints: true, defensive: true });
    db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;");
    openDatabases.set(path, db);
  }
  return operation(db);
}

function closeOpenDatabases(): void {
  for (const db of openDatabases.values()) {
    try { db.close(); } catch { /* закрытие при выходе — лучшее из возможного */ }
  }
  openDatabases.clear();
}

function transaction<T>(db: DatabaseSync, operation: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const value = operation();
    db.exec("COMMIT");
    return value;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function readMetadata(db: DatabaseSync, key: string): string | null {
  const row = db.prepare("SELECT value FROM runtime_metadata WHERE key=?").get(key) as SqlRow | undefined;
  return row ? String(row.value) : null;
}

function setMetadata(db: DatabaseSync, key: string, value: string): void {
  db.prepare("INSERT INTO runtime_metadata(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value);
}

function restoreCurrentBuildCapabilityAuthority(state: RuntimeState, updatedAt = new Date().toISOString()): RuntimeState {
  const previousReleaseByName = new Map((Array.isArray(state.releaseCapabilityFlags) ? state.releaseCapabilityFlags : []).map((flag) => [flag.name, flag]));
  const currentReleaseFlags = createRuntimeCapabilityFlags(updatedAt).map((flag) => {
    const previous = previousReleaseByName.get(flag.name);
    return previous && sameCapabilityAuthority(previous, flag) ? { ...flag, updatedAt: previous.updatedAt } : flag;
  });
  const capabilityFlags = ensureRuntimeCapabilityFlags(Array.isArray(state.capabilityFlags) ? state.capabilityFlags : [], updatedAt);
  return { ...state, releaseCapabilityFlags: currentReleaseFlags, capabilityFlags };
}

function sameCapabilityAuthority(left: RuntimeState["releaseCapabilityFlags"][number], right: RuntimeState["releaseCapabilityFlags"][number]): boolean {
  return left.name === right.name
    && left.enabled === right.enabled
    && left.readiness === right.readiness
    && left.disabledReason === right.disabledReason
    && isDeepStrictEqual(left.evidenceRefs, right.evidenceRefs);
}

async function readLegacyDocument(filePath: string): Promise<{ document: LegacyRuntimeSessionDocument; legacyPlaintext: boolean } | null> {
  let primaryMissing = false;
  try {
    const primary = await readLegacyStoredDocument(filePath);
    if (primary) return primary;
    primaryMissing = true;
  } catch {
    // Fall back only to the independently fsynced product-owned backup.
  }
  let backupMissing = false;
  try {
    const backup = await readLegacyStoredDocument(`${filePath}.bak`);
    if (backup) return backup;
    backupMissing = true;
  } catch {
    // Both copies must fail before the legacy store is declared unreadable.
  }
  if (primaryMissing && backupMissing) return null;
  throw new Error("file_runtime_session_store_unreadable");
}

async function readLegacyStoredDocument(filePath: string): Promise<{ document: LegacyRuntimeSessionDocument; legacyPlaintext: boolean } | null> {
  let serialized: string;
  try {
    serialized = await readFile(filePath, "utf8");
  } catch (error) {
    if (isMissingFile(error)) return null;
    throw error;
  }
  const trimmed = serialized.trim();
  if (trimmed.startsWith("{")) return { document: parseLegacyDocument(JSON.parse(trimmed) as unknown), legacyPlaintext: true };
  const decrypted = await safeStorage.decryptStringAsync(Buffer.from(trimmed, "base64"));
  return { document: parseLegacyDocument(JSON.parse(decrypted.result) as unknown), legacyPlaintext: false };
}

function parseLegacyDocument(value: unknown): LegacyRuntimeSessionDocument {
  const document = objectRecord(value);
  if (document.schemaVersion !== 1) throw new Error("invalid_schema");
  if (document.activeSessionId !== null && typeof document.activeSessionId !== "string") throw new Error("invalid_active_session");
  return {
    schemaVersion: 1,
    activeSessionId: document.activeSessionId,
    sessions: parseLegacySessions(document.sessions),
    responseSubmissionHistory: parseResponseSubmissionHistory(document.responseSubmissionHistory),
  };
}

function parseLegacySessions(value: unknown): Record<string, RuntimeState> {
  return Object.fromEntries(Object.entries(objectRecord(value)).map(([sessionId, candidate]) => {
    const state = objectRecord(candidate);
    if (state.sessionId !== sessionId || !Array.isArray(state.events)) throw new Error("invalid_session");
    return [sessionId, state as unknown as RuntimeState];
  }));
}

function parseResponseSubmissionHistory(value: unknown): HhResponseSubmissionHistory {
  const history = objectRecord(value);
  if (history.source !== "response_ledger" || !Array.isArray(history.records)) throw new Error("invalid_response_history");
  for (const candidate of history.records) {
    const record = objectRecord(candidate);
    if (typeof record.responseLedgerRecordId !== "string" || typeof record.sessionId !== "string" || typeof record.vacancyId !== "string"
      || !isCanonicalTimestamp(record.effectiveAt) || typeof record.confirmed !== "boolean" || typeof record.conservativeAmbiguityCount !== "boolean") throw new Error("invalid_response_history_record");
  }
  return history as HhResponseSubmissionHistory;
}

async function writeLegacyDocumentAtomic(filePath: string, document: LegacyRuntimeSessionDocument): Promise<void> {
  const serialized = `${(await safeStorage.encryptStringAsync(JSON.stringify(document))).toString("base64")}\n`;
  await writeFileAtomic(`${filePath}.bak`, serialized);
  await writeFileAtomic(filePath, serialized);
}

function objectRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_record");
  return value as Record<string, unknown>;
}

function isCanonicalTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value;
}

function isMissingFile(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "ENOENT");
}
