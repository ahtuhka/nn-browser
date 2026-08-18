const path = require("node:path");
const { existsSync, mkdirSync, readdirSync, renameSync, rmSync, rmdirSync } = require("node:fs");
const { build } = require("electron-builder");

const projectRoot = path.resolve(__dirname, "..", "..");
const stagingRoot = path.join(projectRoot, "release-staging");
const buildId = `${Date.now()}-${process.pid}`;
const candidate = path.join(stagingRoot, `candidate-${buildId}`);
const rollback = path.join(stagingRoot, `rollback-${buildId}`);
const destination = path.join(projectRoot, "release-desktop");
const configPath = path.join(projectRoot, "electron-builder.dev.config.cjs");

async function packageDesktop() {
  mkdirSync(stagingRoot, { recursive: true });
  rmSync(candidate, { recursive: true, force: true });

  let previousMoved = false;
  const previousStagingOutput = process.env.NN_DESKTOP_STAGING_OUTPUT;
  try {
    process.env.NN_DESKTOP_STAGING_OUTPUT = candidate;
    await build({
      dir: true,
      config: configPath,
    });

    if (existsSync(destination)) {
      rmSync(rollback, { recursive: true, force: true });
      renameSync(destination, rollback);
      previousMoved = true;
    }
    renameSync(candidate, destination);
    if (previousMoved) rmSync(rollback, { recursive: true, force: true });
  } catch (error) {
    if (!existsSync(destination) && previousMoved && existsSync(rollback)) renameSync(rollback, destination);
    throw error;
  } finally {
    if (previousStagingOutput === undefined) delete process.env.NN_DESKTOP_STAGING_OUTPUT;
    else process.env.NN_DESKTOP_STAGING_OUTPUT = previousStagingOutput;
    rmSync(candidate, { recursive: true, force: true });
    if (existsSync(stagingRoot) && readdirSync(stagingRoot).length === 0) rmdirSync(stagingRoot);
  }
}

packageDesktop().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
