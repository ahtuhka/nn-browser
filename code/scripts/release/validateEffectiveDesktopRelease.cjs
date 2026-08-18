const { readFileSync } = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const { expectedFuses } = require("./createDesktopBuilderConfig.cjs");
const { parsePublicUpdateUrl } = require("./publicUpdateUrl.cjs");
const { readConfiguredPinnedPublisher } = require("./readPinnedPublisher.cjs");

function validateEffectiveDesktopRelease(context) {
  const root = path.join(__dirname, "..", "..");
  const sourcePackage = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  const effective = context.packager.config;
  const expectedPublisher = readConfiguredPinnedPublisher();
  const expectedUpdateUrl = parsePublicUpdateUrl(requiredEnvironment("NN_UPDATE_URL")).href;
  if (context.targets.length === 0 || context.targets.some((target) => target.name !== "nsis")) fail("Only the NSIS target is allowed for a distributable Windows release.");
  if (context.packager.appInfo.version !== sourcePackage.version || sourcePackage.version === "0.0.0") fail("Effective packaged version must equal the committed non-placeholder package version.");
  if (effective.appId !== "com.nn.browser" || effective.productName !== "NN Browser" || effective.asar !== true || effective.forceCodeSigning !== true) fail("Effective application identity or signing policy was overridden.");
  if (!isDeepStrictEqual(effective.electronFuses, expectedFuses)) fail("Effective Electron fuse policy was overridden.");
  const publisherNames = effective.win?.signtoolOptions?.publisherName;
  if (!Array.isArray(publisherNames) || publisherNames.length !== 1 || publisherNames[0] !== expectedPublisher || effective.win?.verifyUpdateCodeSignature !== true) fail("Effective Windows publisher policy was overridden.");
  const publish = Array.isArray(effective.publish) ? effective.publish : [effective.publish];
  if (publish.length !== 1 || publish[0]?.provider !== "generic" || parsePublicUpdateUrl(String(publish[0]?.url ?? "")).href !== expectedUpdateUrl || publish[0]?.channel !== "latest") fail("Effective update channel was overridden.");
  if (effective.nsis?.oneClick !== true || effective.nsis?.perMachine !== false || effective.nsis?.deleteAppDataOnUninstall !== false) fail("Effective NSIS trust policy was overridden.");

  const expectedHooks = {
    beforePack: "runDesktopReleaseGate.cjs",
    artifactBuildStarted: "assertDesktopReleaseGate.cjs",
    afterPack: "applyElectronFuses.cjs",
    afterSign: "verifyWindowsPublisher.cjs",
    afterAllArtifactBuild: "verifyWindowsArtifacts.cjs",
  };
  for (const [key, filename] of Object.entries(expectedHooks)) {
    if (path.resolve(String(effective[key] ?? "")) !== path.join(__dirname, filename)) fail(`Effective ${key} hook was overridden.`);
  }
}

function requiredEnvironment(name) {
  const value = process.env[name]?.trim();
  if (!value) fail(`${name} is required for a production desktop release.`);
  return value;
}

function fail(message) {
  throw new Error(`[desktop effective config rejected] ${message}`);
}

module.exports = { validateEffectiveDesktopRelease };
