const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { spawnSync } = require("node:child_process");

const electronPath = require("electron");
const userData = mkdtempSync(join(tmpdir(), "nn-interface-smoke-"));
let status = 1;

try {
  const result = spawnSync(electronPath, [resolve(__dirname, "interfaceRendererSmoke.cjs")], {
    env: { ...process.env, NN_INTERFACE_SMOKE_USER_DATA: userData },
    stdio: "inherit",
    windowsHide: true,
  });
  status = result.status ?? 1;
  if (result.error) process.stderr.write(`${result.error.stack ?? result.error.message}\n`);
} finally {
  try {
    rmSync(userData, { force: true, recursive: true });
  } catch (error) {
    status = 1;
    process.stderr.write(`Failed to remove temporary Chromium profile ${userData}: ${error instanceof Error ? error.message : String(error)}\n`);
  }
}

process.exitCode = status;
