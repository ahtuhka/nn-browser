import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { scanSensitiveArtifacts } from "./sensitiveArtifactAudit";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

describe("sensitive artifact audit", () => {
  it("blocks browser profiles and private text in artifact directories", () => {
    const root = workspace();
    const profile = join(root, "artifacts", "smoke-user-data", "Default");
    mkdirSync(profile, { recursive: true });
    writeFileSync(join(profile, "Cookies"), "sqlite", "utf8");
    writeFileSync(join(root, "artifacts", "answer.json"), JSON.stringify({ email: "candidate@example.com", token: "abcdefghijk" }), "utf8");

    expect(scanSensitiveArtifacts(root)).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "artifacts/smoke-user-data/Default/Cookies", reason: "browser profile database: Cookies" }),
      expect.objectContaining({ path: "artifacts/answer.json", reason: "email address" }),
      expect.objectContaining({ path: "artifacts/answer.json", reason: "token query or field" }),
    ]));
  });

  it("does not inspect the immutable fixture corpus or source pattern literals", () => {
    const root = workspace();
    mkdirSync(join(root, "fixtures"), { recursive: true });
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "fixtures", "Cookies"), "fixture-only", "utf8");
    writeFileSync(join(root, "src", "patterns.ts"), "const sample = 'candidate@example.com'", "utf8");

    expect(scanSensitiveArtifacts(root)).toEqual([]);
  });

  it("accepts allowlisted redacted evidence", () => {
    const root = workspace();
    mkdirSync(join(root, "artifacts", "acceptance"), { recursive: true });
    writeFileSync(join(root, "artifacts", "acceptance", "report.json"), JSON.stringify({ status: "ready", token: "[redacted]", candidateHash: "sha256:abc" }), "utf8");

    expect(scanSensitiveArtifacts(root)).toEqual([]);
  });

  it("streams large text artifacts instead of leaving them uninspected", () => {
    const root = workspace();
    mkdirSync(join(root, "artifacts"), { recursive: true });
    writeFileSync(
      join(root, "artifacts", "large.log"),
      `${"safe-line\n".repeat(300_000)}candidate@example.com\n`,
      "utf8",
    );

    expect(scanSensitiveArtifacts(root)).toContainEqual({
      path: "artifacts/large.log",
      reason: "email address",
    });
  });
});

function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), "nn-sensitive-artifact-audit-"));
  roots.push(root);
  return root;
}
