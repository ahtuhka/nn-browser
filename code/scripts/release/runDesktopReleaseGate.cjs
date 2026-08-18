const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { markReleaseGatePassed, resetReleaseGate } = require("./desktopReleaseGateState.cjs");
const { validateEffectiveDesktopRelease } = require("./validateEffectiveDesktopRelease.cjs");

module.exports = async function runDesktopReleaseGate(context) {
  resetReleaseGate();
  if (context.electronPlatformName !== "win32") return;
  validateEffectiveDesktopRelease(context);
  const result = spawnSync(process.platform === "win32" ? "pnpm.cmd" : "pnpm", ["desktop:release:gate"], {
    cwd: path.join(__dirname, "..", ".."),
    env: process.env,
    stdio: "inherit",
    timeout: 20 * 60 * 1_000,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) {
    const detail = result.error?.message ?? `exit ${result.status}`;
    throw new Error(`Desktop release quality gate failed: ${detail}`);
  }
  validateEffectiveDesktopRelease(context);
  markReleaseGatePassed(context);
};
