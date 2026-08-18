import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const projectRoot = resolve(import.meta.dirname, "../..");
const verifier = resolve(import.meta.dirname, "verifyDesktopPackage.ts");
const tsxCli = require.resolve("tsx/cli");
const { createDesktopBuilderConfig } = require("./createDesktopBuilderConfig.cjs") as {
  createDesktopBuilderConfig: (options: { distribution: boolean }) => { asar?: unknown; asarUnpack?: unknown };
};

describe("desktop package verification boundary", () => {
  it("rejects standalone signature checks that could mix unrelated build artifacts", () => {
    const result = runVerifier("--require-signatures");

    expect(result.status).not.toBe(0);
    expect(`${result.stdout}\n${result.stderr}`).toContain("Signature verification is bound to the current electron-builder lifecycle");
  });

  it("fails closed on unknown or duplicate command-line options", () => {
    const unknown = runVerifier("--require-updates");
    const duplicate = runVerifier("--app-out-dir", "one", "--app-out-dir", "two");

    expect(unknown.status).not.toBe(0);
    expect(`${unknown.stdout}\n${unknown.stderr}`).toContain("Unknown argument: --require-updates");
    expect(duplicate.status).not.toBe(0);
    expect(`${duplicate.stdout}\n${duplicate.stderr}`).toContain("--app-out-dir may be specified only once");
  });

  it("keeps release signature verification in electron-builder hooks", () => {
    const packageJson = JSON.parse(readFileSync(resolve(projectRoot, "package.json"), "utf8")) as { scripts?: Record<string, string> };
    const command = packageJson.scripts?.["desktop:package:verify:release"];

    expect(command).toContain("--require-update-config");
    expect(command).not.toContain("--require-signatures");
  });

  it("marks only the local directory package as a development capability build", () => {
    const packageJson = JSON.parse(readFileSync(resolve(projectRoot, "package.json"), "utf8")) as { scripts?: Record<string, string> };

    expect(packageJson.scripts?.["desktop:pack"]).toContain("NN_DESKTOP_DEVELOPMENT_BUILD=1");
    expect(packageJson.scripts?.["desktop:dev"]).toContain("NN_DESKTOP_DEVELOPMENT_BUILD=1");
    expect(packageJson.scripts?.["desktop:release:build"]).not.toContain("NN_DESKTOP_DEVELOPMENT_BUILD");
  });

  it("keeps heavyweight mascot art outside the startup archive", () => {
    const config = createDesktopBuilderConfig({ distribution: false });

    expect(config.asar).toBe(true);
    expect(config.asarUnpack).toEqual(["dist-electron/renderer/assets/mascot/**/*"]);
  });
});

function runVerifier(...args: string[]) {
  return spawnSync(process.execPath, [tsxCli, verifier, ...args], {
    cwd: projectRoot,
    encoding: "utf8",
    timeout: 15_000,
  });
}
