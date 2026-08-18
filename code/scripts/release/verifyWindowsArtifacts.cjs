const path = require("node:path");
const { resetReleaseGate } = require("./desktopReleaseGateState.cjs");
const { readConfiguredPinnedPublisher } = require("./readPinnedPublisher.cjs");
const { verifyAuthenticodePath } = require("./verifyWindowsPublisher.cjs");

// The shape of a publishable update is independent of signing, so it is checked
// separately and can be verified without a certificate.
//
// Differential updates are the difference between a full ~120 MB download on
// every Chromium bump and a few tens of megabytes. electron-updater can only do
// them when the block map ships next to the installer, and a channel that
// silently loses it still looks healthy while every user pays full price.
function assertPublishableUpdateArtifacts(artifactPaths, expectsNsis) {
  const executableArtifacts = artifactPaths.filter((artifactPath) => path.extname(artifactPath).toLowerCase() === ".exe");
  if (!expectsNsis) return executableArtifacts;
  if (executableArtifacts.length === 0) throw new Error("The NSIS build produced no executable installer to verify.");

  const artifacts = new Set(artifactPaths.map((artifactPath) => path.resolve(artifactPath)));
  const missingBlockMaps = executableArtifacts.filter((artifactPath) => !artifacts.has(path.resolve(`${artifactPath}.blockmap`)));
  if (missingBlockMaps.length > 0) {
    throw new Error(`The NSIS build produced no block map for differential updates: ${missingBlockMaps.map((artifactPath) => path.basename(artifactPath)).join(", ")}.`);
  }
  if (!artifactPaths.some((artifactPath) => path.basename(artifactPath).toLowerCase() === "latest.yml")) {
    throw new Error("The NSIS build produced no latest.yml, so no update channel would be published.");
  }
  return executableArtifacts;
}

module.exports = async function verifyWindowsArtifacts(buildResult) {
  try {
    const expectsNsis = [...buildResult.platformToTargets.values()].some((targets) => targets.has("nsis"));
    const executableArtifacts = assertPublishableUpdateArtifacts(buildResult.artifactPaths, expectsNsis);
    const expectedPublisher = readConfiguredPinnedPublisher();
    if (process.platform !== "win32") throw new Error("Production Windows signatures must be verified on a Windows builder.");

    for (const artifactPath of executableArtifacts) await verifyAuthenticodePath(artifactPath, expectedPublisher, true);
    return [];
  } finally {
    resetReleaseGate();
  }
};

module.exports.assertPublishableUpdateArtifacts = assertPublishableUpdateArtifacts;
