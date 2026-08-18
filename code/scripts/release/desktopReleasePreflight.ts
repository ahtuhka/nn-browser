import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parsePublicUpdateUrl } from "./publicUpdateUrl.cjs";
import { readConfiguredPinnedPublisher } from "./readPinnedPublisher.cjs";

const packageJson = JSON.parse(readFileSync(resolve("package.json"), "utf8")) as { version?: unknown };
const version = requiredString(packageJson.version, "package.version");
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) || version === "0.0.0") fail("Set a non-placeholder release version before building NN Browser.");

const updateUrl = parseUpdateUrl(requiredEnvironment("NN_UPDATE_URL"));
const publisherName = readPinnedPublisher();

const certificateLink = process.env.CSC_LINK ?? process.env.WIN_CSC_LINK;
const certificatePassword = process.env.CSC_KEY_PASSWORD ?? process.env.WIN_CSC_KEY_PASSWORD;
if (!certificateLink || !certificatePassword) fail("Configure CSC_LINK and CSC_KEY_PASSWORD (or their WIN_ variants) through CI secrets.");

console.log(JSON.stringify({
  ok: true,
  version,
  updateOrigin: updateUrl.origin,
  publisherName,
  signingCredentialsPresent: true,
}));

function parseUpdateUrl(value: string): URL {
  try {
    return parsePublicUpdateUrl(value);
  } catch (error) {
    return fail(error instanceof Error ? error.message : "NN_UPDATE_URL must be a valid HTTPS URL.");
  }
}

function readPinnedPublisher(): string {
  try {
    return readConfiguredPinnedPublisher();
  } catch (error) {
    return fail(error instanceof Error ? error.message : "The committed Windows publisher subject is invalid.");
  }
}

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  return value ? value : fail(`${name} is required for a production desktop release.`);
}

function requiredString(value: unknown, name: string): string {
  return typeof value === "string" && value ? value : fail(`${name} is required.`);
}

function fail(message: string): never {
  console.error(`[desktop release blocked] ${message}`);
  process.exit(1);
}
