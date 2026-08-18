import { mkdtemp, rm, stat } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { register } from "tsx/esm/api";

const count = Math.max(1, Number.parseInt(process.argv[2] ?? "100000", 10));
const descriptionBytes = Math.max(0, Number.parseInt(process.argv[3] ?? "0", 10));
const companyCount = Math.max(1, Math.min(count, Number.parseInt(process.argv[4] ?? "1000", 10)));
const exportArchive = process.argv[5] !== "--skip-export";
const temporary = await mkdtemp(join(tmpdir(), "nn-crm-storage-benchmark-"));

// Diagnostic runs under Node. Production still uses Electron safeStorage; this stand-in seals only the disposable random test key.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "electron") return {
      url: "data:text/javascript,import%20%7BBuffer%7D%20from%20%22node%3Abuffer%22%3Bexport%20const%20safeStorage%3D%7BisAsyncEncryptionAvailable%3Aasync()%3D%3Etrue%2CencryptStringAsync%3Aasync(v)%3D%3EBuffer.from(v)%2CdecryptStringAsync%3Aasync(v)%3D%3E(%7Bresult%3ABuffer.from(v).toString(%22utf8%22)%2CshouldReEncrypt%3Afalse%7D)%7D%3B",
      shortCircuit: true,
    };
    return nextResolve(specifier, context);
  },
});

try {
  register();
  const { CandidateCrmStore } = await import("../../electron/candidateCrmStore.ts");
  const { writeCandidateCrmPersonalArchive } = await import("../../electron/candidateCrmExport.ts");
  console.error("benchmark: store loaded");
  const directory = join(temporary, "candidate-crm");
  const store = new CandidateCrmStore(directory);
  const observedAt = "2026-07-18T12:00:00.000Z";
  const subject = `hh_subject_v2_${"a".repeat(64)}`;
  const descriptionText = descriptionBytes ? "Данные вакансии. ".repeat(Math.ceil(descriptionBytes / 30)).slice(0, descriptionBytes) : "";
  let entities = Array.from({ length: count }, (_, index) => ({
    entityKey: `hh-1:vacancy_evaluation:${subject}:${index}`,
    entityType: "vacancy_evaluation",
    accountSpaceId: "hh-1",
    observedAt: new Date(Date.parse(observedAt) + index).toISOString(),
    payload: {
      vacancyId: String(index), hhSubjectKey: subject, recordedAt: new Date(Date.parse(observedAt) + index).toISOString(),
      vacancyFingerprint: `hh_role_v1:id:${index}\0role ${index}`,
      route: "ROUTE_BAD", terminalKind: "route_bad", reasonCode: "route_bad",
      vacancySnapshot: { vacancyId: String(index), title: `Role ${index}`, company: `Company ${index % companyCount}`, employerId: String(index % companyCount), descriptionText },
    },
  }));
  const rawBytes = entities.reduce((sum, entity) => sum + Buffer.byteLength(JSON.stringify(entity)), 0);
  let started = performance.now();
  console.error("benchmark: write start");
  await store.upsertEntities(entities);
  const writeMs = performance.now() - started;
  entities = [];
  console.error(`benchmark: write done ${Math.round(writeMs)}ms`);
  store.close();
  const databasePath = join(directory, "candidate-crm.v2.sqlite3");
  const databaseBytes = (await stat(databasePath)).size;
  const inspection = new DatabaseSync(databasePath, { readOnly: true });
  const objectBytes = Object.fromEntries((inspection.prepare("SELECT name, SUM(pgsize) AS bytes FROM dbstat GROUP BY name ORDER BY bytes DESC").all())
    .map((row) => [String(row.name), Number(row.bytes)]));
  let aggregateStartedAt = performance.now();
  const windowCompanyRows = inspection.prepare(`SELECT key_hash FROM (
    SELECT key_hash,account_space_hash,company_hash,event_at,
      ROW_NUMBER() OVER (PARTITION BY account_space_hash,company_hash ORDER BY event_at DESC,key_hash DESC) AS group_rank
    FROM entities WHERE entity_type='vacancy_evaluation' AND company_hash IS NOT NULL
  ) WHERE group_rank=1`).all();
  const windowCompanyAggregateMs = performance.now() - aggregateStartedAt;
  aggregateStartedAt = performance.now();
  const groupedCompanyRows = inspection.prepare(`WITH grouped AS (
    SELECT account_space_hash,company_hash,COUNT(*) AS group_count,MAX(event_at) AS max_event
    FROM entities WHERE entity_type='vacancy_evaluation' AND company_hash IS NOT NULL
    GROUP BY account_space_hash,company_hash
  ) SELECT entity.key_hash FROM grouped
    JOIN entities AS entity ON entity.entity_type='vacancy_evaluation'
      AND entity.account_space_hash=grouped.account_space_hash AND entity.company_hash=grouped.company_hash
      AND entity.event_at=grouped.max_event
    WHERE entity.key_hash=(SELECT MAX(tie.key_hash) FROM entities AS tie
      WHERE tie.entity_type='vacancy_evaluation' AND tie.account_space_hash=grouped.account_space_hash
        AND tie.company_hash=grouped.company_hash AND tie.event_at=grouped.max_event)`).all();
  const groupedCompanyAggregateMs = performance.now() - aggregateStartedAt;
  inspection.close();

  const reader = new CandidateCrmStore(directory);
  started = performance.now();
  console.error("benchmark: page start");
  const page = await reader.readTimelinePage({ entityType: "vacancy_evaluation", accountSpaceIds: new Set(["hh-1"]), direction: "desc", limit: 250 });
  const firstPageMs = performance.now() - started;
  started = performance.now();
  const nextPage = page.nextCursor
    ? await reader.readTimelinePage({ entityType: "vacancy_evaluation", accountSpaceIds: new Set(["hh-1"]), direction: "desc", limit: 250, after: page.nextCursor })
    : { entities: [], nextCursor: null };
  const nextPageMs = performance.now() - started;
  started = performance.now();
  console.error(`benchmark: page done ${Math.round(firstPageMs)}ms + ${Math.round(nextPageMs)}ms warm; candidate lookup start`);
  const exactIds = Array.from({ length: Math.min(250, count) }, (_, index) => String(count - index - 1));
  const fingerprintIds = Array.from({ length: Math.min(250, Math.max(0, count - exactIds.length)) }, (_, index) => index);
  const candidateRows = await reader.readVacancyEvaluationsForCandidates(
    "hh-1",
    subject,
    exactIds,
    fingerprintIds.map((index) => `hh_role_v1:id:${index}\0role ${index}`),
  );
  const candidateLookupMs = performance.now() - started;
  started = performance.now();
  console.error(`benchmark: candidate lookup done ${Math.round(candidateLookupMs)}ms; snapshot start`);
  const snapshot = await reader.readSnapshot("2026-07-18T12:30:00.000Z", new Set(["hh-1"]));
  const snapshotMs = performance.now() - started;
  const snapshotBytes = Buffer.byteLength(JSON.stringify(snapshot));
  started = performance.now();
  await reader.readSnapshot("2026-07-18T12:31:00.000Z", new Set(["hh-1"]));
  const warmSnapshotMs = performance.now() - started;
  started = performance.now();
  const companyPage = await reader.readVacancyEvaluationCompanyPage({ limit: 250 }, new Set(["hh-1"]));
  const companyPageMs = performance.now() - started;
  console.error(`benchmark: snapshot done ${Math.round(snapshotMs)}ms`);
  let exportMs = null;
  let exportRssDelta = null;
  let exportBytes = null;
  if (exportArchive) {
    const archivePath = join(temporary, "personal-archive.json");
    const exportRssBefore = process.memoryUsage().rss;
    started = performance.now();
    await writeCandidateCrmPersonalArchive(archivePath, { crm: snapshot }, reader.exportEntityPages(), "2026-07-18T12:30:00.000Z");
    exportMs = Math.round(performance.now() - started);
    exportRssDelta = process.memoryUsage().rss - exportRssBefore;
    exportBytes = (await stat(archivePath)).size;
  }
  reader.close();

  console.log(JSON.stringify({ count, descriptionBytes, companyCount, rawBytes, databaseBytes, ratio: +(databaseBytes / rawBytes).toFixed(3), objectBytes, writeMs: Math.round(writeMs), windowCompanyAggregateMs: Math.round(windowCompanyAggregateMs), windowCompanyRows: windowCompanyRows.length, groupedCompanyAggregateMs: Math.round(groupedCompanyAggregateMs), groupedCompanyRows: groupedCompanyRows.length, newestPageMs: Math.round(firstPageMs), newestPageRows: page.entities.length, newestPageHasMore: page.nextCursor !== null, nextWarmPageMs: Math.round(nextPageMs), nextWarmPageRows: nextPage.entities.length, candidateLookupMs: Math.round(candidateLookupMs), candidateLookupRows: candidateRows.length, snapshotMs: Math.round(snapshotMs), warmSnapshotMs: Math.round(warmSnapshotMs), snapshotBytes, snapshotCompanies: snapshot.companies.length, snapshotEvaluationRows: snapshot.vacancyEvaluations.length, snapshotEvaluationTotal: snapshot.totals.evaluatedVacancies, snapshotHasMoreEvaluations: snapshot.vacancyEvaluationNextCursor !== null, companyPageMs: Math.round(companyPageMs), companyPageRows: companyPage.companies.length, companyPageTotal: companyPage.total, exportMs, exportBytes, exportRssDelta }));
} finally {
  await rm(temporary, { recursive: true, force: true });
}
