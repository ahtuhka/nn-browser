import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { readFile, stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { extractFile, getRawHeader, listPackage } from "@electron/asar";
import { FuseState, FuseV1Options, FuseVersion, getCurrentFuseWire } from "@electron/fuses";
import { NtExecutable, NtExecutableResource } from "resedit";

const EXPECTED_RUNTIME_PACKAGES = new Map<string, string>([
  ["argparse", "2.0.1"],
  ["builder-util-runtime", "9.7.0"],
  ["debug", "4.4.3"],
  ["electron-updater", "6.8.9"],
  ["fs-extra", "10.1.0"],
  ["graceful-fs", "4.2.11"],
  ["js-yaml", "4.3.0"],
  ["jsonfile", "6.2.1"],
  ["lazy-val", "1.0.5"],
  ["lodash.escaperegexp", "4.1.2"],
  ["lodash.isequal", "4.5.0"],
  ["ms", "2.1.3"],
  ["sax", "1.6.0"],
  ["semver", "7.7.4"],
  ["tiny-typed-emitter", "2.1.0"],
  ["universalify", "2.0.1"],
]);
const require = createRequire(import.meta.url);
const { parsePublicUpdateUrl } = require("./publicUpdateUrl.cjs") as { parsePublicUpdateUrl: (value: string) => URL };
const { load: loadYaml } = require("js-yaml") as { load: (value: string) => unknown };
const options = parseArguments(process.argv.slice(2));

const packageRoot = resolve(options.appOutDir ?? resolve("release-desktop", "win-unpacked"));
const executablePath = resolve(packageRoot, "NN Browser.exe");
const archivePath = resolve(packageRoot, "resources", "app.asar");
const expectedFuses = new Map<FuseV1Options, FuseState>([
  [FuseV1Options.RunAsNode, FuseState.DISABLE],
  [FuseV1Options.EnableCookieEncryption, FuseState.ENABLE],
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable, FuseState.DISABLE],
  [FuseV1Options.EnableNodeCliInspectArguments, FuseState.DISABLE],
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation, FuseState.ENABLE],
  [FuseV1Options.OnlyLoadAppFromAsar, FuseState.ENABLE],
  [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot, FuseState.DISABLE],
  [FuseV1Options.GrantFileProtocolExtraPrivileges, FuseState.DISABLE],
  [FuseV1Options.WasmTrapHandlers, FuseState.ENABLE],
]);

const fuseWire = await getCurrentFuseWire(executablePath);
if (fuseWire.version !== FuseVersion.V1) fail(`Unexpected Electron fuse schema ${fuseWire.version}.`);
for (const [fuse, expected] of expectedFuses) {
  if (fuseWire[fuse] !== expected) fail(`Electron fuse ${FuseV1Options[fuse]} has an unsafe packaged value.`);
}

const archive = await stat(archivePath);
if (archive.size > 10 * 1024 * 1024) fail(`app.asar is unexpectedly large (${archive.size} bytes).`);
const embeddedIntegrity = readEmbeddedAsarIntegrity(await readFile(executablePath));
const expectedHeaderHash = createHash("sha256").update(getRawHeader(archivePath).headerString, "utf8").digest("hex");
if (embeddedIntegrity.file !== "resources\\app.asar" || embeddedIntegrity.alg !== "SHA256" || embeddedIntegrity.value !== expectedHeaderHash) {
  fail("The ELECTRONASAR resource does not match the packaged app.asar header.");
}

const packagedFiles = listPackage(archivePath, { isPack: false }).map((path) => path.replaceAll("\\", "/"));
const actualRuntimePackages = new Map<string, Set<string>>();
let runtimePackageManifests = 0;
for (const packagedPath of packagedFiles) {
  const match = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)\/package\.json$/u.exec(packagedPath);
  if (!match) continue;
  runtimePackageManifests += 1;
  const packageName = match[1];
  const metadata = parseJson(extractFile(archivePath, packagedPath.slice(1).split("/").join(sep)).toString("utf8"), `packaged ${packageName}/package.json`);
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) fail(`Packaged dependency ${packageName} has invalid metadata.`);
  const record = metadata as Record<string, unknown>;
  if (record.name !== packageName || typeof record.version !== "string") fail(`Packaged dependency ${packageName} has inconsistent metadata.`);
  if (EXPECTED_RUNTIME_PACKAGES.get(packageName) !== record.version) fail(`Unexpected packaged dependency ${packageName}@${record.version}.`);
  const versions = actualRuntimePackages.get(packageName) ?? new Set<string>();
  versions.add(record.version);
  actualRuntimePackages.set(packageName, versions);
}
for (const [packageName, version] of EXPECTED_RUNTIME_PACKAGES) {
  if (!actualRuntimePackages.get(packageName)?.has(version)) fail(`Required packaged dependency ${packageName}@${version} is missing.`);
}

let updateConfigVerified = false;
if (options.requireUpdateConfig) {
  const expectedUrlValue = process.env.NN_UPDATE_URL?.trim();
  if (!expectedUrlValue) fail("NN_UPDATE_URL is required to verify app-update.yml.");
  const expectedUrl = publicUpdateUrl(expectedUrlValue);
  const updateConfig = parseRecord(loadYaml(await readFile(resolve(packageRoot, "resources", "app-update.yml"), "utf8")), "app-update.yml");
  if (updateConfig.provider !== "generic" || typeof updateConfig.url !== "string" || publicUpdateUrl(updateConfig.url) !== expectedUrl) fail("Packaged app-update.yml does not match the effective public update channel.");
  updateConfigVerified = true;
}

console.log(JSON.stringify({
  ok: true,
  executablePath,
  archiveBytes: archive.size,
  asarHeaderSha256: expectedHeaderHash,
  checkedFuses: expectedFuses.size,
  packagedFileCount: packagedFiles.length,
  runtimePackages: actualRuntimePackages.size,
  runtimePackageManifests,
  updateConfigVerified,
}));

function parseArguments(args: string[]): { appOutDir?: string; requireUpdateConfig: boolean } {
  let appOutDir: string | undefined;
  let requireUpdateConfig = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--app-out-dir") {
      if (appOutDir !== undefined) fail("--app-out-dir may be specified only once.");
      appOutDir = requiredArgument(args, index + 1, "--app-out-dir");
      index += 1;
      continue;
    }
    if (argument === "--require-update-config") {
      if (requireUpdateConfig) fail("--require-update-config may be specified only once.");
      requireUpdateConfig = true;
      continue;
    }
    if (argument === "--require-signatures") {
      fail("Signature verification is bound to the current electron-builder lifecycle and may run only through the pinned afterSign and afterAllArtifactBuild hooks.");
    }
    fail(`Unknown argument: ${argument}`);
  }
  return { appOutDir, requireUpdateConfig };
}

function readEmbeddedAsarIntegrity(executableBytes: Buffer): { file: string; alg: string; value: string } {
  const executable = NtExecutable.from(executableBytes, { ignoreCert: true });
  const entries = NtExecutableResource.from(executable).entries.filter((entry) => entry.type === "INTEGRITY" && entry.id === "ELECTRONASAR");
  if (entries.length !== 1) fail(`Expected one ELECTRONASAR resource, found ${entries.length}.`);
  const value = parseJson(Buffer.from(entries[0].bin).toString("utf8"), "ELECTRONASAR resource");
  if (!Array.isArray(value) || value.length !== 1) fail("ELECTRONASAR resource must describe exactly one archive.");
  const item = value[0];
  if (!item || typeof item !== "object" || Array.isArray(item)) fail("ELECTRONASAR resource is malformed.");
  const record = item as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.join(",") !== "alg,file,value" || typeof record.file !== "string" || typeof record.alg !== "string" || typeof record.value !== "string" || !/^[a-f0-9]{64}$/u.test(record.value)) {
    fail("ELECTRONASAR resource is malformed.");
  }
  return record as { file: string; alg: string; value: string };
}

function parseJson(value: string, label: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return fail(`${label} is not valid JSON.`);
  }
}

function parseRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(`${label} is malformed.`);
  return value as Record<string, unknown>;
}

function publicUpdateUrl(value: string): string {
  try {
    return parsePublicUpdateUrl(value).href;
  } catch {
    return fail("Packaged update URL is not a credential-free public HTTPS URL.");
  }
}

function requiredArgument(args: string[], index: number, name: string): string {
  const value = args[index];
  if (!value || value.startsWith("--")) fail(`${name} requires a path.`);
  return value;
}

function fail(message: string): never {
  throw new Error(`[desktop package rejected] ${message}`);
}
