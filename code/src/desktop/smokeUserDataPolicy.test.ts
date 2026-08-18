import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveSmokeUserDataPolicy, retainedSmokeProfileManifest } from "./smokeUserDataPolicy";

describe("desktop smoke user-data policy", () => {
  const sourceRoot = join(process.cwd(), "project");
  const tempRoot = join(process.cwd(), "system-temp");

  it("accepts an orchestrator-owned temporary profile", () => {
    expect(resolveSmokeUserDataPolicy({
      configuredPath: join(tempRoot, "nn-smoke-123"),
      sourceRoot,
      tempRoot,
    })).toEqual({ path: join(tempRoot, "nn-smoke-123"), retained: false });
  });

  it("rejects profiles under source even with retention confirmation", () => {
    expect(() => resolveSmokeUserDataPolicy({
      configuredPath: join(sourceRoot, "artifacts", "user-data"),
      retainConfirmation: "I_UNDERSTAND",
      sourceRoot,
      tempRoot,
    })).toThrow("outside the source tree");
  });

  it("requires exact confirmation to retain outside system temp", () => {
    const retainedPath = join(process.cwd(), "operator-retained", "profile");
    expect(() => resolveSmokeUserDataPolicy({ configuredPath: retainedPath, sourceRoot, tempRoot }))
      .toThrow("NN_DESKTOP_SMOKE_RETAIN_SENSITIVE=I_UNDERSTAND");
    expect(resolveSmokeUserDataPolicy({
      configuredPath: retainedPath,
      retainConfirmation: "I_UNDERSTAND",
      sourceRoot,
      tempRoot,
    })).toEqual({ path: retainedPath, retained: true });
  });

  it("marks retained profiles with a short explicit lifetime", () => {
    const createdAt = new Date("2026-07-18T00:00:00.000Z");
    expect(retainedSmokeProfileManifest(createdAt)).toMatchObject({
      sensitivity: "full_browser_profile",
      createdAt: "2026-07-18T00:00:00.000Z",
      expiresAt: "2026-07-19T00:00:00.000Z",
    });
  });
});
