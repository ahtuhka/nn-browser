const path = require("node:path");
const { resetReleaseGate } = require("./desktopReleaseGateState.cjs");

const expectedFuses = {
  runAsNode: false,
  enableCookieEncryption: true,
  enableNodeOptionsEnvironmentVariable: false,
  enableNodeCliInspectArguments: false,
  enableEmbeddedAsarIntegrityValidation: true,
  onlyLoadAppFromAsar: true,
  loadBrowserProcessSpecificV8Snapshot: false,
  grantFileProtocolExtraPrivileges: false,
};

function createDesktopBuilderConfig(options) {
  const distribution = options.distribution === true;
  resetReleaseGate();
  const config = {
    appId: "com.nn.browser",
    productName: "NN Browser",
    asar: true,
    asarUnpack: ["dist-electron/renderer/assets/mascot/**/*"],
    electronFuses: expectedFuses,
    afterPack: path.join(__dirname, "applyElectronFuses.cjs"),
    forceCodeSigning: distribution,
    directories: { output: "release-desktop" },
    files: ["dist-electron/**/*", "package.json"],
    win: {
      target: ["nsis"],
      artifactName: "NN-Browser-Setup-${version}.${ext}",
      icon: path.join(__dirname, "..", "..", "build", "icon.png"),
      verifyUpdateCodeSignature: true,
      signtoolOptions: {
        publisherName: distribution ? [options.publisherName] : undefined,
        signingHashAlgorithms: ["sha256"],
      },
    },
    nsis: {
      oneClick: true,
      perMachine: false,
      allowToChangeInstallationDirectory: false,
      deleteAppDataOnUninstall: false,
    },
  };

  if (!distribution) {
    config.artifactBuildStarted = path.join(__dirname, "rejectDesktopDevArtifacts.cjs");
    config.afterAllArtifactBuild = path.join(__dirname, "rejectDesktopDevArtifacts.cjs");
    return config;
  }

  config.beforePack = path.join(__dirname, "runDesktopReleaseGate.cjs");
  config.artifactBuildStarted = path.join(__dirname, "assertDesktopReleaseGate.cjs");
  config.afterSign = path.join(__dirname, "verifyWindowsPublisher.cjs");
  config.afterAllArtifactBuild = path.join(__dirname, "verifyWindowsArtifacts.cjs");
  config.publish = [{ provider: "generic", url: options.updateUrl, channel: "latest" }];
  return config;
}

module.exports = { createDesktopBuilderConfig, expectedFuses };
