import { copyFile, rm, stat } from "node:fs/promises";
import { copyFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { register } from "tsx/esm/api";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { brotliCompressSync, constants as zlibConstants } from "node:zlib";
import { app } from "electron";
import { createHash } from "node:crypto";

const sourceDirectory = process.env.NN_CRM_BENCHMARK_SOURCE ?? process.argv.at(-1);
if (!sourceDirectory) throw new Error("usage: electron candidateCrmLiveCopyBenchmark.mjs <candidate-crm-directory>");
const temporaryRoot = mkdtempSync(join(tmpdir(), "nn-crm-live-copy-"));
const diagnosticUserData = join(temporaryRoot, "user-data");
mkdirSync(diagnosticUserData, { recursive: true });
copyFileSync(join(dirname(sourceDirectory), "Local State"), join(diagnosticUserData, "Local State"));
app.setPath("userData", diagnosticUserData);

// Never open the user's source directory with CandidateCrmStore: startup can
// migrate and remove verified legacy files. Copy first, then exercise the exact
// production migration and encryption code only against the disposable copy.
async function main() {
  const copyDirectory = join(temporaryRoot, "candidate-crm");
  try {
    const { mkdir } = await import("node:fs/promises");
    await mkdir(copyDirectory, { recursive: true });
    for (const name of ["latest.v1.enc", "latest.v1.enc.bak"]) {
      await copyFile(join(sourceDirectory, name), join(copyDirectory, name)).catch((error) => {
        if (error?.code !== "ENOENT") throw error;
      });
    }
    register();
    const { CandidateCrmStore } = await import("../../electron/candidateCrmStore.ts");
    const startedAt = performance.now();
    const store = new CandidateCrmStore(copyDirectory);
    let entities;
    try {
      entities = await store.readEntities();
    } finally {
      store.close();
    }
    const migrationMs = performance.now() - startedAt;
    const rawJsonBytes = entities.reduce((sum, entity) => sum + Buffer.byteLength(JSON.stringify(entity), "utf8"), 0);
    const compressionTrials = Object.fromEntries([4, 6, 9].map((quality) => {
      const startedAt = performance.now();
      const bytes = entities.reduce((sum, entity) => {
        const raw = Buffer.from(JSON.stringify(entity), "utf8");
        if (raw.length < 1_024) return sum + raw.length;
        const compressed = brotliCompressSync(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: quality, [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.length } });
        return sum + Math.min(raw.length, compressed.length);
      }, 0);
      return [`q${quality}`, { bytes, milliseconds: Math.round(performance.now() - startedAt) }];
    }));
    const rawJsonBytesByType = Object.fromEntries([...Map.groupBy(entities, (entity) => entity.entityType)]
      .map(([entityType, rows]) => [entityType, rows.reduce((sum, entity) => sum + Buffer.byteLength(JSON.stringify(entity), "utf8"), 0)])
      .sort(([left], [right]) => left.localeCompare(right)));
    const counts = Object.fromEntries([...Map.groupBy(entities, (entity) => entity.entityType)]
      .map(([entityType, rows]) => [entityType, rows.length]).sort(([left], [right]) => left.localeCompare(right)));
    const payloadFields = Object.fromEntries([...Map.groupBy(entities, (entity) => entity.entityType)].map(([entityType, rows]) => {
      const fields = new Map();
      for (const entity of rows) {
        for (const [name, value] of Object.entries(entity.payload)) {
          const raw = Buffer.from(JSON.stringify(value), "utf8");
          const hash = createHash("sha256").update(raw).digest("hex");
          const field = fields.get(name) ?? { rows: 0, bytes: 0, values: new Map() };
          field.rows += 1;
          field.bytes += raw.length;
          if (!field.values.has(hash)) field.values.set(hash, raw.length);
          fields.set(name, field);
        }
      }
      return [entityType, Object.fromEntries([...fields]
        .map(([name, field]) => {
          const uniqueBytes = [...field.values.values()].reduce((sum, bytes) => sum + bytes, 0);
          return [name, { rows: field.rows, bytes: field.bytes, distinctValues: field.values.size, duplicateBytes: field.bytes - uniqueBytes }];
        })
        .filter(([, field]) => field.bytes >= 10_000)
        .sort(([, left], [, right]) => right.bytes - left.bytes))];
    }));
    const databasePath = join(copyDirectory, "candidate-crm.v2.sqlite3");
    const database = new DatabaseSync(databasePath);
    const pageSize = Number(database.prepare("PRAGMA page_size").get()?.page_size ?? 0);
    const pageCount = Number(database.prepare("PRAGMA page_count").get()?.page_count ?? 0);
    const freePages = Number(database.prepare("PRAGMA freelist_count").get()?.freelist_count ?? 0);
    const objects = Object.fromEntries((database.prepare("SELECT name,SUM(pgsize) AS bytes FROM dbstat GROUP BY name ORDER BY bytes DESC").all())
      .map((row) => [String(row.name), Number(row.bytes)]));
    const encryptedPayloadBytesByType = Object.fromEntries((database.prepare("SELECT entity_type,SUM(length(payload)) AS bytes FROM entities GROUP BY entity_type ORDER BY entity_type").all())
      .map((row) => [String(row.entity_type), Number(row.bytes)]));
    // The disposable measurement does not need WAL; switching it back releases
    // Windows' shared-memory handle so the temporary directory is removable.
    database.exec("PRAGMA journal_mode=DELETE");
    database.close();
    const databaseBytes = (await stat(databasePath)).size;

    const reader = new CandidateCrmStore(copyDirectory);
    const accountSpaceIds = new Set(entities.filter((entity) => entity.accountSpaceId !== "global").map((entity) => entity.accountSpaceId));
    const snapshotStartedAt = performance.now();
    const snapshot = await reader.readSnapshot(new Date().toISOString(), accountSpaceIds);
    const snapshotMs = performance.now() - snapshotStartedAt;
    const pageStartedAt = performance.now();
    const nextPage = snapshot.vacancyEvaluationNextCursor
      ? await reader.readTimelinePage({
        entityType: "vacancy_evaluation",
        accountSpaceIds,
        direction: "desc",
        limit: 250,
        after: { eventAt: snapshot.vacancyEvaluationNextCursor.evaluatedAt, entityKey: snapshot.vacancyEvaluationNextCursor.evaluationId },
      })
      : { entities: [], nextCursor: null };
    const nextPageMs = performance.now() - pageStartedAt;
    reader.close();

    console.log(JSON.stringify({
      source: basename(sourceDirectory),
      entityCount: entities.length,
      counts,
      rawJsonBytes,
      compressionTrials,
      rawJsonBytesByType,
      payloadFields,
      encryptedPayloadBytesByType,
      databaseBytes,
      bytesPerEntity: Math.round(databaseBytes / Math.max(1, entities.length)),
      migrationMs: Math.round(migrationMs),
      snapshotMs: Math.round(snapshotMs),
      snapshotEvaluationRows: snapshot.vacancyEvaluations.length,
      snapshotEvaluationTotal: snapshot.totals.evaluatedVacancies,
      nextEvaluationPageMs: Math.round(nextPageMs),
      nextEvaluationPageRows: nextPage.entities.length,
      pageSize,
      pageCount,
      freePages,
      objects,
    }));
  } finally {
    // Chromium can keep its disposable Local State handle until process exit.
    // Best-effort cleanup is sufficient; the source directory was never opened
    // by CandidateCrmStore and is therefore never a cleanup target.
    await rm(temporaryRoot, { recursive: true, force: true }).catch(() => undefined);
    app.quit();
  }
}

// Do not top-level-await app.whenReady(): Electron does not emit ready until
// main-module evaluation has completed, which would deadlock this diagnostic.
void app.whenReady().then(main).catch((error) => {
  console.error(error);
  app.exit(1);
});
