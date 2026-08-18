const path = require("node:path");
const { createDesktopBuilderConfig } = require("./scripts/release/createDesktopBuilderConfig.cjs");

const config = createDesktopBuilderConfig({ distribution: false });
const stagingOutput = process.env.NN_DESKTOP_STAGING_OUTPUT?.trim();
if (stagingOutput) {
  const projectRoot = __dirname;
  const stagingRoot = path.join(projectRoot, "release-staging");
  const output = path.resolve(stagingOutput);
  if (!output.startsWith(`${stagingRoot}${path.sep}`)) throw new Error("NN_DESKTOP_STAGING_OUTPUT must stay inside release-staging.");
  config.directories = { ...config.directories, output };
}

module.exports = config;
