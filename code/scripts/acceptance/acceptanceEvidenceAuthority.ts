import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import type { AcceptanceEvidenceRecord } from "../../src/runtime/acceptance/AcceptanceEvidenceRecord";
import { buildFixtureCorpusManifest } from "../smoke/fixtureCorpusManifest";
import { resolveSavedFixtureRoot } from "../workspaceRoot";

export type AcceptanceEvidenceAuthority = {
  appVersion: string;
  boundarySha256: string;
  fixtureManifestSha256: string;
  promptManifestSha256: string;
  sourceTreeSha256: string;
};

const cache = new Map<string, AcceptanceEvidenceAuthority>();

export function currentAcceptanceEvidenceAuthority(productRoot = process.cwd()): AcceptanceEvidenceAuthority {
  const root = resolve(productRoot);
  const cached = cache.get(root);
  if (cached) return cached;
  const workspaceRoot = resolve(root, "..", "..");
  const packageJson = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as { version?: unknown };
  const fixtureManifest = buildFixtureCorpusManifest({ fixtureRoot: resolveSavedFixtureRoot(), generatedAt: "authority" });
  const fixtureAuthority = fixtureManifest.rows.map((row) => ({
    folder: row.folder,
    required: row.required,
    domain: row.domain,
    descriptionPresent: row.descriptionPresent,
    expectedState: row.expectedState,
    htmlFileCount: row.htmlFileCount,
    pages: row.pages,
    acceptanceLinks: row.acceptanceLinks,
    expectationStatus: row.expectationStatus,
    blockingReasons: row.blockingReasons,
  }));
  const authority: AcceptanceEvidenceAuthority = {
    appVersion: typeof packageJson.version === "string" ? packageJson.version : "unknown",
    boundarySha256: hashPaths(root, [
      "src/adapters",
      "src/runtime",
      "src/prompts",
      "electron",
      "prompts",
      "scripts/smoke",
    ]),
    fixtureManifestSha256: sha256(JSON.stringify(fixtureAuthority)),
    promptManifestSha256: sha256(readFileSync(resolve(root, "src/prompts/approvedPromptAssetManifest.generated.ts"))),
    sourceTreeSha256: hashPaths(workspaceRoot, [
      "code/src",
      "code/electron",
      "code/scripts",
      "code/prompts",
      "code/package.json",
      "code/pnpm-lock.yaml",
      "code/scripts/release/releaseCapabilityFlags.ts",
      "code/vite.electron.main.config.ts",
      "code/vite.electron.host-smoke.config.ts",
      "code/vite.electron.preload.config.ts",
      "code/vite.electron.renderer.config.ts",
      "interface/src",
      "interface/external-surfaces",
      "interface/package.json",
    ]),
  };
  cache.set(root, authority);
  return authority;
}

export function attachCurrentEvidenceAuthority<T extends AcceptanceEvidenceRecord>(records: readonly T[], productRoot = process.cwd()): T[] {
  const authority = currentAcceptanceEvidenceAuthority(productRoot);
  return records.map((record) => ({ ...record, ...authority }));
}

export function evidenceAuthorityMatches(value: Record<string, unknown>, expected: AcceptanceEvidenceAuthority, exactSourceTree: boolean): boolean {
  return value.appVersion === expected.appVersion
    && value.boundarySha256 === expected.boundarySha256
    && value.fixtureManifestSha256 === expected.fixtureManifestSha256
    && value.promptManifestSha256 === expected.promptManifestSha256
    && (!exactSourceTree || value.sourceTreeSha256 === expected.sourceTreeSha256);
}

function hashPaths(base: string, paths: readonly string[]): string {
  const hash = createHash("sha256");
  const files = paths.flatMap((path) => {
    const absolute = resolve(base, path);
    if (!existsSync(absolute)) return [];
    return statSync(absolute).isDirectory() ? walkFiles(absolute) : [absolute];
  }).sort((left, right) => relative(base, left).localeCompare(relative(base, right)));
  for (const file of files) {
    hash.update(relative(base, file).replaceAll("\\", "/"));
    hash.update("\0");
    hash.update(readFileSync(file));
    hash.update("\0");
  }
  return hash.digest("hex");
}

function walkFiles(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    if (["node_modules", "dist", "dist-electron", "coverage", "artifacts"].includes(entry.name)) return [];
    const path = resolve(root, entry.name);
    return entry.isDirectory() ? walkFiles(path) : [path];
  });
}

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}
