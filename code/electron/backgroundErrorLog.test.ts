import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { appendBackgroundErrorLog, redactBackgroundError } from "./backgroundErrorLog";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("background error log", () => {
  it("keeps diagnostic codes and frames without contacts, URLs or local paths", () => {
    const error = new Error("candidate_crm_network_failed");
    error.stack = "Error: candidate_crm_network_failed\n    at send (C:\\Users\\Admin\\AppData\\job.ts:12:3)\n    at https://hh.ru/chat?email=user@example.com&phone=+7-999-111-22-33";

    const redacted = redactBackgroundError(error);

    expect(redacted).toContain("candidate_crm_network_failed");
    expect(redacted).toContain("[local-path]");
    expect(redacted).toContain("[url]");
    expect(redacted).not.toMatch(/Admin|example\.com|999-111|hh\.ru/iu);
  });

  it("drops free-form provider text and bounds retained history", async () => {
    const directory = await mkdtemp(join(tmpdir(), "nn-error-log-"));
    directories.push(directory);
    const path = join(directory, "browser-errors.log");
    for (let index = 0; index < 100; index += 1) await appendBackgroundErrorLog(path, new Error(`Рекрутер написал ${"секрет ".repeat(2_000)}`), `2026-07-14T12:${String(index % 60).padStart(2, "0")}:00.000Z`);

    const content = await readFile(path, "utf8");
    expect(content.length).toBeLessThanOrEqual(64_000);
    expect(content).not.toContain("Рекрутер написал");
    expect(content).toContain("background_error");
  });
});
