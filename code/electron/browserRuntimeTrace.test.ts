import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BrowserRuntimeTrace } from "./browserRuntimeTrace";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("browser runtime trace", () => {
  it("writes bounded structured turbo diagnostics without free-form text", async () => {
    const directory = await mkdtemp(join(tmpdir(), "nn-runtime-trace-"));
    directories.push(directory);
    const path = join(directory, "browser-runtime.ndjson");
    const trace = new BrowserRuntimeTrace(path, 1_024);
    for (let index = 0; index < 20; index += 1) {
      trace.write({
        event: "turbo_lane_effect_finished",
        occurredAt: "2026-07-20T09:21:23.000Z",
        sessionId: "session-user@example.com",
        correlationId: "correlation +7 999 111 22 33",
        turboLaneId: "turbo_lane_1",
        deepSeekSpaceId: "deepseek_1",
        vacancyId: String(1_000 + index),
        effectType: "DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE",
        outcome: "fulfilled",
        durationMs: 250,
        reasonCode: "provider_rate_limited",
      });
    }
    await trace.flush();

    const content = await readFile(path, "utf8");
    const record = JSON.parse(content.trim().split("\n").at(-1)!) as Record<string, unknown>;
    expect(record).toMatchObject({ schemaVersion: 1, event: "turbo_lane_effect_finished", effectType: "DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE", outcome: "fulfilled" });
    expect(content).not.toMatch(/user|example|@|\+7 999/gu);
    expect((await stat(path)).size).toBeLessThanOrEqual(1_024);
    expect((await stat(`${path}.1`)).size).toBeLessThanOrEqual(1_024);
  });

  it("keeps four archived generations and drops only the oldest", async () => {
    const directory = await mkdtemp(join(tmpdir(), "nn-runtime-trace-"));
    directories.push(directory);
    const path = join(directory, "browser-runtime.ndjson");
    const trace = new BrowserRuntimeTrace(path, 1_024);
    /* Каждая запись ~160 байт: 60 записей дают заведомо больше пяти ротаций. */
    for (let index = 0; index < 60; index += 1) {
      trace.write({ event: "runtime_store_write", occurredAt: "2026-08-03T12:00:00.000Z", sessionId: "session", correlationId: "correlation", revision: index, payloadBytes: 1_000 });
    }
    await trace.flush();

    for (const generation of [1, 2, 3, 4]) {
      expect((await stat(`${path}.${generation}`)).size, `.${generation}`).toBeLessThanOrEqual(1_024);
    }
    await expect(stat(`${path}.5`)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("keeps appending when an external reader prevents rotation", async () => {
    const directory = await mkdtemp(join(tmpdir(), "nn-runtime-trace-"));
    directories.push(directory);
    const path = join(directory, "browser-runtime.ndjson");
    const trace = new BrowserRuntimeTrace(path, 1_024);
    trace.write({ event: "runtime_store_write", occurredAt: "2026-07-20T09:21:23.000Z", sessionId: "session", correlationId: "correlation", payloadBytes: 2_000 });
    await trace.flush();
    await mkdir(`${path}.1`);
    for (let index = 0; index < 20; index += 1) trace.write({ event: "turbo_scheduler_stopped", occurredAt: "2026-07-20T09:21:23.000Z", sessionId: "session", correlationId: "correlation", revision: index, reasonCode: "failed_rotation_reader_open" });
    await trace.flush();
    expect(await readFile(path, "utf8")).toContain("failed_rotation_reader_open");
  });

  it("records bounded Candidate CRM progress without leaking the current vacancy or chat title", async () => {
    const directory = await mkdtemp(join(tmpdir(), "nn-runtime-trace-"));
    directories.push(directory);
    const path = join(directory, "browser-runtime.ndjson");
    const trace = new BrowserRuntimeTrace(path);
    trace.write({
      event: "candidate_crm_collection_progress",
      occurredAt: "2026-07-24T08:18:24.091Z",
      sessionId: "candidate-crm-run",
      correlationId: "candidate-crm-run",
      collectionKind: "full",
      stage: "chat_history",
      accountCount: 1,
      completedUnits: 92,
      totalUnits: 788,
      observedEntities: 3_608,
      errorCount: 2,
      visitedChats: 92,
      messagesRead: 294,
    });
    await trace.flush();

    const record = JSON.parse((await readFile(path, "utf8")).trim()) as Record<string, unknown>;
    expect(record).toMatchObject({
      schemaVersion: 1,
      event: "candidate_crm_collection_progress",
      collectionKind: "full",
      stage: "chat_history",
      accountCount: 1,
      completedUnits: 92,
      totalUnits: 788,
      observedEntities: 3_608,
      errorCount: 2,
      visitedChats: 92,
      messagesRead: 294,
    });
  });

  it("reports a real write failure instead of silently disabling the trace queue", async () => {
    const directory = await mkdtemp(join(tmpdir(), "nn-runtime-trace-"));
    directories.push(directory);
    const path = join(directory, "browser-runtime.ndjson");
    await mkdir(path);
    const trace = new BrowserRuntimeTrace(path);

    trace.write({ event: "runtime_store_write", occurredAt: "2026-07-20T09:21:23.000Z", sessionId: "session", correlationId: "correlation" });
    await trace.flush();

    expect(trace.health()).toMatchObject({ status: "degraded", reason: "trace_write_failed:EISDIR" });
  });

  it("exports only bounded redacted trace and error tails for explicit support", async () => {
    const directory = await mkdtemp(join(tmpdir(), "nn-runtime-trace-"));
    directories.push(directory);
    const path = join(directory, "browser-runtime.ndjson");
    const errorPath = join(directory, "browser-errors.log");
    const trace = new BrowserRuntimeTrace(path);
    trace.write({ event: "runtime_store_write", occurredAt: "2026-07-20T09:21:23.000Z", sessionId: "session", correlationId: "correlation", revision: 7 });
    await writeFile(errorPath, "contact user@example.com at +7 999 111 22 33 from D:\\Users\\Ivan\\secret.txt or https://hh.ru/resume/42", "utf8");

    const support = await trace.supportSnapshot([errorPath]);

    expect(support.traceHealth).toEqual({ status: "healthy" });
    expect(support.runtimeTraceTail.at(-1)).toMatchObject({ event: "runtime_store_write", revision: 7 });
    expect(support.errorLogTail.join("\n")).toContain("[email]");
    expect(support.errorLogTail.join("\n")).not.toMatch(/user@example|\+7 999|Ivan|hh\.ru/gu);
  });
});
