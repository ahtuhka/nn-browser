import { copyFile, mkdir, readFile } from "node:fs/promises";
import { dirname, isAbsolute } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { BrowserBookmark, BrowserDownloadRecord, BrowserHistoryVisit, BrowserLibrarySection } from "../src/desktop/contracts";
import { writeFileAtomic } from "./atomicFile";

export type { BrowserBookmark, BrowserDownloadRecord, BrowserHistoryVisit } from "../src/desktop/contracts";

export type BrowserProfileDocument = {
  schemaVersion: 1;
  bookmarks: BrowserBookmark[];
  history: BrowserHistoryVisit[];
  downloads: BrowserDownloadRecord[];
};

export type BrowserProfileMutation =
  | { type: "append-history"; visit: BrowserHistoryVisit }
  | { type: "remove-history"; visitId: string }
  | { type: "clear-history" }
  | { type: "upsert-bookmark"; bookmark: BrowserBookmark }
  | { type: "remove-bookmark"; bookmarkId: string }
  | { type: "sync-downloads"; upserts: BrowserDownloadRecord[]; removeIds: string[] }
  | { type: "delete-space"; spaceId: string };

export type BrowserLibraryQueryResult =
  | { section: "history"; items: BrowserHistoryVisit[]; total: number }
  | { section: "bookmarks"; items: BrowserBookmark[]; total: number }
  | { section: "downloads"; items: BrowserDownloadRecord[]; total: number };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/u;
const MAX_URL_LENGTH = 2_048;
const MAX_TITLE_LENGTH = 512;
const MAX_FILENAME_LENGTH = 255;
const MAX_PATH_LENGTH = 32_768;
const MAX_BOOKMARKS = 5_000;
const MAX_HISTORY = 5_000;
const MAX_DOWNLOADS = 500;

export function emptyBrowserProfileDocument(): BrowserProfileDocument {
  return { schemaVersion: 1, bookmarks: [], history: [], downloads: [] };
}

export function browserDownloadRecordEquals(left: BrowserDownloadRecord | undefined, right: BrowserDownloadRecord): boolean {
  return Boolean(left
    && left.spaceId === right.spaceId
    && left.url === right.url
    && left.filename === right.filename
    && left.state === right.state
    && left.receivedBytes === right.receivedBytes
    && left.totalBytes === right.totalBytes
    && left.isPaused === right.isPaused
    && left.startedAt === right.startedAt
    && left.finishedAt === right.finishedAt
    && left.filePath === right.filePath);
}

export function parseBrowserProfileDocument(value: unknown): BrowserProfileDocument {
  const document = objectRecord(value);
  if (document.schemaVersion !== 1 || !Array.isArray(document.bookmarks) || !Array.isArray(document.history) || !Array.isArray(document.downloads)) {
    throw new Error("invalid_browser_profile");
  }
  return {
    schemaVersion: 1,
    bookmarks: unique(document.bookmarks.map(parseBookmark)),
    history: unique(document.history.map(parseHistoryVisit)),
    downloads: unique(document.downloads.map(parseDownload)),
  };
}

export class BrowserProfileStore {
  readonly #filePath: string;
  readonly #backupPath: string;
  readonly #databasePath: string;
  #writeQueue: Promise<void> = Promise.resolve();
  #database: DatabaseSync | null = null;
  #databaseLoad: Promise<DatabaseSync> | null = null;

  constructor(filePath: string) {
    this.#filePath = filePath;
    this.#backupPath = `${filePath}.bak`;
    this.#databasePath = `${filePath}.sqlite3`;
  }

  async read(): Promise<BrowserProfileDocument> {
    await this.#writeQueue;
    return readDatabaseDocument(await this.#openDatabase());
  }

  async applyMutation(mutation: BrowserProfileMutation): Promise<void> {
    const pending = this.#writeQueue.then(async () => {
      const database = await this.#openDatabase();
      transaction(database, () => applyDatabaseMutation(database, mutation));
    });
    this.#writeQueue = pending.catch(() => undefined);
    await pending;
  }

  async queryLibrary(section: BrowserLibrarySection, query: string, offset: number, limit: number): Promise<BrowserLibraryQueryResult> {
    await this.#writeQueue;
    return queryDatabaseLibrary(await this.#openDatabase(), section, query, offset, limit);
  }

  close(): void {
    this.#database?.close();
    this.#database = null;
  }

  async #readLegacy(): Promise<BrowserProfileDocument> {
    const primary = await this.#readCandidate(this.#filePath);
    if (primary.kind === "valid") return primary.document;
    const backup = await this.#readCandidate(this.#backupPath);
    if (primary.kind === "missing") return backup.kind === "valid" ? backup.document : emptyBrowserProfileDocument();
    if (backup.kind !== "valid") throw new Error("browser_profile_unreadable");
    await this.#writeAtomic(backup.document, false);
    return backup.document;
  }

  async write(document: BrowserProfileDocument): Promise<BrowserProfileDocument> {
    const snapshot = boundedDocument(document);
    const pending = this.#writeQueue.then(async () => {
      const database = await this.#openDatabase();
      transaction(database, () => replaceDatabaseDocument(database, snapshot));
      await this.#writeAtomic(snapshot, true);
    });
    this.#writeQueue = pending.catch(() => undefined);
    await pending;
    return snapshot;
  }

  async writeRedacted(document: BrowserProfileDocument): Promise<BrowserProfileDocument> {
    const snapshot = boundedDocument(document);
    const pending = this.#writeQueue.then(async () => {
      const database = await this.#openDatabase();
      transaction(database, () => replaceDatabaseDocument(database, snapshot));
      await this.#writeAtomic(snapshot, false);
      await copyFile(this.#filePath, this.#backupPath);
    });
    this.#writeQueue = pending.catch(() => undefined);
    await pending;
    return snapshot;
  }

  async #openDatabase(): Promise<DatabaseSync> {
    if (this.#database) return this.#database;
    if (this.#databaseLoad) return this.#databaseLoad;
    const load = (async () => {
      await mkdir(dirname(this.#databasePath), { recursive: true });
      let database: DatabaseSync | undefined;
      try {
        database = new DatabaseSync(this.#databasePath, { defensive: true, enableForeignKeyConstraints: true, timeout: 5_000 });
        database.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
        createDatabaseSchema(database);
        const initialized = database.prepare("SELECT value FROM metadata WHERE key='initialized'").get() as { value?: unknown } | undefined;
        if (!initialized) {
          const legacy = boundedDocument(await this.#readLegacy());
          const initializedDatabase = database;
          transaction(initializedDatabase, () => {
            replaceDatabaseDocument(initializedDatabase, legacy);
            initializedDatabase.prepare("INSERT INTO metadata(key,value) VALUES('initialized','1')").run();
          });
        }
      } catch (error) {
        database?.close();
        throw error instanceof Error && error.message === "browser_profile_unreadable"
          ? error
          : new Error("browser_profile_unreadable", { cause: error });
      }
      if (!database) throw new Error("browser_profile_unreadable");
      this.#database = database;
      return database;
    })();
    this.#databaseLoad = load;
    try {
      return await load;
    } finally {
      if (this.#databaseLoad === load) this.#databaseLoad = null;
    }
  }

  async #readCandidate(path: string): Promise<{ kind: "valid"; document: BrowserProfileDocument } | { kind: "missing" | "invalid" }> {
    try {
      return { kind: "valid", document: parseBrowserProfileDocument(JSON.parse(await readFile(path, "utf8")) as unknown) };
    } catch (error) {
      return isMissingFile(error) ? { kind: "missing" } : { kind: "invalid" };
    }
  }

  async #writeAtomic(document: BrowserProfileDocument, preserveCurrent: boolean): Promise<void> {
    await mkdir(dirname(this.#filePath), { recursive: true });
    if (preserveCurrent) await copyFile(this.#filePath, this.#backupPath).catch((error: unknown) => {
      if (!isMissingFile(error)) throw error;
    });
    await writeFileAtomic(this.#filePath, `${JSON.stringify(document, null, 2)}\n`);
  }
}

function createDatabaseSchema(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS bookmarks (
      id TEXT PRIMARY KEY, url TEXT NOT NULL, title TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, search_text TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS history (
      id TEXT PRIMARY KEY, space_id TEXT NOT NULL, url TEXT NOT NULL,
      title TEXT NOT NULL, visited_at TEXT NOT NULL, search_text TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS history_space_time ON history(space_id, visited_at DESC);
    CREATE TABLE IF NOT EXISTS downloads (
      id TEXT PRIMARY KEY, space_id TEXT NOT NULL, url TEXT NOT NULL,
      filename TEXT NOT NULL, state TEXT NOT NULL, received_bytes INTEGER NOT NULL,
      total_bytes INTEGER NOT NULL, is_paused INTEGER, started_at TEXT NOT NULL,
      finished_at TEXT, file_path TEXT, search_text TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS downloads_space_time ON downloads(space_id, started_at DESC);
  `);
  ensureSearchTextColumns(database);
}

function ensureSearchTextColumns(database: DatabaseSync): void {
  const definitions = [
    { table: "bookmarks", fields: "url,title" },
    { table: "history", fields: "url,title" },
    { table: "downloads", fields: "url,filename" },
  ] as const;
  for (const { table, fields } of definitions) {
    const columns = database.prepare(`PRAGMA table_info(${table})`).all() as { name?: unknown }[];
    if (!columns.some((column) => column.name === "search_text")) database.exec(`ALTER TABLE ${table} ADD COLUMN search_text TEXT NOT NULL DEFAULT ''`);
    const rows = database.prepare(`SELECT rowid,${fields} FROM ${table} WHERE search_text=''`).all() as Record<string, unknown>[];
    const update = database.prepare(`UPDATE ${table} SET search_text=? WHERE rowid=?`);
    for (const row of rows) update.run(normalizeLibrarySearch(fields.split(",").map((field) => String(row[field] ?? "")).join(" ")), row.rowid as number);
  }
}

function transaction(database: DatabaseSync, operation: () => void): void {
  database.exec("BEGIN IMMEDIATE");
  try {
    operation();
    database.exec("COMMIT");
  } catch (error) {
    try { database.exec("ROLLBACK"); } catch {}
    throw error;
  }
}

function replaceDatabaseDocument(database: DatabaseSync, document: BrowserProfileDocument): void {
  database.exec("DELETE FROM bookmarks; DELETE FROM history; DELETE FROM downloads;");
  const insertBookmark = database.prepare("INSERT INTO bookmarks(id,url,title,created_at,updated_at,search_text) VALUES(?,?,?,?,?,?)");
  const insertHistory = database.prepare("INSERT INTO history(id,space_id,url,title,visited_at,search_text) VALUES(?,?,?,?,?,?)");
  const insertDownload = database.prepare("INSERT INTO downloads(id,space_id,url,filename,state,received_bytes,total_bytes,is_paused,started_at,finished_at,file_path,search_text) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)");
  for (const item of document.bookmarks) insertBookmark.run(item.id, item.url, item.title, item.createdAt, item.updatedAt, normalizeLibrarySearch(`${item.title} ${item.url}`));
  for (const item of document.history) insertHistory.run(item.id, item.spaceId, item.url, item.title, item.visitedAt, normalizeLibrarySearch(`${item.title} ${item.url}`));
  for (const item of document.downloads) insertDownload.run(item.id, item.spaceId, item.url, item.filename, item.state, item.receivedBytes, item.totalBytes, item.isPaused === undefined ? null : Number(item.isPaused), item.startedAt, item.finishedAt ?? null, item.filePath ?? null, normalizeLibrarySearch(`${item.filename} ${item.url}`));
}

function applyDatabaseMutation(database: DatabaseSync, mutation: BrowserProfileMutation): void {
  if (mutation.type === "append-history") {
    const item = parseHistoryVisit(mutation.visit);
    database.prepare("INSERT INTO history(id,space_id,url,title,visited_at,search_text) VALUES(?,?,?,?,?,?)").run(item.id, item.spaceId, item.url, item.title, item.visitedAt, normalizeLibrarySearch(`${item.title} ${item.url}`));
    database.prepare("DELETE FROM history WHERE id NOT IN (SELECT id FROM history ORDER BY rowid DESC LIMIT ?)").run(MAX_HISTORY);
  } else if (mutation.type === "remove-history") {
    database.prepare("DELETE FROM history WHERE id=?").run(uuid(mutation.visitId));
  } else if (mutation.type === "clear-history") {
    database.exec("DELETE FROM history");
  } else if (mutation.type === "upsert-bookmark") {
    const item = parseBookmark(mutation.bookmark);
    database.prepare("INSERT OR REPLACE INTO bookmarks(id,url,title,created_at,updated_at,search_text) VALUES(?,?,?,?,?,?)").run(item.id, item.url, item.title, item.createdAt, item.updatedAt, normalizeLibrarySearch(`${item.title} ${item.url}`));
    database.prepare("DELETE FROM bookmarks WHERE id NOT IN (SELECT id FROM bookmarks ORDER BY rowid DESC LIMIT ?)").run(MAX_BOOKMARKS);
  } else if (mutation.type === "remove-bookmark") {
    database.prepare("DELETE FROM bookmarks WHERE id=?").run(uuid(mutation.bookmarkId));
  } else if (mutation.type === "sync-downloads") {
    const upserts = unique(mutation.upserts.map(parseDownload)).slice(-MAX_DOWNLOADS);
    const removeIds = uniqueIds(mutation.removeIds);
    const remove = database.prepare("DELETE FROM downloads WHERE id=?");
    for (const id of removeIds) remove.run(id);
    const upsert = database.prepare(`INSERT INTO downloads
      (id,space_id,url,filename,state,received_bytes,total_bytes,is_paused,started_at,finished_at,file_path,search_text)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET
        space_id=excluded.space_id,url=excluded.url,filename=excluded.filename,state=excluded.state,
        received_bytes=excluded.received_bytes,total_bytes=excluded.total_bytes,is_paused=excluded.is_paused,
        started_at=excluded.started_at,finished_at=excluded.finished_at,file_path=excluded.file_path,
        search_text=excluded.search_text`);
    for (const item of upserts) upsert.run(item.id, item.spaceId, item.url, item.filename, item.state, item.receivedBytes, item.totalBytes, item.isPaused === undefined ? null : Number(item.isPaused), item.startedAt, item.finishedAt ?? null, item.filePath ?? null, normalizeLibrarySearch(`${item.filename} ${item.url}`));
    database.prepare("DELETE FROM downloads WHERE id NOT IN (SELECT id FROM downloads ORDER BY rowid DESC LIMIT ?)").run(MAX_DOWNLOADS);
  } else {
    const spaceId = uuid(mutation.spaceId);
    database.prepare("DELETE FROM history WHERE space_id=?").run(spaceId);
    database.prepare("DELETE FROM downloads WHERE space_id=?").run(spaceId);
  }
}

function readDatabaseDocument(database: DatabaseSync): BrowserProfileDocument {
  const bookmarks = (database.prepare("SELECT id,url,title,created_at,updated_at FROM bookmarks ORDER BY rowid").all() as Record<string, unknown>[]).map((row) => parseBookmark({ id: row.id, url: row.url, title: row.title, createdAt: row.created_at, updatedAt: row.updated_at }));
  const history = (database.prepare("SELECT id,space_id,url,title,visited_at FROM history ORDER BY rowid").all() as Record<string, unknown>[]).map((row) => parseHistoryVisit({ id: row.id, spaceId: row.space_id, url: row.url, title: row.title, visitedAt: row.visited_at }));
  const downloads = (database.prepare("SELECT id,space_id,url,filename,state,received_bytes,total_bytes,is_paused,started_at,finished_at,file_path FROM downloads ORDER BY rowid").all() as Record<string, unknown>[]).map((row) => parseDownload({
    id: row.id, spaceId: row.space_id, url: row.url, filename: row.filename, state: row.state,
    receivedBytes: row.received_bytes, totalBytes: row.total_bytes,
    ...(row.is_paused == null ? {} : { isPaused: Boolean(row.is_paused) }),
    startedAt: row.started_at, ...(row.finished_at == null ? {} : { finishedAt: row.finished_at }),
    ...(row.file_path == null ? {} : { filePath: row.file_path }),
  }));
  return { schemaVersion: 1, bookmarks, history, downloads };
}

function queryDatabaseLibrary(database: DatabaseSync, section: BrowserLibrarySection, query: string, offset: number, limit: number): BrowserLibraryQueryResult {
  const table = section;
  const order = section === "history" ? "visited_at" : section === "bookmarks" ? "updated_at" : "started_at";
  const pattern = `%${escapeSqlLike(normalizeLibrarySearch(query.trim()))}%`;
  const where = query.trim() ? "WHERE search_text LIKE ? ESCAPE '\\'" : "";
  const values = query.trim() ? [pattern] : [];
  const total = Number((database.prepare(`SELECT COUNT(*) AS count FROM ${table} ${where}`).get(...values) as { count?: unknown } | undefined)?.count ?? 0);
  const rows = database.prepare(`SELECT * FROM ${table} ${where} ORDER BY ${order} DESC,rowid DESC LIMIT ? OFFSET ?`).all(...values, limit, offset) as Record<string, unknown>[];
  if (section === "history") return { section, total, items: rows.map((row) => parseHistoryVisit({ id: row.id, spaceId: row.space_id, url: row.url, title: row.title, visitedAt: row.visited_at })) };
  if (section === "bookmarks") return { section, total, items: rows.map((row) => parseBookmark({ id: row.id, url: row.url, title: row.title, createdAt: row.created_at, updatedAt: row.updated_at })) };
  return { section, total, items: rows.map((row) => parseDownload({
    id: row.id, spaceId: row.space_id, url: row.url, filename: row.filename, state: row.state,
    receivedBytes: row.received_bytes, totalBytes: row.total_bytes,
    ...(row.is_paused == null ? {} : { isPaused: Boolean(row.is_paused) }), startedAt: row.started_at,
    ...(row.finished_at == null ? {} : { finishedAt: row.finished_at }), ...(row.file_path == null ? {} : { filePath: row.file_path }),
  })) };
}

function normalizeLibrarySearch(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase("ru");
}

function escapeSqlLike(value: string): string {
  return value.replace(/[\\%_]/gu, (character) => `\\${character}`);
}

function boundedDocument(document: BrowserProfileDocument): BrowserProfileDocument {
  const parsed = parseBrowserProfileDocument(document);
  return {
    schemaVersion: 1,
    bookmarks: parsed.bookmarks.slice(-MAX_BOOKMARKS),
    history: parsed.history.slice(-MAX_HISTORY),
    downloads: parsed.downloads.slice(-MAX_DOWNLOADS),
  };
}

function parseBookmark(value: unknown): BrowserBookmark {
  const item = objectRecord(value);
  return {
    id: uuid(item.id),
    url: httpUrl(item.url),
    title: text(item.title, MAX_TITLE_LENGTH, true),
    createdAt: timestamp(item.createdAt),
    updatedAt: timestamp(item.updatedAt),
  };
}

function parseHistoryVisit(value: unknown): BrowserHistoryVisit {
  const item = objectRecord(value);
  return {
    id: uuid(item.id),
    spaceId: uuid(item.spaceId),
    url: httpUrl(item.url),
    title: text(item.title, MAX_TITLE_LENGTH, true),
    visitedAt: timestamp(item.visitedAt),
  };
}

function parseDownload(value: unknown): BrowserDownloadRecord {
  const item = objectRecord(value);
  if (item.state !== "progressing" && item.state !== "completed" && item.state !== "cancelled" && item.state !== "interrupted") {
    throw new Error("invalid_browser_profile");
  }
  return {
    id: uuid(item.id),
    spaceId: uuid(item.spaceId),
    url: httpUrl(item.url),
    filename: filename(item.filename),
    state: item.state,
    receivedBytes: bytes(item.receivedBytes),
    totalBytes: bytes(item.totalBytes),
    ...(item.isPaused === undefined ? {} : { isPaused: boolean(item.isPaused) }),
    startedAt: timestamp(item.startedAt),
    ...(item.finishedAt === undefined ? {} : { finishedAt: timestamp(item.finishedAt) }),
    ...(item.filePath === undefined ? {} : { filePath: filePath(item.filePath) }),
  };
}

function unique<T extends { id: string }>(items: T[]): T[] {
  const ids = new Set<string>();
  for (const item of items) {
    if (ids.has(item.id)) throw new Error("invalid_browser_profile");
    ids.add(item.id);
  }
  return items;
}

function uniqueIds(values: unknown[]): string[] {
  const ids = values.map(uuid);
  if (new Set(ids).size !== ids.length) throw new Error("invalid_browser_profile");
  return ids;
}

function objectRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_browser_profile");
  return value as Record<string, unknown>;
}

function uuid(value: unknown): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) throw new Error("invalid_browser_profile");
  return value.toLowerCase();
}

function httpUrl(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > MAX_URL_LENGTH || CONTROL_CHARACTER_PATTERN.test(value)) throw new Error("invalid_browser_profile");
  const url = new URL(value);
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) throw new Error("invalid_browser_profile");
  return url.href;
}

function text(value: unknown, maxLength: number, allowEmpty: boolean): string {
  if (typeof value !== "string" || (!allowEmpty && !value) || value.length > maxLength || CONTROL_CHARACTER_PATTERN.test(value)) {
    throw new Error("invalid_browser_profile");
  }
  return value;
}

function filename(value: unknown): string {
  const parsed = text(value, MAX_FILENAME_LENGTH, false);
  if (parsed === "." || parsed === ".." || /[\\/]/u.test(parsed)) throw new Error("invalid_browser_profile");
  return parsed;
}

function filePath(value: unknown): string {
  const parsed = text(value, MAX_PATH_LENGTH, false);
  if (!isAbsolute(parsed)) throw new Error("invalid_browser_profile");
  return parsed;
}

function timestamp(value: unknown): string {
  if (typeof value !== "string") throw new Error("invalid_browser_profile");
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString() !== value) throw new Error("invalid_browser_profile");
  return value;
}

function bytes(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 0) throw new Error("invalid_browser_profile");
  return Number(value);
}

function boolean(value: unknown): boolean {
  if (typeof value !== "boolean") throw new Error("invalid_browser_profile");
  return value;
}

function isMissingFile(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "ENOENT");
}
