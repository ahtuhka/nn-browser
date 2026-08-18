import { buildFixtureCorpusManifest } from "./fixtureCorpusManifest";

const manifest = buildFixtureCorpusManifest();
console.log(JSON.stringify({
  smoke: "fixture_corpus_manifest",
  fixtureRoot: manifest.fixtureRoot,
  foldersScanned: manifest.foldersScanned,
  requiredFolders: manifest.requiredFolders,
  htmlFilesScanned: manifest.htmlFilesScanned,
  blockingRows: manifest.blockingRows,
  rows: manifest.rows.map((row) => ({
    folder: row.folder,
    required: row.required,
    domain: row.domain,
    proofSurface: row.proofSurface,
    expectedState: row.expectedState,
    source: row.source,
    freshness: row.freshness,
    htmlFileCount: row.htmlFileCount,
    actualClassifications: row.actualClassifications,
    acceptanceLinks: row.acceptanceLinks.map((link) => ({
      evidenceId: link.evidenceId,
      validationRuleId: link.validationRuleId,
      proofSurface: link.proofSurface,
    })),
    expectationStatus: row.expectationStatus,
    blockingReasons: row.blockingReasons,
  })),
}, null, 2));

if (manifest.blockingRows.length > 0) process.exitCode = 1;
