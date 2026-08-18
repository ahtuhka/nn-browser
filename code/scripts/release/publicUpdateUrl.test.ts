import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parsePublicUpdateUrl } from "./publicUpdateUrl.cjs";

describe("public desktop update URL policy", () => {
  it.each([
    "https://localhost./",
    "https://updates.internal./",
    "https://updates.internal../",
    "https://updates.home.arpa/",
    "https://foo.bar.onion/",
    "https://.example.com/",
    "https://a..com/",
  ])("rejects non-public or malformed hostname %s", (value) => {
    expect(() => parsePublicUpdateUrl(value)).toThrow(/public HTTPS domain/u);
  });

  it("canonicalizes a public fully-qualified hostname", () => {
    expect(parsePublicUpdateUrl("https://updates.example.com./releases").href).toBe("https://updates.example.com/releases");
  });

  it("blocks a direct distributable builder config load without an update URL", () => {
    const projectRoot = resolve(import.meta.dirname, "../..");
    const result = spawnSync(process.execPath, ["-e", "require('./electron-builder.config.cjs')"], {
      cwd: projectRoot,
      encoding: "utf8",
      env: { ...process.env, NN_UPDATE_URL: "" },
    });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("NN_UPDATE_URL is required for every distributable desktop build.");
  });

  it("does not mistake mixed --dir and NSIS arguments for an unsigned directory build", () => {
    const projectRoot = resolve(import.meta.dirname, "../..");
    const result = spawnSync(process.execPath, ["-e", "process.argv.push('--dir', '--win', 'nsis'); require('./electron-builder.config.cjs')"], {
      cwd: projectRoot,
      encoding: "utf8",
      env: { ...process.env, NN_UPDATE_URL: "" },
    });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("NN_UPDATE_URL is required for every distributable desktop build.");
  });

  it("keeps unsigned directory packaging in a separate non-distributable configuration", () => {
    const projectRoot = resolve(import.meta.dirname, "../..");
    const result = spawnSync(process.execPath, ["-e", "const c=require('./electron-builder.dev.config.cjs'); if(c.forceCodeSigning || c.publish) process.exit(2)"], {
      cwd: projectRoot,
      encoding: "utf8",
      env: { ...process.env, NN_UPDATE_URL: "" },
    });

    expect(result.status).toBe(0);
  });

  it("loads the mandatory trust configuration when --config is omitted", () => {
    const projectRoot = resolve(import.meta.dirname, "../..");
    const builderCli = resolve(projectRoot, "node_modules/electron-builder/cli.js");
    const result = spawnSync(process.execPath, [builderCli, "--win", "nsis"], {
      cwd: projectRoot,
      encoding: "utf8",
      timeout: 20_000,
      env: { ...process.env, NN_UPDATE_URL: "" },
    });

    expect(result.status).not.toBe(0);
    expect(`${result.stdout}\n${result.stderr}`).toContain("NN_UPDATE_URL is required for every distributable desktop build.");
  }, 15_000);
});
