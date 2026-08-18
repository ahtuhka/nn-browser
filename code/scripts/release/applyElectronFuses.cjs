const path = require("node:path");
const { spawnSync } = require("node:child_process");

module.exports = async function applyElectronFuses(context) {
  if (context.electronPlatformName !== "win32") return;

  const { flipFuses, FuseVersion, FuseV1Options } = await import("@electron/fuses");
  const executablePath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  await flipFuses(executablePath, {
    version: FuseVersion.V1,
    strictlyRequireAllFuses: true,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
    [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
    [FuseV1Options.WasmTrapHandlers]: true,
  });

  const verifier = path.join(__dirname, "verifyDesktopPackage.ts");
  const tsxCli = require.resolve("tsx/cli");
  const args = [tsxCli, verifier, "--app-out-dir", context.appOutDir];
  if (context.packager.config.publish) args.push("--require-update-config");
  const result = spawnSync(process.execPath, args, {
    cwd: path.join(__dirname, "..", ".."),
    env: process.env,
    stdio: "inherit",
    timeout: 60_000,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) {
    const detail = result.error?.message ?? `exit ${result.status}`;
    throw new Error(`Packaged Electron application verification failed: ${detail}`);
  }
};
