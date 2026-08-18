import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { parseHTML } from "linkedom";
import { resolveSavedFixtureRoot } from "../workspaceRoot";
import { buildFixtureCorpusManifest } from "./fixtureCorpusManifest";
import { captureHhPageSurfaceSnapshot } from "../../src/adapters/hh/page-recognition/live-dom/captureHhPageSurfaceSnapshot";
import { readHhSearchPageTypedObservation } from "../../src/adapters/hh/page-recognition/search/readHhSearchPage";
import { readHhResponseMatrix } from "../../src/adapters/hh/page-recognition/response/readHhResponseMatrix";

type Kind = "search" | "vacancy" | "response_surface" | "resume" | "login_captcha_blocker" | "unknown_hh_page";
const root = resolveSavedFixtureRoot();
if (!existsSync(root)) throw new Error(`fixtures root missing: ${root}. Set NN_FIXTURE_ROOT to saved fixture corpus root.`);

const manifest = buildFixtureCorpusManifest({ fixtureRoot: root });
const hhManifestRows = manifest.rows.filter((row) => row.domain === "hh");
const hhBlockingRows = hhManifestRows.filter((row) => row.blockingReasons.length > 0);
const files = walk(root);
const htmlPages = files.filter((file) => [".html", ".htm"].includes(extname(file).toLowerCase()) && !file.includes("_files"));
const hh = htmlPages.map((file) => ({ file, html: readFileSync(file, "utf8") })).filter((item) => isHhPage(item.html));
const rows = hh.map(({ file, html }) => classify(file, html));
const search = rows.filter((row) => row.kind === "search");
const parsed = search.filter((row) => row.searchParsed);
const drift = search.filter((row) => row.diagnostics.some((code) => code === "hydration_timeout" || code === "unknown_response_surface"));
const byKind = rows.reduce<Record<Kind, number>>((acc, row) => ({ ...acc, [row.kind]: (acc[row.kind] ?? 0) + 1 }), {} as Record<Kind, number>);
const response = rows.filter((row) => row.kind === "response_surface");
const responsePhases = response.reduce<Record<string, number>>((acc, row) => ({ ...acc, [row.responsePhase ?? "unknown"]: (acc[row.responsePhase ?? "unknown"] ?? 0) + 1 }), {});

const report = {
  fixtureRoot: root,
  totalFixtureFilesScanned: files.length,
  htmlSavedPagesScanned: htmlPages.length,
  totalHhFixturesFound: hh.length,
  totalSearchFixturesFound: search.length,
  searchFixturesParsedSuccessfully: parsed.length,
  searchFixturesWithParserDriftOrUnknownDiagnostics: drift.length,
  byKind,
  responseSurfacesRead: response.length,
  responsePhases,
  fixtureManifest: {
    requiredFolders: hhManifestRows.length,
    blockingRows: hhBlockingRows.map((row) => ({
      folder: row.folder,
      reasons: row.blockingReasons,
      expectedState: row.expectedState,
      actualClassifications: row.actualClassifications,
      acceptanceLinks: row.acceptanceLinks.map((link) => link.evidenceId),
    })),
  },
  searchDiagnostics: search.map((row) => ({ file: row.file.replace(root, ""), parsed: row.searchParsed, diagnostics: row.diagnostics })),
};

console.log(JSON.stringify(report, null, 2));
if (files.length === 0 || hh.length < 60 || search.length === 0 || parsed.length === 0) process.exitCode = 1;
if (hhBlockingRows.length > 0) process.exitCode = 1;

function classify(file: string, html: string) {
  const { document } = parseHTML(html);
  const surface = captureHhPageSurfaceSnapshot(document);
  const kind: Kind =
    surface.pageKind === "search" ? "search" :
    surface.pageKind === "response_form" ? "response_surface" :
    surface.pageKind === "resume_inventory" ? "resume" :
    surface.pageKind === "captcha" || surface.pageKind === "global_login" ? "login_captcha_blocker" :
    surface.pageKind.includes("vacancy") || surface.pageKind === "already_applied_or_chat" || surface.pageKind === "archived_deleted_unavailable" ? "vacancy" :
    "unknown_hh_page";
  const observation = kind === "search" ? readHhSearchPageTypedObservation(document, { evidenceRef: file, observedAt: "2026-01-01T00:00:00.000Z" }).observation : null;
  const response = kind === "response_surface" ? readHhResponseMatrix(document, { observedAt: "2026-01-01T00:00:00.000Z" }) : null;
  return { file, kind, searchParsed: Boolean(observation && (observation.previewRecords.length > 0 || observation.reliableEmpty)), responsePhase: response?.observation.phase ?? null, diagnostics: observation?.diagnostics ?? response?.observation.diagnostics ?? [] };
}

function isHhPage(html: string): boolean {
  return /\bhh\.ru\b|data-qa="vacancy|data-qa="serp|account-captcha|HeadHunter/i.test(html);
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}
