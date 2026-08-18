import { createRequire } from "node:module";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const projectRoot = resolve(import.meta.dirname, "../..");
const gate = require("./desktopReleaseGateState.cjs") as {
  resetReleaseGate: () => void;
  markReleaseGatePassed: (context: ReleaseContext) => void;
  assertReleaseGatePassed: (event: { file?: unknown }) => void;
};
const assertDesktopReleaseGate = require("./assertDesktopReleaseGate.cjs") as (event: { file?: unknown }) => Promise<void>;
const runDesktopReleaseGate = require("./runDesktopReleaseGate.cjs") as (context: { electronPlatformName: string }) => Promise<void>;
const { createDesktopBuilderConfig } = require("./createDesktopBuilderConfig.cjs") as {
  createDesktopBuilderConfig: (options: { distribution: boolean; publisherName?: string; updateUrl?: string }) => unknown;
};

describe("one-shot desktop release artifact authorization", () => {
  beforeEach(() => gate.resetReleaseGate());

  it("rejects artifact creation before the current build completes its gate", () => {
    expect(() => gate.assertReleaseGatePassed({ file: installerPath("1.2.3") })).toThrow(/did not complete/u);
  });

  it("authorizes only the exact installer path for the effective version and consumes the grant", () => {
    gate.markReleaseGatePassed(releaseContext("1.2.3"));

    expect(() => gate.assertReleaseGatePassed({ file: installerPath("1.2.3") })).not.toThrow();
    expect(() => gate.assertReleaseGatePassed({ file: installerPath("1.2.3") })).toThrow(/did not complete/u);
  });

  it.each([
    resolve(projectRoot, "release-desktop", "NN-Browser-Setup-1.2.4.exe"),
    resolve(projectRoot, "other-output", "NN-Browser-Setup-1.2.3.exe"),
    resolve(projectRoot, "release-desktop", "renamed.exe"),
  ])("rejects a different artifact and consumes the grant: %s", (unexpectedPath) => {
    gate.markReleaseGatePassed(releaseContext("1.2.3"));

    expect(() => gate.assertReleaseGatePassed({ file: unexpectedPath })).toThrow(/authorized only/u);
    expect(() => gate.assertReleaseGatePassed({ file: installerPath("1.2.3") })).toThrow(/did not complete/u);
  });

  it.each([{}, { file: null }, { file: 123 }])("rejects a missing or non-string artifact path and consumes the grant", (event) => {
    gate.markReleaseGatePassed(releaseContext("1.2.3"));

    expect(() => gate.assertReleaseGatePassed(event)).toThrow(/authorized only/u);
    expect(() => gate.assertReleaseGatePassed({ file: installerPath("1.2.3") })).toThrow(/did not complete/u);
  });

  it("clears a pending grant explicitly", () => {
    gate.markReleaseGatePassed(releaseContext("1.2.3"));
    gate.resetReleaseGate();

    expect(() => gate.assertReleaseGatePassed({ file: installerPath("1.2.3") })).toThrow(/did not complete/u);
  });

  it("passes the artifact event through the real electron-builder hook", async () => {
    gate.markReleaseGatePassed(releaseContext("1.2.3"));

    await expect(assertDesktopReleaseGate({ file: installerPath("1.2.3") })).resolves.toBeUndefined();
    await expect(assertDesktopReleaseGate({ file: installerPath("1.2.3") })).rejects.toThrow(/did not complete/u);
  });

  it("clears stale authorization before a non-Windows beforePack early return", async () => {
    gate.markReleaseGatePassed(releaseContext("1.2.3"));
    await runDesktopReleaseGate({ electronPlatformName: "linux" });

    expect(() => gate.assertReleaseGatePassed({ file: installerPath("1.2.3") })).toThrow(/did not complete/u);
  });

  it.each([false, true])("clears stale authorization whenever a builder configuration is created (distribution=%s)", (distribution) => {
    gate.markReleaseGatePassed(releaseContext("1.2.3"));
    createDesktopBuilderConfig({ distribution, publisherName: "CN=Test", updateUrl: "https://updates.example.com/" });

    expect(() => gate.assertReleaseGatePassed({ file: installerPath("1.2.3") })).toThrow(/did not complete/u);
  });

  it("fails closed when the effective version is absent or malformed", () => {
    expect(() => gate.markReleaseGatePassed(releaseContext("../escape"))).toThrow(/effective semantic version/u);
    expect(() => gate.assertReleaseGatePassed({ file: installerPath("1.2.3") })).toThrow(/did not complete/u);
  });
});

type ReleaseContext = { packager: { appInfo: { version: string } } };

function releaseContext(version: string): ReleaseContext {
  return { packager: { appInfo: { version } } };
}

function installerPath(version: string): string {
  return resolve(projectRoot, "release-desktop", `NN-Browser-Setup-${version}.exe`);
}
