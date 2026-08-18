const path = require("node:path");

const releaseDirectory = path.resolve(__dirname, "..", "..", "release-desktop");
let authorizedArtifactPath = null;

function resetReleaseGate() {
  authorizedArtifactPath = null;
}

function markReleaseGatePassed(context) {
  resetReleaseGate();
  const version = context?.packager?.appInfo?.version;
  if (typeof version !== "string" || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.test(version)) {
    throw new Error("Desktop release gate cannot authorize an artifact without the effective semantic version.");
  }
  authorizedArtifactPath = normalizeArtifactPath(path.join(releaseDirectory, `NN-Browser-Setup-${version}.exe`));
}

function assertReleaseGatePassed(event) {
  const expectedArtifactPath = authorizedArtifactPath;
  resetReleaseGate();
  if (!expectedArtifactPath) throw new Error("Desktop artifact creation was blocked because beforePack release verification did not complete.");
  if (typeof event?.file !== "string" || normalizeArtifactPath(event.file) !== expectedArtifactPath) {
    throw new Error(`Desktop artifact creation was blocked because the release gate authorized only ${expectedArtifactPath}.`);
  }
}

function normalizeArtifactPath(value) {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

module.exports = { resetReleaseGate, markReleaseGatePassed, assertReleaseGatePassed };
