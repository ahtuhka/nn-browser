import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  pruneExpiredDiagnosticRuns,
  redactCdpEvent,
  redactPageSnapshot,
  redactUrl,
  requireSensitiveDiagnosticOptIn,
  writeDiagnosticManifest,
} from "./diagnosticPrivacy.mjs";

const roots = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
});

describe("diagnostic privacy boundary", () => {
  it("drops headers, cookies, request bodies and visible PII by default", () => {
    const event = redactCdpEvent({
      method: "Network.requestWillBeSent",
      params: {
        requestId: "request-1",
        request: { headers: { Authorization: "Bearer secret" }, postData: "prompt=private" },
      },
    });
    const snapshot = redactPageSnapshot({
      url: "https://hh.ru/chat?token=secret#private",
      title: "Candidate candidate@example.com",
      bodyText: "+7 999 123-45-67 password=secret",
      interactives: [{ index: 0, tag: "a", text: "candidate@example.com", href: "https://hh.ru/?session=secret" }],
      headings: ["Private candidate@example.com"],
      unexpectedRawPayload: "Bearer must-not-survive",
    });
    const persisted = JSON.stringify({ event, snapshot });

    expect(persisted).not.toContain("Bearer secret");
    expect(persisted).not.toContain("prompt=private");
    expect(persisted).not.toContain("candidate@example.com");
    expect(persisted).not.toContain("+7 999 123-45-67");
    expect(persisted).not.toContain("must-not-survive");
    expect(redactUrl("https://hh.ru/chat?token=secret#private")).toBe("https://hh.ru/chat?token=%5Bredacted%5D");
  });

  it("requires a separate exact confirmation for raw capture", () => {
    expect(requireSensitiveDiagnosticOptIn("--raw-sensitive", ["node", "script"], {})).toBe(false);
    expect(() => requireSensitiveDiagnosticOptIn("--raw-sensitive", ["node", "script", "--raw-sensitive"], {}))
      .toThrow("NN_ALLOW_SENSITIVE_DIAGNOSTICS=I_UNDERSTAND");
    expect(requireSensitiveDiagnosticOptIn(
      "--raw-sensitive",
      ["node", "script", "--raw-sensitive"],
      { NN_ALLOW_SENSITIVE_DIAGNOSTICS: "I_UNDERSTAND" },
    )).toBe(true);
  });

  it("expires only manifested diagnostic directories", async () => {
    const root = await mkdtemp(join(tmpdir(), "nn-diagnostic-privacy-"));
    roots.push(root);
    const expired = join(root, "NN_expired");
    const unmanifested = join(root, "NN_unmanifested");
    mkdirSync(expired);
    mkdirSync(unmanifested);
    writeDiagnosticManifest(expired, { kind: "test", retentionHours: -1 });
    writeFileSync(join(unmanifested, "keep.txt"), "operator-owned", "utf8");

    expect(pruneExpiredDiagnosticRuns(root)).toEqual([expired]);
    expect(readFileSync(join(unmanifested, "keep.txt"), "utf8")).toBe("operator-owned");
  });
});
