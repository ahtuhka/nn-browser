import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { register } from "tsx/esm/api";

const count = Math.max(1, Number.parseInt(process.argv[2] ?? "100000", 10));
const temporaryRoot = await mkdtemp(join(tmpdir(), "nn-crm-timeline-benchmark-"));

try {
  register();
  const { CandidateCrmSituationStore } = await import("../../electron/candidateCrmSituationStore.ts");
  const path = join(temporaryRoot, "situation.sqlite");
  const store = new CandidateCrmSituationStore(path);
  const startMs = Date.parse("2020-01-01T00:00:00.000Z");
  const subjectKey = `hh_subject_v2_${"a".repeat(64)}`;
  const batchSize = 5_000;
  const writeStarted = performance.now();
  for (let offset = 0; offset < count; offset += batchSize) {
    const batchCount = Math.min(batchSize, count - offset);
    const entities = Array.from({ length: batchCount }, (_, localIndex) => {
      const index = offset + localIndex;
      const occurredAt = new Date(startMs + index * 60_000).toISOString();
      return {
        entityKey: `hh-1:resume_view:${index}`,
        entityType: "resume_view",
        accountSpaceId: "hh-1",
        observedAt: occurredAt,
        payload: {
          resumeHash: `resume-${index % 5}`,
          date: occurredAt,
          view: { employerId: String(index % 10_000), employerName: `Company ${index % 10_000}`, count: 1 },
        },
      };
    });
    const finishedAt = entities.at(-1).observedAt;
    store.ingestCrmRun(entities, {
      event: "candidate_crm_collection_completed",
      runId: `benchmark-${offset}`,
      startedAt: entities[0].observedAt,
      finishedAt,
      lookbackDays: 14,
      collectionKind: "activity",
      accountCount: 1,
      observedEntities: entities.length,
      status: "completed",
      errors: [],
    }, new Map([["hh-1", subjectKey]]));
  }
  const writeMs = performance.now() - writeStarted;
  store.close();
  const databaseBytes = (await stat(path)).size;

  const reader = new CandidateCrmSituationStore(path);
  const query = { from: "2020-01-01T00:00:00.000Z", to: "2021-01-01T00:00:00.000Z", limit: 500 };
  let started = performance.now();
  const first = reader.readResumeViewTimeline(query, new Set([subjectKey]));
  const firstPageMs = performance.now() - started;
  let page = first;
  let pageCount = 1;
  let rowCount = first.rows.length;
  let slowestPageMs = firstPageMs;
  started = performance.now();
  while (page.nextCursor) {
    const pageStarted = performance.now();
    page = reader.readResumeViewTimeline({ ...query, after: page.nextCursor }, new Set([subjectKey]));
    slowestPageMs = Math.max(slowestPageMs, performance.now() - pageStarted);
    pageCount += 1;
    rowCount += page.rows.length;
  }
  const remainingPagesMs = performance.now() - started;
  const analyticsRssBefore = process.memoryUsage().rss;
  started = performance.now();
  const analytics = reader.readAnalytics({
    range: { kind: "custom", from: query.from, to: query.to },
    salaryScope: "good",
    timeZone: "UTC",
  }, { now: query.to, subjectKeys: new Set([subjectKey]) });
  const analyticsMs = performance.now() - started;
  const analyticsRssDelta = process.memoryUsage().rss - analyticsRssBefore;
  reader.close();

  console.log(JSON.stringify({
    count,
    databaseBytes,
    bytesPerFact: Math.round(databaseBytes / count),
    writeMs: Math.round(writeMs),
    firstPageMs: +firstPageMs.toFixed(2),
    firstPageRows: first.rows.length,
    pageCount,
    rowCount,
    remainingPagesMs: Math.round(remainingPagesMs),
    slowestPageMs: +slowestPageMs.toFixed(2),
    analyticsMs: +analyticsMs.toFixed(2),
    analyticsRssDelta,
    analyticsResumeViews: analytics.resumePerformance.reduce((sum, resume) => sum + resume.views, 0),
  }));
} finally {
  await rm(temporaryRoot, { recursive: true, force: true });
}
