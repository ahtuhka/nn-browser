import { access, appendFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { createCipheriv, createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import { CandidateCrmStore } from "./candidateCrmStore";
import type { CandidateCrmAutopilotRunEvent } from "../src/domain/candidate-crm/CandidateCrmSnapshot";

let directory: string;
const stores: CandidateCrmStore[] = [];

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "nn-candidate-crm-"));
});

afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  await rm(directory, { recursive: true, force: true });
});

describe("CandidateCrmStore", () => {
  it("persists a monotonic revision only for analytics source changes", async () => {
    const store = storeAt();
    expect(await store.readAnalyticsRevision()).toBe(0);

    await store.upsertEntities([{
      entityKey: "hh-1:company_intelligence:employer-1",
      entityType: "company_intelligence",
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:00:00.000Z",
      payload: { employerId: "employer-1", notes: "not a situation fact" },
    }]);
    expect(await store.readAnalyticsRevision()).toBe(0);

    const message = {
      entityKey: "hh-1:message:chat-1:message-1",
      entityType: "message" as const,
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:01:00.000Z",
      payload: { chatId: "chat-1", messageId: "message-1", actorKind: "recruiter", createdAt: "2026-07-13T12:01:00.000Z", text: "Здравствуйте" },
    };
    await store.upsertEntities([message]);
    expect(await store.readAnalyticsRevision()).toBe(1);

    await store.upsertEntities([message]);
    expect(await store.readAnalyticsRevision()).toBe(1);
    store.close();

    const reopened = storeAt();
    expect(await reopened.readAnalyticsRevision()).toBe(1);
    await reopened.deleteAccountSpace("hh-1");
    expect(await reopened.readAnalyticsRevision()).toBe(2);
  });

  it("reuses an overview projection until its source or exact time boundary changes", async () => {
    const store = storeAt();
    await store.upsertEntities([{
      entityKey: "hh-1:profile:current",
      entityType: "profile",
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:00:00.000Z",
      payload: { name: "Иван" },
    }]);

    const first = await store.readSnapshot("2026-07-13T12:05:00.000Z", new Set(["hh-1"]));
    const second = await store.readSnapshot("2026-07-13T12:06:00.000Z", new Set(["hh-1"]));

    expect(second.generatedAt).toBe("2026-07-13T12:06:00.000Z");
    expect({ ...second, generatedAt: first.generatedAt }).toEqual(first);

    await store.upsertEntities([{
      entityKey: "hh-1:profile:current",
      entityType: "profile",
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:07:00.000Z",
      payload: { name: "Иван Петров" },
    }]);
    expect((await store.readSnapshot("2026-07-13T12:07:00.000Z", new Set(["hh-1"]))).candidate?.profiles[0]?.name).toBe("Иван Петров");
  });

  it("keeps the full selected-company history behind the lightweight overview", async () => {
    const store = storeAt();
    await store.upsertEntities([
      {
        entityKey: "hh-1:negotiation:vacancy-1",
        entityType: "negotiation",
        accountSpaceId: "hh-1",
        observedAt: "2026-07-13T12:00:00.000Z",
        payload: { vacancyId: "vacancy-1", chatId: "chat-1", employerId: "employer-1", employerName: "ACME", vacancyTitle: "Инженер", createdAt: "2026-07-13T10:00:00.000Z" },
      },
      {
        entityKey: "hh-1:conversation:chat-1",
        entityType: "conversation",
        accountSpaceId: "hh-1",
        observedAt: "2026-07-13T12:00:00.000Z",
        payload: { vacancyId: "vacancy-1", chatId: "chat-1", employerId: "employer-1", employerName: "ACME", activeOnProvider: true },
      },
      ...Array.from({ length: 120 }, (_, index) => ({
        entityKey: `hh-1:message:chat-1:${index}`,
        entityType: "message" as const,
        accountSpaceId: "hh-1",
        observedAt: new Date(Date.parse("2026-07-13T10:01:00.000Z") + index * 1_000).toISOString(),
        payload: {
          vacancyId: "vacancy-1",
          chatId: "chat-1",
          messageId: String(index),
          actorKind: index % 2 ? "candidate" : "recruiter",
          createdAt: new Date(Date.parse("2026-07-13T10:01:00.000Z") + index * 1_000).toISOString(),
          text: `Сообщение ${index}`,
        },
      })),
    ]);

    const overview = await store.readSnapshot("2026-07-13T12:05:00.000Z", new Set(["hh-1"]));
    const company = overview.companies[0]!;
    const opportunities = overview.opportunities.filter((item) => item.employerId === company.employerId);
    const firstPage = await store.readCompanyActivityPage(company, opportunities, undefined, 50);
    const secondPage = await store.readCompanyActivityPage(company, opportunities, firstPage.nextCursor!, 500);
    const activity = [...firstPage.events, ...secondPage.events];

    expect(overview.activityEvents).toBeUndefined();
    expect(activity.filter((event) => event.kind.endsWith("_message"))).toHaveLength(120);
    expect(firstPage.total).toBe(activity.length);
    expect(secondPage.nextCursor).toBeNull();
    expect(activity.some((event) => event.text === "Сообщение 0")).toBe(true);
    expect(activity.some((event) => event.text === "Сообщение 119")).toBe(true);
  });

  it("invalidates a cached overview exactly when an old recruiter promise becomes due", async () => {
    const store = storeAt();
    await store.upsertEntities([
      {
        entityKey: "hh-1:negotiation:promise",
        entityType: "negotiation",
        accountSpaceId: "hh-1",
        observedAt: "2026-07-08T12:00:00.000Z",
        payload: { vacancyId: "promise", chatId: "promise-chat", employerName: "Promise Co", providerState: "VIEWED" },
      },
      {
        entityKey: "hh-1:conversation:promise",
        entityType: "conversation",
        accountSpaceId: "hh-1",
        observedAt: "2026-07-08T12:00:00.000Z",
        payload: { vacancyId: "promise", chatId: "promise-chat", activeOnProvider: true },
      },
      {
        entityKey: "hh-1:message:promise:1",
        entityType: "message",
        accountSpaceId: "hh-1",
        observedAt: "2026-07-08T09:00:00.000Z",
        payload: { chatId: "promise-chat", messageId: "1", actorKind: "recruiter", createdAt: "2026-07-08T09:00:00.000Z", text: "Вернёмся с решением до пятницы" },
      },
    ]);

    expect((await store.readSnapshot("2026-07-10T23:59:59.998Z")).actions).toEqual([]);
    expect((await store.readSnapshot("2026-07-10T23:59:59.999Z")).actions).toMatchObject([{ kind: "follow_up" }]);
  });

  it("upgrades schema 9 in place and preserves additive legacy payloads alongside temporal resume metrics", async () => {
    const path = join(directory, "candidate-crm.v2.sqlite3");
    const legacy = storeAt();
    await legacy.upsertEntities([{
      entityKey: "hh-1:profile:current",
      entityType: "profile",
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:00:00.000Z",
      payload: { name: "Legacy profile without a payload version" },
    }]);
    legacy.close();
    const versionNine = new DatabaseSync(path);
    versionNine.exec("PRAGMA user_version=9");
    versionNine.close();

    const migrated = storeAt();
    await migrated.upsertEntities([
      {
        entityKey: "hh-1:resume_metric_snapshot:resume-a:2026-07-13T12:00:00.000Z",
        entityType: "resume_metric_snapshot",
        accountSpaceId: "hh-1",
        observedAt: "2026-07-13T12:00:00.000Z",
        payload: { payloadSchemaVersion: 1, resumeHash: "resume-a", capturedAt: "2026-07-13T12:00:00.000Z", metricWindow: "all_time", views: 12 },
      },
    ]);

    expect((await migrated.readEntities("profile"))[0]?.payload).toEqual({ name: "Legacy profile without a payload version" });
    expect(await migrated.readEntities("resume_metric_snapshot")).toMatchObject([{ payload: { payloadSchemaVersion: 1, metricWindow: "all_time", views: 12 } }]);
    migrated.close();

    const verified = new DatabaseSync(path, { readOnly: true });
    expect(Number(verified.prepare("PRAGMA user_version").get()?.user_version)).toBe(10);
    expect(verified.prepare("PRAGMA quick_check").get()).toMatchObject({ quick_check: "ok" });
    verified.close();
  });

  it("rejects a newer schema before applying PRAGMAs or creating runtime tables", async () => {
    const path = join(directory, "candidate-crm.v2.sqlite3");
    const legacyJournalPath = join(directory, "observations.v1.ndjson.enc");
    const newer = new DatabaseSync(path);
    newer.exec("CREATE TABLE future_owner(value TEXT) STRICT; INSERT INTO future_owner VALUES('untouched'); PRAGMA user_version=11;");
    newer.close();
    await writeFile(legacyJournalPath, "future runtime owns this too\n", "utf8");
    const before = await readFile(path);

    await expect(storeAt().readEntities("message")).rejects.toThrow("candidate_crm_store_schema_newer_than_runtime");

    expect(await readFile(path)).toEqual(before);
    await expect(readFile(legacyJournalPath, "utf8")).resolves.toBe("future runtime owns this too\n");
    const verified = new DatabaseSync(path, { readOnly: true });
    expect(Number(verified.prepare("PRAGMA user_version").get()?.user_version)).toBe(11);
    expect(verified.prepare("SELECT value FROM future_owner").get()).toMatchObject({ value: "untouched" });
    expect(verified.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()).toEqual([{ name: "future_owner" }]);
    verified.close();
  });

  it("refuses a future schema in an uncheckpointed WAL without changing its files", async () => {
    const path = join(directory, "candidate-crm.v2.sqlite3");
    const script = `const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.argv[1]); db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE future_owner(value TEXT) STRICT; PRAGMA user_version=99; INSERT INTO future_owner VALUES('untouched');"); process.exit(23);`;
    const child = spawnSync(process.execPath, ["-e", script, path], { stdio: "ignore" });
    expect(child.status).toBe(23);
    const paths = [path, `${path}-wal`, `${path}-shm`];
    await expect(Promise.all(paths.map((file) => access(file)))).resolves.toBeDefined();
    const before = new Map(await Promise.all(paths.map(async (file) => [file, await readFile(file)] as const)));

    await expect(storeAt().readEntities()).rejects.toThrow("candidate_crm_store_schema_newer_than_runtime");

    for (const file of paths) await expect(readFile(file)).resolves.toEqual(before.get(file));
  });

  it("removes unchanged monolithic recovery files only after a verified SQLite reopen", async () => {
    await writeLegacyStateCopies(directory, legacyStateWithMessage("migrated safely"));

    const first = storeAt();
    await expect(first.readEntities("message")).resolves.toMatchObject([{ payload: { text: "migrated safely" } }]);
    await expect(access(join(directory, "latest.v1.enc"))).resolves.toBeUndefined();
    await expect(access(join(directory, "latest.v1.enc.bak"))).resolves.toBeUndefined();
    first.close();

    const reopened = storeAt();
    await expect(reopened.readEntities("message")).resolves.toMatchObject([{ payload: { text: "migrated safely" } }]);
    await expect(access(join(directory, "latest.v1.enc"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(access(join(directory, "latest.v1.enc.bak"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("preserves legacy recovery files changed after migration", async () => {
    await writeLegacyStateCopies(directory, legacyStateWithMessage("old recovery"));
    const first = storeAt();
    await first.readEntities("message");
    first.close();
    await writeFile(join(directory, "latest.v1.enc"), "newer legacy writer touched this file\n", "utf8");

    await expect(storeAt().readEntities("message")).resolves.toMatchObject([{ payload: { text: "old recovery" } }]);

    await expect(access(join(directory, "latest.v1.enc"))).resolves.toBeUndefined();
    await expect(access(join(directory, "latest.v1.enc.bak"))).resolves.toBeUndefined();
  });

  it("recovers the last committed state from SQLite even if a stale legacy primary is corrupt", async () => {
    const store = storeAt();
    await store.upsertEntities([{
      entityKey: "hh-1:message:chat-1:message-1",
      entityType: "message",
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:00:00.000Z",
      payload: { chatId: "chat-1", messageId: "message-1", actorKind: "recruiter", createdAt: "2026-07-13T11:00:00.000Z", text: "recovery evidence" },
    }]);
    await writeFile(join(directory, "latest.v1.enc"), "corrupted-primary\n", "utf8");

    const recovered = await storeAt().readEntities("message");

    expect(recovered[0]?.payload.text).toBe("recovery evidence");
    await expect(access(join(directory, "candidate-crm.v2.sqlite3"))).resolves.toBeUndefined();
  });

  it("migrates the previous two-column SQLite table without losing encrypted rows", async () => {
    const path = join(directory, "candidate-crm.v2.sqlite3");
    const key = Buffer.alloc(32, 7);
    const entity = {
      entityKey: "hh-1:message:chat-1:old",
      entityType: "message",
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:00:00.000Z",
      payload: { chatId: "chat-1", messageId: "old", text: "legacy row" },
      payloadHash: createHash("sha256").update(JSON.stringify({ chatId: "chat-1", messageId: "old", text: "legacy row" })).digest("hex"),
      firstObservedAt: "2026-07-13T12:00:00.000Z",
      lastObservedAt: "2026-07-13T12:00:00.000Z",
    };
    const database = new DatabaseSync(path);
    database.exec("CREATE TABLE settings(name TEXT PRIMARY KEY,payload BLOB NOT NULL) STRICT; CREATE TABLE metadata(id INTEGER PRIMARY KEY,payload BLOB NOT NULL) STRICT; CREATE TABLE entities(key_hash TEXT PRIMARY KEY,payload BLOB NOT NULL) STRICT; CREATE TABLE autopilot_events(id INTEGER PRIMARY KEY AUTOINCREMENT,payload BLOB NOT NULL) STRICT;");
    database.prepare("INSERT INTO settings VALUES('data_key',?)").run(Buffer.from(`cipher:${key.toString("base64")}`));
    database.prepare("INSERT INTO metadata VALUES(1,?)").run(legacyEncryptedPayload(key, { schemaVersion: 1, updatedAt: entity.observedAt, providerDataUpdatedAt: entity.observedAt, lastCollectionAt: entity.observedAt, lastCollectionStatus: "completed", lastCollectionErrors: [] }));
    database.prepare("INSERT INTO entities VALUES(?,?)").run(createHash("sha256").update(entity.entityKey).digest("hex"), legacyEncryptedPayload(key, entity));
    database.close();

    await expect(storeAt().readEntities("message")).resolves.toMatchObject([{ entityKey: entity.entityKey, payload: { text: "legacy row" } }]);
    const migrated = new DatabaseSync(path, { readOnly: true });
    expect((migrated.prepare("PRAGMA table_info(entities)").all() as Array<{ name: string }>).map((column) => column.name)).toEqual(expect.arrayContaining(["entity_type", "account_space_hash", "event_at", "subject_hash", "fingerprint_hash", "company_hash"]));
    expect(migrated.prepare("SELECT typeof(key_hash) AS type FROM entities").get()).toMatchObject({ type: "blob" });
    migrated.close();
  });

  it("creates its directory before the first durable subject binding", async () => {
    const nested = join(directory, "fresh", "candidate-crm");
    const store = storeAt(nested);

    await store.bindHhSubject("hh-1", `hh_subject_v2_${"a".repeat(64)}`);

    await expect(access(join(nested, "candidate-crm.v2.sqlite3"))).resolves.toBeUndefined();
  });

  it("coalesces and caches decrypted state while keeping returned entities isolated", async () => {
    const writer = storeAt();
    await writer.upsertEntities([{
      entityKey: "hh-1:message:chat-1:message-1",
      entityType: "message",
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:00:00.000Z",
      payload: { chatId: "chat-1", messageId: "message-1", actorKind: "recruiter", createdAt: "2026-07-13T11:00:00.000Z", text: "original" },
    }]);
    const store = storeAt();
    storage.decryptStringAsync.mockClear();

    const reads = await Promise.all(Array.from({ length: 8 }, () => store.readEntities("message")));
    (reads[0]![0]!.payload as { text: string }).text = "mutated outside";

    expect(storage.decryptStringAsync).toHaveBeenCalledTimes(1);
    expect((await store.readEntities("message"))[0]?.payload.text).toBe("original");
    expect(storage.decryptStringAsync).toHaveBeenCalledTimes(1);
  });

  it("reads an indexed subset without touching an unrelated damaged payload", async () => {
    const store = storeAt();
    const observedAt = "2026-07-13T12:00:00.000Z";
    await store.upsertEntities([
      { entityKey: "hh-1:message:chat-1:message-1", entityType: "message", accountSpaceId: "hh-1", observedAt, payload: { chatId: "chat-1", messageId: "message-1", text: "keep readable" } },
      { entityKey: "hh-1:employer_detail:9", entityType: "employer_detail", accountSpaceId: "hh-1", observedAt, payload: { employerId: "9", name: "Unrelated" } },
    ]);
    store.close();
    const database = new DatabaseSync(join(directory, "candidate-crm.v2.sqlite3"));
    database.prepare("UPDATE entities SET payload=? WHERE entity_type='employer_detail'").run(Buffer.from("damaged"));
    database.close();

    await expect(storeAt().readEntities("message")).resolves.toMatchObject([{ payload: { text: "keep readable" } }]);
    await expect(storeAt().readEntities("employer_detail")).rejects.toThrow("candidate_crm_store_unreadable");
  });

  it("exports bounded pages from one stable WAL snapshot while normal writes continue", async () => {
    const store = storeAt();
    const observedAt = "2026-07-13T12:00:00.000Z";
    await store.upsertEntities(Array.from({ length: 5 }, (_, index) => ({
      entityKey: `hh-1:message:chat-1:${index}`,
      entityType: "message" as const,
      accountSpaceId: "hh-1",
      observedAt,
      payload: { chatId: "chat-1", messageId: String(index), createdAt: observedAt, text: `message-${index}` },
    })));

    const exportPages = store.exportEntityPages(2);
    const first = await exportPages.next();
    await store.upsertEntities([{
      entityKey: "hh-1:message:chat-1:late",
      entityType: "message",
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:01:00.000Z",
      payload: { chatId: "chat-1", messageId: "late", createdAt: "2026-07-13T12:01:00.000Z", text: "not in the open export" },
    }]);
    const exported = [...(first.value ?? [])];
    for await (const page of exportPages) {
      expect(page.length).toBeLessThanOrEqual(2);
      exported.push(...page);
    }

    expect(exported.map((entity) => entity.entityKey).sort()).toEqual(Array.from({ length: 5 }, (_, index) => `hh-1:message:chat-1:${index}`));
    expect(await store.readEntities("message")).toHaveLength(6);
  });

  it("loads prior vacancy work by candidate ids and similarity fingerprints", async () => {
    const store = storeAt();
    const observedAt = "2026-07-13T12:00:00.000Z";
    const hhSubjectKey = `hh_subject_v2_${"b".repeat(64)}`;
    const evaluation = (vacancyId: string, vacancyFingerprint: string) => ({
      entityKey: `hh-1:vacancy_evaluation:${hhSubjectKey}:${vacancyId}`,
      entityType: "vacancy_evaluation" as const,
      accountSpaceId: "hh-1",
      observedAt,
      payload: { vacancyId, vacancyFingerprint, hhSubjectKey, recordedAt: observedAt },
    });
    await store.upsertEntities([
      evaluation("100", "hh_role_v1:one"),
      evaluation("200", "hh_role_v1:matching-other-id"),
      evaluation("300", "hh_role_v1:unrelated"),
    ]);

    const matching = await store.readVacancyEvaluationsForCandidates(
      "hh-1",
      hhSubjectKey,
      ["100"],
      ["hh_role_v1:matching-other-id"],
    );

    expect(matching.map((entity) => entity.payload.vacancyId).sort()).toEqual(["100", "200"]);
    store.close();
    const database = new DatabaseSync(join(directory, "candidate-crm.v2.sqlite3"), { readOnly: true });
    expect(database.prepare("PRAGMA index_list(entities)").all().map((row) => String(row.name))).toContain("entities_fingerprint_idx");
    const fingerprintPlan = database.prepare(`EXPLAIN QUERY PLAN SELECT * FROM entities WHERE entity_type='vacancy_evaluation'
      AND account_space_hash=? AND subject_hash=? AND fingerprint_hash IN (?)`).all(Buffer.alloc(32), Buffer.alloc(32), Buffer.alloc(32))
      .map((row) => String(row.detail)).join("\n");
    database.close();
    expect(fingerprintPlan).toContain("entities_fingerprint_idx");
    expect(fingerprintPlan).not.toContain("SCAN entities");
  });

  it("projects exact evaluation totals without decrypting history outside the visible window", async () => {
    const store = storeAt();
    const hhSubjectKey = `hh_subject_v2_${"c".repeat(64)}`;
    await store.upsertEntities(Array.from({ length: 300 }, (_, index) => ({
      entityKey: `hh-1:vacancy_evaluation:${hhSubjectKey}:${index}`,
      entityType: "vacancy_evaluation" as const,
      accountSpaceId: "hh-1",
      observedAt: new Date(Date.UTC(2026, 6, 1, 0, 0, 0, index)).toISOString(),
      payload: {
        vacancyId: String(index),
        hhSubjectKey,
        recordedAt: new Date(Date.UTC(2026, 6, 1, 0, 0, 0, index)).toISOString(),
        vacancySnapshot: { vacancyId: String(index), title: `Role ${index}`, company: "Acme", employerId: "9" },
      },
    })));
    store.close();
    const database = new DatabaseSync(join(directory, "candidate-crm.v2.sqlite3"));
    database.prepare("UPDATE entities SET payload=? WHERE entity_type='vacancy_evaluation' AND event_at=(SELECT MIN(event_at) FROM entities WHERE entity_type='vacancy_evaluation')")
      .run(Buffer.from("damaged-old-row"));
    database.close();

    const snapshot = await storeAt().readSnapshot("2026-07-02T00:00:00.000Z", new Set(["hh-1"]));

    expect(snapshot.totals.evaluatedVacancies).toBe(300);
    expect(snapshot.vacancyEvaluations).toHaveLength(250);
    expect(snapshot.companies).toMatchObject([{ employerId: "9", evaluatedVacancyCount: 300 }]);
  });

  it("keeps company evaluation rollups exact when newest rows share a timestamp", async () => {
    const store = storeAt();
    const observedAt = "2026-07-13T12:00:00.000Z";
    await store.upsertEntities([
      { entityKey: "hh-1:vacancy_evaluation:1", entityType: "vacancy_evaluation", accountSpaceId: "hh-1", observedAt, payload: { vacancyId: "1", recordedAt: observedAt, vacancySnapshot: { employerId: "9", company: "Acme" } } },
      { entityKey: "hh-1:vacancy_evaluation:2", entityType: "vacancy_evaluation", accountSpaceId: "hh-1", observedAt, payload: { vacancyId: "2", recordedAt: observedAt, vacancySnapshot: { employerId: "9", company: "Acme" } } },
      { entityKey: "hh-1:vacancy_evaluation:3", entityType: "vacancy_evaluation", accountSpaceId: "hh-1", observedAt, payload: { vacancyId: "3", recordedAt: observedAt, vacancySnapshot: { employerId: "10", company: "Other" } } },
    ]);

    const snapshot = await store.readSnapshot("2026-07-13T13:00:00.000Z", new Set(["hh-1"]));

    expect(snapshot.totals.evaluatedVacancies).toBe(3);
    expect(snapshot.companies.map((company) => [company.employerId, company.evaluatedVacancyCount]).sort()).toEqual([["10", 1], ["9", 2]]);
  });

  it("pages evaluation companies by a stable group cursor without splitting company counts", async () => {
    const store = storeAt();
    const observedAt = "2026-07-13T12:00:00.000Z";
    await store.upsertEntities(Array.from({ length: 14 }, (_, index) => ({
      entityKey: `hh-1:vacancy_evaluation:${index}`,
      entityType: "vacancy_evaluation" as const,
      accountSpaceId: "hh-1",
      observedAt,
      payload: { vacancyId: String(index), recordedAt: observedAt, vacancySnapshot: { employerId: String(index % 7), company: `Company ${index % 7}` } },
    })));

    const companies = [];
    let after;
    do {
      const page = await store.readVacancyEvaluationCompanyPage({ after, limit: 3 }, new Set(["hh-1"]));
      expect(page.total).toBe(7);
      companies.push(...page.companies);
      after = page.nextCursor ?? undefined;
    } while (after);

    expect(companies).toHaveLength(7);
    expect(new Set(companies.map((company) => company.sample.payload.vacancySnapshot && (company.sample.payload.vacancySnapshot as { employerId: string }).employerId)).size).toBe(7);
    expect(companies.every((company) => company.count === 2)).toBe(true);
  });

  it("keeps the initial snapshot bounded while reporting the exact company total", async () => {
    const store = storeAt();
    const observedAt = "2026-07-13T12:00:00.000Z";
    await store.upsertEntities(Array.from({ length: 300 }, (_, index) => ({
      entityKey: `hh-1:vacancy_evaluation:${index}`,
      entityType: "vacancy_evaluation" as const,
      accountSpaceId: "hh-1",
      observedAt,
      payload: { vacancyId: String(index), recordedAt: observedAt, vacancySnapshot: { employerId: String(index), company: `Company ${index}` } },
    })));

    const snapshot = await store.readSnapshot("2026-07-13T12:05:00.000Z", new Set(["hh-1"]));

    expect(snapshot.companies).toHaveLength(250);
    expect(snapshot.companyEvaluationTotal).toBe(300);
    expect(snapshot.totals.companies).toBe(300);
    expect(snapshot.companyEvaluationNextCursor).not.toBeNull();
  });

  it("updates company rollups atomically when an evaluation changes company", async () => {
    const store = storeAt();
    await store.upsertEntities([
      { entityKey: "hh-1:vacancy_evaluation:1", entityType: "vacancy_evaluation", accountSpaceId: "hh-1", observedAt: "2026-07-13T12:00:00.000Z", payload: { vacancyId: "1", recordedAt: "2026-07-13T12:00:00.000Z", vacancySnapshot: { employerId: "9", company: "Acme" } } },
      { entityKey: "hh-1:vacancy_evaluation:2", entityType: "vacancy_evaluation", accountSpaceId: "hh-1", observedAt: "2026-07-13T12:01:00.000Z", payload: { vacancyId: "2", recordedAt: "2026-07-13T12:01:00.000Z", vacancySnapshot: { employerId: "9", company: "Acme" } } },
    ]);
    await store.upsertEntities([{
      entityKey: "hh-1:vacancy_evaluation:2",
      entityType: "vacancy_evaluation",
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:02:00.000Z",
      payload: { vacancyId: "2", recordedAt: "2026-07-13T12:02:00.000Z", vacancySnapshot: { employerId: "10", company: "Other" } },
    }]);

    const page = await store.readVacancyEvaluationCompanyPage({ limit: 10 }, new Set(["hh-1"]));
    const byEmployer = new Map(page.companies.map((company) => [String((company.sample.payload.vacancySnapshot as { employerId: string }).employerId), company]));

    expect(page.total).toBe(2);
    expect(byEmployer.get("9")).toMatchObject({ count: 1, sample: { entityKey: "hh-1:vacancy_evaluation:1" } });
    expect(byEmployer.get("10")).toMatchObject({ count: 1, sample: { entityKey: "hh-1:vacancy_evaluation:2" } });
  });

  it("drops a company rollup when its only evaluation moves away", async () => {
    const store = storeAt();
    await store.upsertEntities([
      { entityKey: "hh-1:vacancy_evaluation:1", entityType: "vacancy_evaluation", accountSpaceId: "hh-1", observedAt: "2026-07-13T12:00:00.000Z", payload: { vacancyId: "1", recordedAt: "2026-07-13T12:00:00.000Z", vacancySnapshot: { employerId: "9", company: "Acme" } } },
    ]);

    // Счётчик компании защищён CHECK(evaluation_count>0): последнюю оценку нельзя
    // вычесть в ноль, иначе стартовый разбор данных падает целиком.
    await store.upsertEntities([{
      entityKey: "hh-1:vacancy_evaluation:1",
      entityType: "vacancy_evaluation",
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:02:00.000Z",
      payload: { vacancyId: "1", recordedAt: "2026-07-13T12:02:00.000Z", vacancySnapshot: { employerId: "10", company: "Other" } },
    }]);

    const page = await store.readVacancyEvaluationCompanyPage({ limit: 10 }, new Set(["hh-1"]));

    expect(page.total).toBe(1);
    expect(page.companies).toMatchObject([{ count: 1, sample: { entityKey: "hh-1:vacancy_evaluation:1" } }]);
    expect(String((page.companies[0].sample.payload.vacancySnapshot as { employerId: string }).employerId)).toBe("10");
  });

  it("decrypts company profiles only for companies referenced by the snapshot", async () => {
    const store = storeAt();
    const observedAt = "2026-07-13T12:00:00.000Z";
    await store.upsertEntities([
      {
        entityKey: "hh-1:negotiation:topic-1",
        entityType: "negotiation",
        accountSpaceId: "hh-1",
        observedAt,
        payload: { negotiationTopicId: "topic-1", vacancyId: "1", employerId: "9", providerState: "VIEWED", activityAt: observedAt },
      },
      {
        entityKey: "hh-1:employer_detail:9",
        entityType: "employer_detail",
        accountSpaceId: "hh-1",
        observedAt,
        payload: { employerId: "9", name: "Relevant company" },
      },
      {
        entityKey: "hh-1:employer_detail:10",
        entityType: "employer_detail",
        accountSpaceId: "hh-1",
        observedAt: "2026-07-13T12:00:01.000Z",
        payload: { employerId: "10", name: "Unrelated company" },
      },
    ]);
    store.close();
    const database = new DatabaseSync(join(directory, "candidate-crm.v2.sqlite3"));
    database.prepare("UPDATE entities SET payload=? WHERE entity_type='employer_detail' AND observed_at=?")
      .run(Buffer.from("damaged-unrelated-profile"), Date.parse("2026-07-13T12:00:01.000Z"));
    database.close();

    const snapshot = await storeAt().readSnapshot("2026-07-13T12:05:00.000Z", new Set(["hh-1"]));

    expect(snapshot.companies).toMatchObject([{ employerId: "9", employerName: "Relevant company" }]);
  });

  it("bounds company research evidence with indexed company and chat lookups", async () => {
    const store = storeAt();
    const observedAt = "2026-07-01T00:00:00.000Z";
    await store.upsertEntities([
      ...Array.from({ length: 105 }, (_, index) => ({
        entityKey: `hh-1:vacancy_evaluation:company-9:${index}`,
        entityType: "vacancy_evaluation" as const,
        accountSpaceId: "hh-1",
        observedAt: new Date(Date.parse(observedAt) + index).toISOString(),
        payload: { vacancyId: String(index), recordedAt: new Date(Date.parse(observedAt) + index).toISOString(), vacancySnapshot: { employerId: "9", company: "Acme" } },
      })),
      ...Array.from({ length: 105 }, (_, index) => ({
        entityKey: `hh-1:message:chat-9:${index}`,
        entityType: "message" as const,
        accountSpaceId: "hh-1",
        observedAt: new Date(Date.parse(observedAt) + index).toISOString(),
        payload: { chatId: "chat-9", messageId: String(index), createdAt: new Date(Date.parse(observedAt) + index).toISOString(), text: `Message ${index}` },
      })),
      { entityKey: "hh-1:company_intelligence:9", entityType: "company_intelligence" as const, accountSpaceId: "hh-1", observedAt, payload: { employerId: "9", currentVacancies: [] } },
    ]);

    const entities = await store.readCompanyResearchEntities("hh-1", "9", ["chat-9"]);

    expect(entities.filter((entity) => entity.entityType === "vacancy_evaluation")).toHaveLength(100);
    expect(entities.filter((entity) => entity.entityType === "message")).toHaveLength(100);
    expect(entities.filter((entity) => entity.entityType === "company_intelligence")).toHaveLength(1);
  });

  it("builds AI context from one indexed chat without reading unrelated history", async () => {
    const store = storeAt();
    const observedAt = "2026-07-01T00:00:00.000Z";
    await store.upsertEntities([
      { entityKey: "hh-1:profile:me", entityType: "profile", accountSpaceId: "hh-1", observedAt, payload: { name: "Иван" } },
      { entityKey: "global:candidate_memory:salary", entityType: "candidate_memory", accountSpaceId: "global", observedAt, payload: { answer: "200000" } },
      { entityKey: "hh-1:conversation:chat-1", entityType: "conversation", accountSpaceId: "hh-1", observedAt, payload: { chatId: "chat-1", vacancyId: "v-1" } },
      { entityKey: "hh-1:negotiation:n-1", entityType: "negotiation", accountSpaceId: "hh-1", observedAt, payload: { chatId: "chat-1", vacancyId: "v-1", employerId: "e-1" } },
      { entityKey: "hh-1:vacancy_detail:v-1", entityType: "vacancy_detail", accountSpaceId: "hh-1", observedAt, payload: { vacancyId: "v-1", employerId: "e-1", descriptionText: "Relevant vacancy" } },
      { entityKey: "hh-1:vacancy_evaluation:v-1", entityType: "vacancy_evaluation", accountSpaceId: "hh-1", observedAt, payload: { vacancyId: "v-1", recordedAt: observedAt, vacancySnapshot: { employerId: "e-1" } } },
      { entityKey: "hh-1:employer_detail:e-1", entityType: "employer_detail", accountSpaceId: "hh-1", observedAt, payload: { employerId: "e-1", name: "Relevant company" } },
      ...Array.from({ length: 65 }, (_, index) => ({
        entityKey: `hh-1:message:chat-1:m-${index + 1}`,
        entityType: "message" as const,
        accountSpaceId: "hh-1",
        observedAt: new Date(Date.parse(observedAt) + index * 1_000).toISOString(),
        payload: { chatId: "chat-1", messageId: `m-${index + 1}`, createdAt: new Date(Date.parse(observedAt) + index * 1_000).toISOString(), text: `Relevant ${index + 1}` },
      })),
      { entityKey: "hh-1:message:chat-2:damaged", entityType: "message", accountSpaceId: "hh-1", observedAt, payload: { chatId: "chat-2", messageId: "damaged", createdAt: observedAt, text: "Must not be read" } },
    ]);
    store.close();
    const database = new DatabaseSync(join(directory, "candidate-crm.v2.sqlite3"));
    database.prepare("UPDATE entities SET payload=? WHERE entity_type='message' AND chat_hash<>(SELECT chat_hash FROM entities WHERE entity_type='conversation' AND payload IS NOT NULL LIMIT 1)")
      .run(Buffer.from("damaged-unrelated-row"));
    database.close();

    const contextEntities = await storeAt().readAiContextEntities("hh-1", "chat-1", ["hh-1:message:chat-1:m-1"]);

    expect(contextEntities.filter((entity) => entity.entityType === "message")).toHaveLength(61);
    expect(contextEntities.map((entity) => entity.entityKey)).toEqual(expect.arrayContaining([
      "hh-1:message:chat-1:m-1",
      "hh-1:message:chat-1:m-65",
      "hh-1:vacancy_detail:v-1",
      "hh-1:vacancy_evaluation:v-1",
      "hh-1:employer_detail:e-1",
      "global:candidate_memory:salary",
    ]));
    expect(contextEntities.some((entity) => entity.entityKey.includes("chat-2"))).toBe(false);

    const workset = await storeAt().readConversationWorkset("hh-1", "chat-1");
    expect(workset.filter((entity) => entity.entityType === "message")).toHaveLength(65);
    expect(workset.map((entity) => entity.entityKey)).toEqual(expect.arrayContaining([
      "hh-1:conversation:chat-1",
      "hh-1:negotiation:n-1",
    ]));
    expect(workset.some((entity) => entity.entityKey.includes("chat-2"))).toBe(false);
  });

  it("rejects full entity-table scans in latency-sensitive query plans", async () => {
    const store = storeAt();
    await store.upsertEntities([{
      entityKey: "hh-1:message:chat-1:m-1",
      entityType: "message",
      accountSpaceId: "hh-1",
      observedAt: "2026-07-01T00:00:00.000Z",
      payload: { chatId: "chat-1", messageId: "m-1", createdAt: "2026-07-01T00:00:00.000Z" },
    }]);
    store.close();
    const database = new DatabaseSync(join(directory, "candidate-crm.v2.sqlite3"), { readOnly: true });
    const hash = Buffer.alloc(32);
    const plans = [
      database.prepare(`EXPLAIN QUERY PLAN SELECT * FROM entities WHERE account_space_hash=? AND chat_hash=?
        AND entity_type IN ('conversation','message','chat_reply') ORDER BY event_at,key_hash`).all(hash, hash),
      database.prepare(`EXPLAIN QUERY PLAN SELECT * FROM entities WHERE entity_type=? AND account_space_hash IN (?,?)
        AND event_at>=? AND event_at<? ORDER BY event_at,key_hash LIMIT ?`).all("resume_view", hash, hash, 0, Date.now(), 500),
      database.prepare(`EXPLAIN QUERY PLAN SELECT * FROM entities WHERE entity_type=? AND account_space_hash=?
        AND (event_at<? OR (event_at=? AND key_hash<?)) ORDER BY event_at DESC,key_hash DESC LIMIT ?`).all("vacancy_evaluation", hash, Date.now(), Date.now(), hash, 251),
      database.prepare(`EXPLAIN QUERY PLAN SELECT * FROM entities WHERE entity_type='vacancy_evaluation'
        AND account_space_hash=? AND company_hash=? ORDER BY event_at DESC,key_hash DESC LIMIT 100`).all(hash, hash),
      database.prepare(`EXPLAIN QUERY PLAN SELECT * FROM entities WHERE entity_type='vacancy_evaluation'
        AND account_space_hash=? AND subject_hash=? AND fingerprint_hash IN (?)`).all(hash, hash, hash),
      database.prepare(`EXPLAIN QUERY PLAN SELECT * FROM entities WHERE entity_type IN ('employer_detail','company_intelligence')
        AND account_space_hash=? AND employer_hash IN (?)`).all(hash, hash),
      database.prepare(`EXPLAIN QUERY PLAN SELECT entity.* FROM evaluation_company_rollup AS rollup
        INDEXED BY evaluation_company_rollup_recent_idx JOIN entities AS entity ON entity.key_hash=rollup.sample_key_hash
        WHERE rollup.account_space_hash=? ORDER BY rollup.last_event_at DESC,rollup.account_space_hash DESC,rollup.company_hash DESC LIMIT ?`).all(hash, 251),
      database.prepare("EXPLAIN QUERY PLAN SELECT * FROM entities WHERE key_hash IN (?)").all(hash),
    ].map((rows) => rows.map((row) => String(row.detail)).join("\n"));
    database.close();

    expect(plans.every((plan) => !/(?:^|\n)SCAN entities(?:\s|$)/u.test(plan))).toBe(true);
    expect(plans[2]).not.toContain("USE TEMP B-TREE");
    expect(plans.join("\n")).toContain("entities_chat_event_idx");
    expect(plans.join("\n")).toContain("entities_type_space_event_idx");
    expect(plans.join("\n")).toContain("entities_evaluation_company_idx");
    expect(plans.join("\n")).toContain("entities_fingerprint_idx");
    expect(plans.join("\n")).toContain("entities_company_profile_idx");
    expect(plans.join("\n")).toContain("evaluation_company_rollup_recent_idx");
  });

  it("pages long timelines by indexed timestamp without gaps or offset scans", async () => {
    const store = storeAt();
    await store.upsertEntities(Array.from({ length: 7 }, (_, index) => ({
      entityKey: `hh-1:resume_view:${index}`,
      entityType: "resume_view" as const,
      accountSpaceId: "hh-1",
      observedAt: new Date(Date.UTC(2026, 6, 13, 12, index)).toISOString(),
      payload: { date: new Date(Date.UTC(2026, 6, 13, 12, index)).toISOString(), resumeHash: "resume-a", view: { employerId: String(index), count: 1 } },
    })));

    const first = await store.readTimelinePage({ entityType: "resume_view", accountSpaceIds: new Set(["hh-1"]), limit: 3 });
    const second = await store.readTimelinePage({ entityType: "resume_view", accountSpaceIds: new Set(["hh-1"]), limit: 3, after: first.nextCursor ?? undefined });
    const third = await store.readTimelinePage({ entityType: "resume_view", accountSpaceIds: new Set(["hh-1"]), limit: 3, after: second.nextCursor ?? undefined });

    expect([...first.entities, ...second.entities, ...third.entities].map((entity) => entity.entityKey)).toEqual(Array.from({ length: 7 }, (_, index) => `hh-1:resume_view:${index}`));
    expect(first.nextCursor).not.toBeNull();
    expect(second.nextCursor).not.toBeNull();
    expect(third.nextCursor).toBeNull();
  });

  it("pages vacancy history newest-first without gaps or offset scans", async () => {
    const store = storeAt();
    await store.upsertEntities(Array.from({ length: 7 }, (_, index) => ({
      entityKey: `hh-1:vacancy_evaluation:${index}`,
      entityType: "vacancy_evaluation" as const,
      accountSpaceId: "hh-1",
      observedAt: new Date(Date.UTC(2026, 6, 13, 12, index)).toISOString(),
      payload: {
        vacancyId: String(index),
        recordedAt: new Date(Date.UTC(2026, 6, 13, 12, index)).toISOString(),
        vacancySnapshot: { vacancyId: String(index), title: `Role ${index}` },
      },
    })));

    const first = await store.readTimelinePage({ entityType: "vacancy_evaluation", accountSpaceIds: new Set(["hh-1"]), direction: "desc", limit: 3 });
    const second = await store.readTimelinePage({ entityType: "vacancy_evaluation", accountSpaceIds: new Set(["hh-1"]), direction: "desc", limit: 3, after: first.nextCursor ?? undefined });
    const third = await store.readTimelinePage({ entityType: "vacancy_evaluation", accountSpaceIds: new Set(["hh-1"]), direction: "desc", limit: 3, after: second.nextCursor ?? undefined });

    expect([...first.entities, ...second.entities, ...third.entities].map((entity) => entity.entityKey)).toEqual(Array.from({ length: 7 }, (_, index) => `hh-1:vacancy_evaluation:${6 - index}`));
    expect(first.nextCursor).not.toBeNull();
    expect(second.nextCursor).not.toBeNull();
    expect(third.nextCursor).toBeNull();
  });

  it("merges multiple account timelines without sorting their full histories", async () => {
    const store = storeAt();
    await store.upsertEntities(Array.from({ length: 6 }, (_, index) => ({
      entityKey: `hh-${index % 2 + 1}:vacancy_evaluation:${index}`,
      entityType: "vacancy_evaluation" as const,
      accountSpaceId: `hh-${index % 2 + 1}`,
      observedAt: new Date(Date.UTC(2026, 6, 13, 12, index)).toISOString(),
      payload: { vacancyId: String(index), recordedAt: new Date(Date.UTC(2026, 6, 13, 12, index)).toISOString() },
    })));
    const scope = new Set(["hh-1", "hh-2"]);

    const first = await store.readTimelinePage({ entityType: "vacancy_evaluation", accountSpaceIds: scope, direction: "desc", limit: 2 });
    const second = await store.readTimelinePage({ entityType: "vacancy_evaluation", accountSpaceIds: scope, direction: "desc", limit: 2, after: first.nextCursor ?? undefined });
    const third = await store.readTimelinePage({ entityType: "vacancy_evaluation", accountSpaceIds: scope, direction: "desc", limit: 2, after: second.nextCursor ?? undefined });

    expect([...first.entities, ...second.entities, ...third.entities].map((entity) => entity.payload.vacancyId)).toEqual(["5", "4", "3", "2", "1", "0"]);
    expect(third.nextCursor).toBeNull();
  });

  it("compresses large entity JSON before authenticated encryption", async () => {
    const store = storeAt();
    const descriptionText = "Повторяемое описание вакансии. ".repeat(10_000);
    await store.upsertEntities([{
      entityKey: "hh-1:vacancy_evaluation:large",
      entityType: "vacancy_evaluation",
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:00:00.000Z",
      payload: { vacancyId: "large", recordedAt: "2026-07-13T12:00:00.000Z", vacancySnapshot: { vacancyId: "large", descriptionText } },
    }]);
    store.close();

    const database = new DatabaseSync(join(directory, "candidate-crm.v2.sqlite3"), { readOnly: true });
    const row = database.prepare("SELECT payload FROM entities").get() as { payload: Uint8Array };
    const indexes = database.prepare("PRAGMA index_list(entities)").all() as Array<{ name: string }>;
    const tableSql = String(database.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='entities'").get()?.sql);
    database.close();

    expect(Buffer.from(row.payload)[0]).toBe(2);
    expect(row.payload.byteLength).toBeLessThan(Buffer.byteLength(descriptionText, "utf8") / 10);
    expect(indexes.map((index) => index.name)).toContain("entities_type_space_event_idx");
    expect(tableSql).not.toContain("WITHOUT ROWID");
  });

  it("encrypts PII and keeps only the bounded latest entity state", async () => {
    const store = storeAt();
    const entity = {
      entityKey: "hh-1:message:chat-1:message-1",
      entityType: "message" as const,
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:00:00.000Z",
      payload: { text: "секретная переписка", actorKind: "recruiter", createdAt: "2026-07-13T11:00:00.000Z" },
    };

    await store.writeProgress({ event: "candidate_crm_collection_progress", runId: "run-1", startedAt: entity.observedAt, updatedAt: entity.observedAt, lookbackDays: 14, collectionKind: "full", accountIndex: 1, accountCount: 1, stage: "chat_history", completedUnits: 1, totalUnits: 2, observedEntities: 1, errorCount: 0 });
    expect(JSON.parse(await readFile(join(directory, "current-run.v1.json"), "utf8"))).toMatchObject({ stage: "chat_history", completedUnits: 1, totalUnits: 2 });
    expect(await store.readProgress()).toMatchObject({ stage: "chat_history", completedUnits: 1, totalUnits: 2 });

    const first = await store.commitRun([entity], summary("run-1", "2026-07-13T12:00:01.000Z"));
    const second = await store.commitRun([entity], summary("run-2", "2026-07-13T12:00:02.000Z"));

    expect(first.changedEntities).toBe(1);
    expect(second.changedEntities).toBe(0);
    expect(await store.readEntities("message")).toMatchObject([{ entityKey: entity.entityKey, payload: entity.payload }]);
    expect((await readFile(join(directory, "candidate-crm.v2.sqlite3"))).toString("utf8")).not.toContain("секретная переписка");
    await expect(access(join(directory, "observations.v1.ndjson.enc"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(access(join(directory, "runs.v1.ndjson"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(access(join(directory, "current-run.v1.json"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("changes only the encrypted row for the entity being updated", async () => {
    const store = storeAt();
    const at = "2026-07-13T12:00:00.000Z";
    await store.upsertEntities(Array.from({ length: 100 }, (_, index) => ({
      entityKey: `hh-1:message:chat-1:${index}`,
      entityType: "message" as const,
      accountSpaceId: "hh-1",
      observedAt: at,
      payload: { chatId: "chat-1", messageId: String(index), text: `message-${index}` },
    })));
    store.close();
    const before = encryptedEntityRows(join(directory, "candidate-crm.v2.sqlite3"));

    const reopened = storeAt();
    await reopened.upsertEntities([{
      entityKey: "hh-1:message:chat-1:42",
      entityType: "message",
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:01:00.000Z",
      payload: { chatId: "chat-1", messageId: "42", text: "updated-message" },
    }]);
    reopened.close();
    const after = encryptedEntityRows(join(directory, "candidate-crm.v2.sqlite3"));

    expect(after.size).toBe(100);
    expect([...before].filter(([key, payload]) => after.get(key) !== payload)).toHaveLength(1);
  });

  it("keeps lifetime message and resume-view evidence outside the active rolling window", async () => {
    const store = storeAt();
    await store.commitRun([
      {
        entityKey: "hh-1:resume_view:old",
        entityType: "resume_view",
        accountSpaceId: "hh-1",
        observedAt: "2026-06-01T12:00:00.000Z",
        payload: { date: null, dateLabel: "unknown" },
      },
      {
        entityKey: "hh-1:message:chat-1:old",
        entityType: "message",
        accountSpaceId: "hh-1",
        observedAt: "2026-06-01T12:00:00.000Z",
        payload: { createdAt: "2026-06-01T11:00:00.000Z" },
      },
    ], { ...summary("partial", "2026-06-01T12:00:01.000Z"), status: "partial" });

    await store.commitRun([{
      entityKey: "hh-1:message:chat-1:current",
      entityType: "message",
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:00:00.000Z",
      payload: { createdAt: "2026-07-13T11:00:00.000Z" },
    }], summary("complete", "2026-07-13T12:00:02.000Z"));

    expect(await store.readEntities("resume_view")).toHaveLength(1);
    expect(await store.readEntities("message")).toHaveLength(2);
  });

  it("removes stale canonical resume views only after a complete lifetime snapshot", async () => {
    const store = storeAt();
    const view = (key: string, employerId: string, count: number) => ({
      entityKey: `hh-1:resume_view:${key}`,
      entityType: "resume_view" as const,
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:00:00.000Z",
      payload: {
        resumeHash: "resume-a",
        date: "2026-07-13",
        precision: "grouped",
        view: { employerId, employerName: employerId, count, time: null },
      },
    });
    await store.commitRun([
      view("stale", "98", 4),
      view("current", "99", 1),
    ], summary("initial-history", "2026-07-13T12:00:01.000Z"));

    await store.commitRun([
      view("current", "99", 1),
      {
        entityKey: "hh-1:resume_metric_snapshot:resume-a:resume_history_snapshot",
        entityType: "resume_metric_snapshot",
        accountSpaceId: "hh-1",
        observedAt: "2026-07-13T13:00:00.000Z",
        payload: {
          resumeHash: "resume-a",
          capturedAt: "2026-07-13T13:00:00.000Z",
          historySnapshotComplete: true,
          historyTotalViews: 1,
          historyObservedViews: 1,
          sourceSurface: "resume_history",
          sourceCompleteness: "complete",
        },
      },
    ], summary("authoritative-history", "2026-07-13T13:00:01.000Z"));

    expect((await store.readEntities("resume_view")).map((entity) => entity.entityKey)).toEqual(["hh-1:resume_view:current"]);
  });

  it("retains only two years of daily resume metric history", async () => {
    const store = storeAt();
    await store.upsertEntities([
      {
        entityKey: "hh-1:resume_metric_snapshot:old",
        entityType: "resume_metric_snapshot",
        accountSpaceId: "hh-1",
        observedAt: "2023-01-01T00:00:00.000Z",
        payload: { resumeHash: "resume-a", capturedAt: "2023-01-01T00:00:00.000Z", metric: { metricWindow: "all_time", views: 1 } },
      },
      {
        entityKey: "hh-1:resume_metric_snapshot:recent",
        entityType: "resume_metric_snapshot",
        accountSpaceId: "hh-1",
        observedAt: "2026-01-01T00:00:00.000Z",
        payload: { resumeHash: "resume-a", capturedAt: "2026-01-01T00:00:00.000Z", metric: { metricWindow: "all_time", views: 2 } },
      },
    ]);

    await store.commitRun([{
      entityKey: "hh-1:profile:current",
      entityType: "profile",
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:00:00.000Z",
      payload: { name: "Кандидат" },
    }], summary("metric-retention", "2026-07-13T12:00:00.000Z"));

    expect(await store.readEntities("resume_metric_snapshot")).toMatchObject([{ entityKey: "hh-1:resume_metric_snapshot:recent" }]);
  });

  it("replaces an old topic-keyed negotiation alias with the canonical vacancy-keyed row", async () => {
    const store = storeAt();
    await store.upsertEntities([{
      entityKey: "hh-1:negotiation:topic-77",
      entityType: "negotiation",
      accountSpaceId: "hh-1",
      observedAt: "2026-07-12T12:00:00.000Z",
      payload: { negotiationTopicId: "topic-77", vacancyId: "700", providerState: "VIEWED" },
    }]);
    await store.commitRun([{
      entityKey: "hh-1:negotiation:700",
      entityType: "negotiation",
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:00:00.000Z",
      payload: { negotiationTopicId: "topic-77", vacancyId: "700", providerState: "VIEWED" },
    }], summary("canonical-negotiation", "2026-07-13T12:00:00.000Z"));

    expect(await store.readEntities("negotiation")).toMatchObject([{ entityKey: "hh-1:negotiation:700" }]);
  });

  it("keeps an old recruiter commitment and its source message until the candidate resolves it", async () => {
    const store = storeAt();
    const oldAt = "2026-06-20T12:00:00.000Z";
    await store.upsertEntities([
      { entityKey: "hh-1:negotiation:topic-1", entityType: "negotiation", accountSpaceId: "hh-1", observedAt: oldAt, payload: { negotiationTopicId: "topic-1", vacancyId: "1", vacancyTitle: "Роль", employerName: "Компания", chatId: "chat-1", providerState: "VIEWED", activityAt: oldAt } },
      { entityKey: "hh-1:conversation:chat-1", entityType: "conversation", accountSpaceId: "hh-1", observedAt: oldAt, payload: { chatId: "chat-1", negotiationTopicId: "topic-1", vacancyId: "1" } },
      { entityKey: "hh-1:chat_summary:chat-1", entityType: "chat_summary", accountSpaceId: "hh-1", observedAt: oldAt, payload: { chatId: "chat-1", lastMessageAt: oldAt, unreadCount: 0 } },
      { entityKey: "hh-1:message:chat-1:message-1", entityType: "message", accountSpaceId: "hh-1", observedAt: oldAt, payload: { chatId: "chat-1", messageId: "message-1", actorKind: "recruiter", createdAt: oldAt, text: "Пришлите документы", messageType: "SIMPLE" } },
      { entityKey: "hh-1:chat_reply:task-1", entityType: "chat_reply", accountSpaceId: "hh-1", observedAt: oldAt, payload: { taskId: "task-1", chatId: "chat-1", sourceMessageId: "message-1", status: "detected", updatedAt: oldAt, evidenceRefs: ["hh-1:message:chat-1:message-1"] } },
    ]);

    await store.commitRun([{ entityKey: "hh-1:profile:me", entityType: "profile", accountSpaceId: "hh-1", observedAt: "2026-07-13T12:00:00.000Z", payload: { name: "Кандидат" } }], summary("complete-active-commitment", "2026-07-13T12:00:00.000Z"));

    expect(await store.readEntities("message")).toMatchObject([{ entityKey: "hh-1:message:chat-1:message-1" }]);
    expect((await store.readSnapshot("2026-07-13T12:00:00.000Z")).actions).toMatchObject([{ opportunityId: "hh-1:opportunity:vacancy-1", kind: "reply_to_human" }]);
  });

  it("projects the encrypted raw state into a frontend-safe CRM snapshot on demand", async () => {
    const store = storeAt();
    await store.commitRun([{
      entityKey: "hh-1:negotiation:topic-1",
      entityType: "negotiation",
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:00:00.000Z",
      payload: { negotiationTopicId: "topic-1", vacancyId: "1", vacancyTitle: "Роль", employerId: "9", employerName: "Компания", providerState: "VIEWED", activityAt: "2026-07-13T12:00:00.000Z" },
    }], summary("projection", "2026-07-13T12:00:01.000Z"));

    const snapshot = await store.readSnapshot("2026-07-13T12:05:00.000Z");

    expect(snapshot).toMatchObject({ schemaVersion: 1, freshness: "fresh", totals: { opportunities: 1, companies: 1 }, opportunities: [{ hiringStage: "applied", companyInterest: "no_signal" }] });
  });

  it("returns only the selected conversation as a bounded frontend-safe detail", async () => {
    const store = storeAt();
    const observedAt = "2026-07-13T12:00:00.000Z";
    await store.commitRun([
      {
        entityKey: "hh-1:conversation:chat-1",
        entityType: "conversation",
        accountSpaceId: "hh-1",
        observedAt,
        payload: {
          chatId: "chat-1",
          vacancyId: "1",
          negotiationTopicId: "topic-1",
          unreadCount: 1,
          historyComplete: true,
          resourcesTruncated: true,
          resourceSnapshots: [{ kind: "VACANCY", resourceId: "1", attributes: { title: "Роль" }, truncated: true }],
        },
      },
      {
        entityKey: "hh-1:chat_summary:chat-1",
        entityType: "chat_summary",
        accountSpaceId: "hh-1",
        observedAt,
        payload: { chatId: "chat-1", title: "Диалог", subtitle: "Компания", unreadCount: 0, lastMessageAt: observedAt },
      },
      {
        entityKey: "hh-1:message:chat-1:message-1",
        entityType: "message",
        accountSpaceId: "hh-1",
        observedAt,
        payload: {
          chatId: "chat-1",
          messageId: "message-1",
          text: "Здравствуйте",
          actorKind: "recruiter",
          actorName: "Анна",
          createdAt: observedAt,
          messageType: "SIMPLE",
          automationKind: null,
          resourceIds: {},
          structuredResources: [{ kind: "VACANCY", resourceId: "1", attributes: { title: "Роль" }, truncated: true }],
        },
      },
    ], summary("detail", "2026-07-13T12:00:01.000Z"));

    const detail = await store.readConversationDetail("hh-1:conversation:chat-1");

    expect(detail).toMatchObject({
      conversationId: "hh-1:conversation:chat-1",
      title: "Диалог",
      historyComplete: true,
      resourcesTruncated: true,
      state: { unreadCount: 0 },
      resourceSnapshots: [{ kind: "VACANCY", resourceId: "1", truncated: true }],
      messages: [{ actor: "recruiter", actorName: "Анна", text: "Здравствуйте", structuredResources: [{ kind: "VACANCY", resourceId: "1", truncated: true }] }],
    });
    await expect(store.readConversationDetail("hh-1:conversation:missing")).rejects.toThrow("candidate_crm_conversation_not_found");
  });

  it("joins a chat-only conversation to its negotiation in detail and autopilot worksets", async () => {
    const store = storeAt();
    const observedAt = "2026-07-13T12:00:00.000Z";
    await store.commitRun([
      {
        entityKey: "hh-1:negotiation:701",
        entityType: "negotiation",
        accountSpaceId: "hh-1",
        observedAt,
        payload: { negotiationTopicId: "topic-701", vacancyId: "701", chatId: "chat-701", employerName: "Компания", providerState: "VIEWED" },
      },
      {
        entityKey: "hh-1:conversation:chat-701",
        entityType: "conversation",
        accountSpaceId: "hh-1",
        observedAt,
        payload: { chatId: "chat-701", conversationType: "NEGOTIATION" },
      },
      {
        entityKey: "hh-1:chat_summary:chat-701",
        entityType: "chat_summary",
        accountSpaceId: "hh-1",
        observedAt,
        payload: { chatId: "chat-701", unreadCount: 0, activeOnProvider: true },
      },
    ], summary("chat-only-detail", "2026-07-13T12:00:01.000Z"));

    const detail = await store.readConversationDetail("hh-1:conversation:chat-701");
    expect(detail.opportunityId).toBe("hh-1:opportunity:vacancy-701");
    expect((await store.readConversationWorkset("hh-1", "chat-701")).map((entity) => entity.entityType)).toEqual(expect.arrayContaining(["conversation", "negotiation"]));
  });

  it("keeps vacancy evaluations as idempotent long-lived memory outside the rolling window", async () => {
    const store = storeAt();
    const evaluation = {
      entityKey: "hh-1:vacancy_evaluation:100",
      entityType: "vacancy_evaluation" as const,
      accountSpaceId: "hh-1",
      observedAt: "2026-06-01T12:00:00.000Z",
      payload: { sessionId: "session-1", vacancyId: "100", route: "ROUTE_BAD", terminalKind: "route_bad", reasonCode: "route_bad", recordedAt: "2026-06-01T12:00:00.000Z", vacancySnapshot: { vacancyId: "100", title: "Роль", url: "https://hh.ru/vacancy/100" }, evidenceRefs: [] },
    };

    await store.upsertEntities([evaluation, evaluation]);
    await store.commitRun([], summary("later", "2026-07-13T12:00:00.000Z"));

    expect(await store.readEntities("vacancy_evaluation")).toHaveLength(1);
    expect((await store.readSnapshot("2026-07-13T12:00:00.000Z")).vacancyEvaluations).toMatchObject([{ vacancyId: "100", route: "ROUTE_BAD" }]);
  });

  it("does not make HH source data look fresh when only an autopilot task changes", async () => {
    const store = storeAt();
    await store.commitRun([], summary("source", "2026-07-13T10:00:00.000Z"));
    await store.upsertEntities([{
      entityKey: "global:autopilot_settings:current",
      entityType: "autopilot_settings",
      accountSpaceId: "global",
      observedAt: "2026-07-13T12:00:00.000Z",
      payload: { enabled: true, controlEpoch: 1, updatedAt: "2026-07-13T12:00:00.000Z" },
    }]);

    const snapshot = await store.readSnapshot("2026-07-13T12:00:00.000Z");

    expect(snapshot.sourceUpdatedAt).toBe("2026-07-13T10:00:00.000Z");
    expect(snapshot.freshness).toBe("stale");
  });

  it("persists the latest bounded per-surface collection outcomes across restart", async () => {
    const first = storeAt();
    await first.commitRun([], {
      ...summary("surface-outcomes", "2026-07-13T12:00:05.000Z"),
      observedEntities: 0,
      sourceOutcomes: [{
        accountSpaceId: "hh-1",
        surface: "negotiations",
        status: "empty_confirmed",
        failureKind: null,
        attemptedAt: "2026-07-13T12:00:00.000Z",
        observedAt: "2026-07-13T12:00:04.000Z",
        attempts: 8,
        observedRows: 0,
        durableEntities: 0,
        diagnostics: [],
        providerTotal: null,
        providerPageCount: 1,
        facets: [],
      }],
    });
    first.close();

    const snapshot = await storeAt().readSnapshot("2026-07-13T12:01:00.000Z");
    expect(snapshot.sourceOutcomes).toEqual([{
      accountSpaceId: "hh-1",
      surface: "negotiations",
      status: "empty_confirmed",
      failureKind: null,
      attemptedAt: "2026-07-13T12:00:00.000Z",
      observedAt: "2026-07-13T12:00:04.000Z",
      attempts: 8,
      observedRows: 0,
      durableEntities: 0,
      diagnostics: [],
      providerTotal: null,
      providerPageCount: 1,
      facets: [],
    }]);
  });

  it("merges activity outcomes without forgetting full-run surfaces", async () => {
    const store = storeAt();
    const sourceOutcome = (surface: "profile" | "resumes" | "chat_index", attemptedAt: string) => ({
      accountSpaceId: "hh-1",
      surface,
      status: "complete" as const,
      failureKind: null,
      attemptedAt,
      observedAt: attemptedAt,
      attempts: 1,
      observedRows: 1,
      durableEntities: 1,
      diagnostics: [],
      providerTotal: null,
      providerPageCount: null,
      facets: [],
    });
    await store.commitRun([], {
      ...summary("full-outcomes", "2026-07-13T10:00:05.000Z"),
      startedAt: "2026-07-13T10:00:00.000Z",
      observedEntities: 0,
      sourceOutcomes: [
        { ...sourceOutcome("profile", "2026-07-13T10:00:00.000Z"), status: "partial", failureKind: "captcha", diagnostics: ["candidate_crm_hh_captcha"] } as const,
        sourceOutcome("resumes", "2026-07-13T10:00:01.000Z"),
      ],
    });
    await store.commitRun([], {
      ...summary("activity-outcomes", "2026-07-13T10:15:05.000Z"),
      startedAt: "2026-07-13T10:15:00.000Z",
      collectionKind: "activity",
      observedEntities: 0,
      sourceOutcomes: [
        sourceOutcome("chat_index", "2026-07-13T10:15:00.000Z"),
        sourceOutcome("profile", "2026-07-13T10:15:01.000Z"),
      ],
    });

    const outcomes = (await store.readSnapshot("2026-07-13T10:16:00.000Z")).sourceOutcomes;
    expect(outcomes?.map((entry) => entry.surface)).toEqual([
      "chat_index",
      "profile",
      "resumes",
    ]);
    expect(outcomes?.find((entry) => entry.surface === "profile")).toMatchObject({
      status: "complete",
      failureKind: null,
      diagnostics: [],
      attemptedAt: "2026-07-13T10:15:01.000Z",
    });
  });

  it("does not make HH source data look fresh after a failed or skipped collection", async () => {
    const store = storeAt();
    await store.commitRun([], summary("source", "2026-07-13T10:00:00.000Z"));
    await store.commitRun([], { ...summary("failed", "2026-07-13T12:00:00.000Z"), observedEntities: 0, status: "failed", errors: ["network_unavailable"] });
    await store.commitRun([], { ...summary("skipped", "2026-07-13T12:30:00.000Z"), observedEntities: 0, status: "skipped" });

    const snapshot = await store.readSnapshot("2026-07-13T12:30:00.000Z");

    expect(snapshot.sourceUpdatedAt).toBe("2026-07-13T10:00:00.000Z");
    expect(snapshot.freshness).toBe("stale");
    expect(snapshot.sourceCompleteness).toBe("failed");
    expect(snapshot.lastCollectionAt).toBe("2026-07-13T12:30:00.000Z");
    expect(snapshot.sourceErrors).toEqual(["candidate_crm_collection_skipped"]);
  });

  it("keeps the last fully trusted source time while exposing a partial run after restart", async () => {
    const first = storeAt();
    await first.commitRun([], summary("complete", "2026-07-13T10:00:00.000Z"));
    await first.commitRun([{
      entityKey: "hh-1:chat_summary:42",
      entityType: "chat_summary",
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:00:00.000Z",
      payload: { chatId: "42", unreadCount: 1, lastMessageAt: "2026-07-13T12:00:00.000Z" },
    }], { ...summary("partial", "2026-07-13T12:00:01.000Z"), status: "partial", errors: ["chat_history:browser_execution_busy"] });

    const snapshot = await storeAt().readSnapshot("2026-07-13T12:05:00.000Z");

    expect(snapshot).toMatchObject({
      sourceUpdatedAt: "2026-07-13T10:00:00.000Z",
      lastCollectionAt: "2026-07-13T12:00:01.000Z",
      sourceCompleteness: "partial",
      sourceErrors: ["chat_history:browser_execution_busy"],
    });
  });

  it("preserves CRM and keeps the old binding when the verified HH subject changes", async () => {
    const store = storeAt();
    const subjectA = `hh_subject_v2_${"a".repeat(64)}`;
    const subjectB = `hh_subject_v2_${"b".repeat(64)}`;
    await store.upsertEntities([{
      entityKey: "hh-1:message:42:8", entityType: "message", accountSpaceId: "hh-1", observedAt: "2026-07-13T12:00:00.000Z", payload: { chatId: "42", messageId: "8" },
    }]);

    expect(await store.bindHhSubject("hh-1", subjectA)).toBe("initialized");
    expect(await store.readEntities("message")).toHaveLength(1);
    await store.upsertEntities([{
      entityKey: "hh-1:message:42:9", entityType: "message", accountSpaceId: "hh-1", observedAt: "2026-07-13T12:01:00.000Z", payload: { chatId: "42", messageId: "9" },
    }]);
    await store.appendAutopilotEvent(autopilotEvent("subject-provider-event", "hh-2", { provider: "deepseek", providerSpaceId: "hh-1" }));
    expect(await store.bindHhSubject("hh-1", subjectA)).toBe("unchanged");
    expect(await store.readEntities("message")).toHaveLength(2);
    expect(await store.readAutopilotEvents()).toHaveLength(1);

    expect(await store.bindHhSubject("hh-1", subjectB)).toBe("changed");
    expect(await store.readEntities("message")).toHaveLength(2);
    expect(await store.readEntities("hh_subject_binding")).toMatchObject([{ accountSpaceId: "hh-1", payload: { hhSubjectKey: subjectA } }]);
    expect(await store.readAutopilotEvents()).toHaveLength(1);
  });

  it("upgrades the short v2 subject digest without discarding the same subject data", async () => {
    const store = storeAt();
    const digest = "c".repeat(64);
    await store.upsertEntities([
      { entityKey: "hh-1:hh_subject_binding:current", entityType: "hh_subject_binding", accountSpaceId: "hh-1", observedAt: "2026-07-13T12:00:00.000Z", payload: { hhSubjectKey: `hh_subject_v2_${digest.slice(0, 24)}` } },
      { entityKey: "hh-1:message:42:8", entityType: "message", accountSpaceId: "hh-1", observedAt: "2026-07-13T12:00:00.000Z", payload: { chatId: "42", messageId: "8" } },
    ]);

    expect(await store.bindHhSubject("hh-1", `hh_subject_v2_${digest}`)).toBe("unchanged");
    expect(await store.readEntities("message")).toHaveLength(1);
  });

  it("removes an Account Space, derived global summary, legacy journals, and autopilot history", async () => {
    const store = storeAt();
    const at = "2026-07-13T12:00:00.000Z";
    await store.upsertEntities([
      { entityKey: "hh-1:message:42:8", entityType: "message", accountSpaceId: "hh-1", observedAt: at, payload: { chatId: "42", messageId: "8", text: "delete-me" } },
      { entityKey: "hh-2:message:52:9", entityType: "message", accountSpaceId: "hh-2", observedAt: at, payload: { chatId: "52", messageId: "9", text: "keep-me" } },
      { entityKey: "global:crm_summary:current", entityType: "crm_summary", accountSpaceId: "global", observedAt: at, payload: { inputHash: "derived-from-hh-1", brief: "delete-derived-summary" } },
      { entityKey: "hh-1:crm_summary:situation_market_session:one", entityType: "crm_summary", accountSpaceId: "hh-1", observedAt: at, payload: { analysisKind: "candidate_crm_market_session_archive", analysis: "delete-market-history" } },
      { entityKey: "hh-2:crm_summary:situation_market_session:two", entityType: "crm_summary", accountSpaceId: "hh-2", observedAt: at, payload: { analysisKind: "candidate_crm_market_session_archive", analysis: "keep-market-history" } },
    ]);
    await writeFile(join(directory, "observations.v1.ndjson.enc"), "legacy-observation\n", "utf8");
    await writeFile(join(directory, "runs.v1.ndjson"), "legacy-run\n", "utf8");
    for (const [spaceId, workItemId] of [["hh-1", "delete-work"], ["hh-2", "keep-work"]] as const) {
      await store.appendAutopilotEvent(autopilotEvent(`${workItemId}-event`, spaceId, { runId: workItemId, workItemId, occurredAt: at }));
    }
    await store.appendAutopilotEvent(autopilotEvent("delete-provider-event", "hh-2", { occurredAt: at, provider: "deepseek", providerSpaceId: "hh-1" }));
    const outcome = (accountSpaceId: string) => ({
      accountSpaceId,
      surface: "profile" as const,
      status: "complete" as const,
      failureKind: null,
      attemptedAt: at,
      observedAt: at,
      attempts: 1,
      observedRows: 1,
      durableEntities: 1,
      diagnostics: [],
      providerTotal: null,
      providerPageCount: null,
      facets: [],
    });
    await store.commitRun([], { ...summary("deletion-metadata", at), observedEntities: 0, sourceOutcomes: [outcome("hh-1"), outcome("hh-2")] });

    await store.deleteAccountSpace("hh-1");

    expect((await store.readEntities("message")).map((entity) => entity.accountSpaceId)).toEqual(["hh-2"]);
    expect(await store.readEntities("crm_summary")).toEqual([
      expect.objectContaining({ accountSpaceId: "hh-2", payload: expect.objectContaining({ analysis: "keep-market-history" }) }),
    ]);
    await expect(access(join(directory, "observations.v1.ndjson.enc"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(access(join(directory, "runs.v1.ndjson"))).rejects.toMatchObject({ code: "ENOENT" });
    const retainedEvents = await store.readAutopilotEvents();
    expect(retainedEvents.map((event) => event.workItemId)).toEqual(["keep-work"]);
    expect((await store.readSnapshot(at)).sourceOutcomes?.map((entry) => entry.accountSpaceId)).toEqual(["hh-2"]);
    expect((await readFile(join(directory, "candidate-crm.v2.sqlite3"))).toString("utf8")).not.toContain("keep-work");
  });

  it("keeps a durable Account Space deletion tombstone until every deletion stage completes", async () => {
    const store = storeAt();
    const requestedAt = "2026-07-13T12:00:00.000Z";

    await store.beginAccountSpaceDeletion("11111111-1111-4111-8111-111111111111", requestedAt);
    expect(await store.readPendingAccountSpaceDeletions()).toEqual([{
      spaceId: "11111111-1111-4111-8111-111111111111",
      requestedAt,
    }]);

    await store.deleteAccountSpace("11111111-1111-4111-8111-111111111111");
    expect(await store.readPendingAccountSpaceDeletions()).toHaveLength(1);

    await store.completeAccountSpaceDeletion("11111111-1111-4111-8111-111111111111");
    expect(await store.readPendingAccountSpaceDeletions()).toEqual([]);
  });

  it("reads a bounded scoped autopilot history and tolerates legacy or damaged tail records", async () => {
    const store = storeAt();
    const legacy = autopilotEvent("legacy-event", "hh-1", { occurredAt: "2026-07-13T11:59:00.000Z" });
    const legacyRecord = {
      eventId: legacy.eventId, runId: legacy.runId, workItemId: legacy.workItemId, occurredAt: legacy.occurredAt,
      event: legacy.event, phase: legacy.phase, attempt: legacy.attempt, errorCode: legacy.errorCode,
      nextAttemptAt: legacy.nextAttemptAt, accountSpaceId: legacy.accountSpaceId, evidenceRefs: legacy.evidenceRefs,
    };
    await appendFile(join(directory, "autopilot-events.v1.ndjson"), `{damaged\n${JSON.stringify(legacyRecord)}\n`, "utf8");
    expect(await store.readAutopilotEvents(new Set(["hh-1"]))).toMatchObject([{ eventId: "legacy-event", provider: null, providerSpaceId: null }]);
    await expect(access(join(directory, "autopilot-events.v1.ndjson"))).rejects.toMatchObject({ code: "ENOENT" });
    for (let index = 0; index < 204; index += 1) {
      await store.appendAutopilotEvent(autopilotEvent(`event-${index}`, "hh-1", { occurredAt: new Date(Date.UTC(2026, 6, 13, 12, 0, index)).toISOString() }));
    }
    await store.appendAutopilotEvent(autopilotEvent("other-1", "hh-2"));
    await store.appendAutopilotEvent(autopilotEvent("other-2", "hh-2"));

    const events = await store.readAutopilotEvents(new Set(["hh-1"]));

    expect(events).toHaveLength(198);
    expect(events[0]).toMatchObject({ eventId: "event-203", provider: null, providerSpaceId: null, webContentsId: null, operationId: null, controlEpoch: null });
    expect(events[1]?.eventId).toBe("event-202");
    expect(events.at(-1)?.eventId).toBe("event-6");
    expect(events.every((event) => event.accountSpaceId === "hh-1")).toBe(true);
    expect((await readFile(join(directory, "candidate-crm.v2.sqlite3"))).toString("utf8")).not.toContain("event-203");
  });

  it("can project only the currently verified Account Spaces", async () => {
    const store = storeAt();
    await store.upsertEntities([
      { entityKey: "hh-1:negotiation:1", entityType: "negotiation", accountSpaceId: "hh-1", observedAt: "2026-07-13T12:00:00.000Z", payload: { negotiationTopicId: "1", vacancyId: "1", activityAt: "2026-07-13T12:00:00.000Z" } },
      { entityKey: "hh-2:negotiation:2", entityType: "negotiation", accountSpaceId: "hh-2", observedAt: "2026-07-13T12:00:00.000Z", payload: { negotiationTopicId: "2", vacancyId: "2", activityAt: "2026-07-13T12:00:00.000Z" } },
    ]);

    const snapshot = await store.readSnapshot("2026-07-13T12:05:00.000Z", new Set(["hh-2"]));
    expect(snapshot.opportunities.map((item) => item.accountSpaceId)).toEqual(["hh-2"]);
  });
});

describe("CandidateCrmStore fit contracts", () => {
  it("allocates concurrent revisions atomically and never overwrites history", async () => {
    const store = storeAt();
    const [first, second] = await Promise.all([
      store.confirmFitContract(contractConfirmation("Удалённо")),
      store.confirmFitContract(contractConfirmation("Гибрид допустим")),
    ]);
    expect(new Set([first.contractRev, second.contractRev])).toEqual(new Set([1, 2]));
    expect((await store.readLatestFitContract())?.contractRev).toBe(2);
    expect((await store.readFitContractHistory()).map((contract) => contract.contractRev)).toEqual([2, 1]);
    expect((await store.readEntities("fit_contract")).map((entity) => entity.entityKey).sort()).toEqual([
      "global:fit_contract:global:1",
      "global:fit_contract:global:2",
    ]);
  });
});

function summary(runId: string, finishedAt: string) {
  return {
    event: "candidate_crm_collection_completed" as const,
    runId,
    startedAt: "2026-07-13T12:00:00.000Z",
    finishedAt,
    lookbackDays: 14,
    collectionKind: "full" as const,
    accountCount: 1,
    observedEntities: 1,
    status: "completed" as const,
    errors: [],
  };
}

function contractConfirmation(criterion: string) {
  return {
    candidateProfileId: `candidate_profile_v1_${"a".repeat(32)}`,
    profileSha256: `sha256:${"b".repeat(64)}` as const,
    source: "manual" as const,
    checks: [{ slug: "work_format_fit" as const, kind: "HARD" as const, label: "Формат", criterion }],
    params: {},
    notes: [],
    compilerPromptHash: null,
    bindingEvidence: [],
  };
}

function autopilotEvent(eventId: string, accountSpaceId: string, overrides: Partial<CandidateCrmAutopilotRunEvent> = {}): CandidateCrmAutopilotRunEvent {
  return {
    eventId,
    runId: eventId,
    workItemId: eventId,
    occurredAt: "2026-07-13T12:00:00.000Z",
    event: "started",
    phase: "answering",
    attempt: 0,
    errorCode: null,
    nextAttemptAt: null,
    accountSpaceId,
    provider: null,
    providerSpaceId: null,
    webContentsId: null,
    operationId: null,
    commandId: null,
    operationStartedAt: null,
    operationFinishedAt: null,
    controlEpoch: null,
    conversationRevision: null,
    opportunityRevision: null,
    evidenceRefs: [],
    ...overrides,
  };
}

function storeAt(path = directory): CandidateCrmStore {
  const store = new CandidateCrmStore(path);
  stores.push(store);
  return store;
}

function encryptedEntityRows(path: string): Map<string, string> {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    return new Map((database.prepare("SELECT key_hash,payload FROM entities").all() as { key_hash: Uint8Array; payload: Uint8Array }[])
      .map((row) => [Buffer.from(row.key_hash).toString("hex"), Buffer.from(row.payload).toString("hex")]));
  } finally {
    database.close();
  }
}

function legacyEncryptedPayload(key: Buffer, value: unknown): Buffer {
  const nonce = Buffer.alloc(12, 3);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([Buffer.from([1]), nonce, cipher.getAuthTag(), ciphertext]);
}

function legacyStateWithMessage(message: string) {
  const observedAt = "2026-07-13T12:00:00.000Z";
  const payload = { chatId: "chat-1", messageId: "message-1", actorKind: "recruiter", createdAt: observedAt, text: message };
  const entity = {
    entityKey: "hh-1:message:chat-1:message-1",
    entityType: "message",
    accountSpaceId: "hh-1",
    observedAt,
    payload,
    payloadHash: createHash("sha256").update(JSON.stringify(payload)).digest("hex"),
    firstObservedAt: observedAt,
    lastObservedAt: observedAt,
  };
  return {
    schemaVersion: 1,
    updatedAt: observedAt,
    providerDataUpdatedAt: observedAt,
    lastCollectionAt: observedAt,
    lastCollectionStatus: "completed",
    lastCollectionErrors: [],
    entities: { [entity.entityKey]: entity },
  };
}

async function writeLegacyStateCopies(path: string, state: ReturnType<typeof legacyStateWithMessage>): Promise<void> {
  const encoded = Buffer.from(`cipher:${JSON.stringify(state)}`, "utf8").toString("base64");
  await Promise.all([
    writeFile(join(path, "latest.v1.enc"), `${encoded}\n`, "utf8"),
    writeFile(join(path, "latest.v1.enc.bak"), `${encoded}\n`, "utf8"),
  ]);
}
