import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  CandidateCrmFunnelMode,
  CandidateCrmFunnelStageId,
  CandidateCrmFunnelStageQuery,
  CandidateCrmFitContractTimeline,
  CandidateCrmMarketCapsuleAnalytics,
  CandidateCrmMarketCapsuleQuery,
  CandidateCrmMarketCheckStat,
  CandidateCrmMarketNumberBand,
  CandidateCrmResumeViewTimelinePage,
  CandidateCrmResumeViewTimelineQuery,
  CandidateCrmSituationAnalytics,
  CandidateCrmSituationQuery,
  CandidateCrmSituationTimeline,
  CandidateCrmSituationTimelineQuery,
} from "../src/domain/candidate-crm/CandidateCrmSituationAnalytics";
import { STAGE1_DIAGNOSTICS, type Stage1Diagnostic, type Stage1RouteFitCapsule } from "../src/domain/ai/RouteOutcome";
import { classifyCandidateCrmReplyAutonomyDisposition } from "../src/domain/candidate-crm/classifyCandidateCrmAutopilotRisk";
import { candidateCrmMessageHasExternalLink } from "../src/domain/candidate-crm/detectCandidateCrmExternalLink";
import { parseVacancySalary } from "../src/domain/candidate-crm/parseVacancySalary";
import type { RuntimeState } from "../src/runtime/state/RuntimeState";
import type { CandidateCrmEntityInput, CandidateCrmRunSummary } from "./candidateCrmStore";
import {
  FIT_CONTRACT_MEASUREMENTS,
  FIT_CONTRACT_VERDICTS,
  fitContractMeasurementOf,
  fitContractTemplate,
  isFitContractSlug,
  type FitContractMeasurement,
  type FitContractRevision,
} from "../src/domain/fit-contract/FitContract";

const SCHEMA_VERSION = 15;
const DAY_MS = 86_400_000;
const MAX_RANGE_MS = 20 * 365 * DAY_MS;
export const CANDIDATE_CRM_MARKET_THRESHOLDS = Object.freeze({
  minPercentN: 8,
  minPercentileN: 8,
  minGapN: 5,
});
const PORTFOLIO_COVERAGE = 0.75;
const PORTFOLIO_LIMIT = 8;
const MIN_EMPLOYER_WEIGHT = 0.2;
const STAGE1_DIAGNOSTIC_SET = new Set<string>(STAGE1_DIAGNOSTICS);
const MARKET_BUY_TAGS = new Set(["TIME", "ROLE", "STANDBY", "UNITS", "WINS"]);
const MARKET_TRUST_TAGS = new Set(["OPEN", "VAGUE", "HYPE"]);
const MARKET_FORMAT_TAGS = new Set(["REMOTE", "HYBRID", "ONSITE", "FIELD", "CHOICE", "UNSTATED"]);
const MARKET_CHECK_COLUMNS = {
  remote: "check_remote",
  base_pay: "check_base_pay",
  no_pure_commission: "check_no_pure_commission",
  halal: "check_halal",
  leverage: "check_leverage",
  role_feasible: "check_role_feasible",
  workload: "check_workload",
} as const;
const STAGES: CandidateCrmFunnelStageId[] = ["taken_into_work", "eligible", "applied", "seen", "replied", "interest", "negotiations", "offer"];
const POSITIVE_STAGE_RANK = new Map(["unknown", "applied", "viewed", "screening", "human_contact", "interview", "offer", "hired"].map((stage, index) => [stage, index]));
const TERMINAL_STAGES = new Set(["rejected", "archived", "withdrawn"]);
// A provider negotiation in any of these stages proves the application exists on HH,
// even when this NN install never confirmed the submit locally (collect-only sessions,
// responses sent before the archive existed, or from another device).
const APPLIED_IMPLYING_STAGES = new Set(["unknown", "applied", "viewed", "screening", "human_contact", "interview", "offer", "hired", "rejected", "withdrawn", "archived"]);
const PROVIDER_RESPONSE_POLICY = "provider_observed";
const TIMELINE_BUCKET_MINUTES = [60, 180, 360, 720, 1440] as const;
const TIMELINE_MAX_BUCKETS = 400;

type CompanySignal = Omit<CandidateCrmSituationAnalytics["companyRanking"]["rows"][number], "rank"> & {
  weight: number;
  portfolioEligible: boolean;
  rankingEligible: boolean;
};

type ReadContext = {
  resumeLabels?: ReadonlyMap<string, string>;
  companies?: ReadonlyMap<string, { companyId: string; label: string }>;
  subjectKeys?: ReadonlySet<string>;
  now?: string;
};

export type CandidateCrmRuntimeArchiveBoundary = {
  endedAt: string;
  endReason: "browser_closed" | "browser_reopened" | "restarted_by_user";
};

export type CandidateCrmBackfillCheckpoint = {
  sourceRevision: number;
  scopeHash: string;
  updatedAt: string;
};

type SqlRow = Record<string, unknown>;
type SubjectScope = { clause: (column: string) => string; values: string[] };
type WeightedMarketRow = { row: SqlRow; weight: number };
type MarketArchetype = CandidateCrmMarketCapsuleAnalytics["portfolio"]["groups"][number];

export class CandidateCrmSituationStore {
  readonly #db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    if (path !== ":memory:" && existsSync(path)) {
      const version = probeSchemaVersionWithoutMutating(path);
      if (version > SCHEMA_VERSION) throw new Error("candidate_crm_situation_schema_newer_than_runtime");
    }
    this.#db = new DatabaseSync(path, { enableForeignKeyConstraints: true, defensive: true });
    try {
      this.#db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;");
      this.#migrate();
      this.#db.exec("PRAGMA optimize=0x10002");
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  close(): void { try { this.#db.exec("PRAGMA optimize"); } finally { this.#db.close(); } }

  ingestRuntimeState(state: RuntimeState, boundary?: CandidateCrmRuntimeArchiveBoundary): void {
    if (!runtimeStateHasArchiveEvidence(state)) return;
    const sessionKey = hashId(state.sessionId);
    const startedAt = sessionStartedAt(state);
    const observedUpdatedAt = latestTimestamp([
      startedAt,
      ...state.events.map((event) => event.occurredAt),
      ...state.hhVacancyTerminals.map((terminal) => terminal.recordedAt),
      state.marketIntelligenceState.report?.updatedAt,
      state.companionState.finalSessionReport.updatedAt,
    ]) ?? startedAt;
    const completedAt = [...state.events].reverse().find((event) => event.type === "SESSION_DONE")?.occurredAt
      ?? (state.sessionState === "done" || state.sessionState === "done_with_unresolved_items" ? observedUpdatedAt : null);
    const inferredTerminalEnd = completedAt
      ?? (state.sessionState === "restarted_by_user" || state.sessionState === "failed_with_unresolved_action" ? observedUpdatedAt : null);
    const endedAt = boundary ? canonicalTimestamp(boundary.endedAt) : inferredTerminalEnd;
    const endReason = boundary?.endReason
      ?? (state.sessionState === "done" || state.sessionState === "done_with_unresolved_items" ? "completed" : state.sessionState === "failed_with_unresolved_action" ? "failed_with_unresolved_action" : state.sessionState === "restarted_by_user" ? "restarted_by_user" : null);
    const updatedAt = latestTimestamp([observedUpdatedAt, endedAt]) ?? observedUpdatedAt;
    const queueCandidates = state.hhQueueCandidates ?? [];
    const terminals = state.hhVacancyTerminals;
    const responses = state.responseLedger.records;
    const marketReport = state.marketIntelligenceState.report;
    const hhSubjectHash = state.sessionSnapshot?.hhSubjectKey ? hashId(state.sessionSnapshot.hhSubjectKey) : null;
    const accountSpaceHash = hashId(state.sessionSnapshot?.hhSpaceId ?? "unknown");
    const vacancyOwnerKey = candidateVacancyOwnerKey(hhSubjectHash, accountSpaceHash);
    this.#transaction(() => {
      this.#db.prepare(`INSERT INTO autoapply_sessions (
        session_id, account_space_hash, hh_subject_hash, started_at, updated_at, completed_at, ended_at, end_reason, session_state, mode, response_policy,
        collected_count, evaluated_count, applied_count, route_good, route_meh, route_bad, market_report_ready, market_report_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET
        account_space_hash=excluded.account_space_hash, hh_subject_hash=COALESCE(excluded.hh_subject_hash, autoapply_sessions.hh_subject_hash), started_at=excluded.started_at, updated_at=excluded.updated_at,
        completed_at=COALESCE(excluded.completed_at, autoapply_sessions.completed_at), ended_at=COALESCE(excluded.ended_at, autoapply_sessions.ended_at),
        end_reason=COALESCE(excluded.end_reason, autoapply_sessions.end_reason), session_state=excluded.session_state, mode=excluded.mode,
        response_policy=excluded.response_policy, collected_count=excluded.collected_count,
        evaluated_count=excluded.evaluated_count, applied_count=excluded.applied_count,
        route_good=excluded.route_good, route_meh=excluded.route_meh, route_bad=excluded.route_bad,
        market_report_ready=excluded.market_report_ready, market_report_hash=excluded.market_report_hash`).run(
        sessionKey,
        accountSpaceHash,
        hhSubjectHash,
        startedAt,
        updatedAt,
        completedAt,
        endedAt,
        endReason,
        state.sessionState,
        state.mode,
        state.routeResponsePolicy,
        queueCandidates.length || state.queueFreeze?.queue.length || state.queue.length,
        terminals.filter((terminal) => terminal.route).length,
        responses.filter((record) => record.countsTowardRolling24h).length,
        terminals.filter((terminal) => terminal.route === "ROUTE_GOOD").length,
        terminals.filter((terminal) => terminal.route === "ROUTE_MEH").length,
        terminals.filter((terminal) => terminal.route === "ROUTE_BAD").length,
        marketReport?.status === "ready" ? 1 : 0,
        marketReport?.status === "ready" ? hashId([marketReport.marketDetailedAnalysis, marketReport.marketShortPreview, ...(marketReport.profileVsMarketRecommendations ?? [])].join("\n")) : null,
      );

      const candidates = queueCandidates.length ? queueCandidates : (state.queueFreeze?.queue ?? state.queue);
      for (const candidate of candidates) {
        const vacancyId = text(candidate.vacancyId);
        if (!vacancyId) continue;
        this.#upsertVacancy({
          sessionId: state.sessionId,
          ownerKey: vacancyOwnerKey,
          hhSubjectHash,
          responsePolicy: state.routeResponsePolicy,
          vacancyId,
          employerId: nullableText("employerId" in candidate ? candidate.employerId : null),
          collectedAt: state.queueFreeze?.frozenAt ?? startedAt,
        });
      }
      for (const terminal of terminals) {
        const salary = parseVacancySalary(terminal.fitCapsule?.salary ?? terminal.vacancySnapshot?.salary);
        const response = responses.find((record) => record.vacancyId === terminal.vacancyId && record.countsTowardRolling24h);
        this.#upsertVacancy({
          sessionId: state.sessionId,
          ownerKey: vacancyOwnerKey,
          hhSubjectHash,
          responsePolicy: state.routeResponsePolicy,
          vacancyId: terminal.vacancyId,
          employerId: terminal.vacancySnapshot?.employerId ?? null,
          collectedAt: state.queueFreeze?.frozenAt ?? startedAt,
          evaluatedAt: terminal.recordedAt,
          route: terminal.route ?? null,
          terminalKind: terminal.terminalKind,
          resumeKey: terminal.selectedResumeId ? hashId(terminal.selectedResumeId) : null,
          salaryRaw: terminal.fitCapsule?.salary ?? terminal.vacancySnapshot?.salary ?? null,
          salaryMinimum: salary?.monthlyMinimum ?? null,
          salaryMaximum: salary?.monthlyMaximum ?? null,
          salaryMidpoint: salary?.monthlyMidpoint ?? null,
          salaryCurrency: salary?.currency ?? null,
          salaryPeriod: salary?.period ?? null,
          salaryGross: salary?.gross === null || salary?.gross === undefined ? null : salary.gross ? 1 : 0,
          appliedAt: response?.submittedAt ?? (terminal.terminalKind === "sent_confirmed" || terminal.terminalKind === "sent_confirmed_without_letter" ? terminal.recordedAt : null),
        });
        const stage1 = terminal.stage1 ?? (terminal.route ? { route: terminal.route, fitCapsule: terminal.fitCapsule } : undefined);
        if (stage1) this.#upsertMarketCapsule(
          vacancyOwnerKey,
          terminal.vacancyId,
          terminal.recordedAt,
          terminal.vacancySnapshot?.employerId ?? null,
          stage1,
          state.sessionSnapshot?.fitContract?.contractRev ?? null,
        );
      }
    });
  }

  recordFitContractRevision(contract: FitContractRevision): void {
    /* Колонки закладываются здесь — в тот момент, когда человек подтвердил
       свои требования, и до того, как обработается первая вакансия. */
    const described = contract.checks.map((check) => ({ slug: check.slug, label: check.label, measurement: fitContractMeasurementOf(check) }));
    this.#ensureCheckColumns(described);
    this.#recordCheckNames(described, contract.confirmedAt);
    this.#db.prepare(`INSERT OR IGNORE INTO contract_revisions(rev,confirmed_at,source,slugs_json,kinds_json,checks_meta_json)
      VALUES(?,?,?,?,?,?)`).run(
      contract.contractRev,
      contract.confirmedAt,
      contract.source,
      JSON.stringify(contract.checks.map((check) => check.slug)),
      JSON.stringify(contract.checks.map((check) => check.kind)),
      /* Критерий не сохраняем: он нужен модели, а не дашборду, и это самая
         длинная и подробная часть контракта. В аналитический сайдкар попадает
         только то, без чего карточку не нарисовать. */
      JSON.stringify(contract.checks.map(({ slug, kind, measurement, label, bands, unit, phrase }) =>
        ({ slug, kind, measurement, label, bands, unit, phrase }))),
    );
  }

  syncMarketCapsuleMetadata(evaluations: readonly {
    accountSpaceId: string;
    vacancyId: string;
    employerId: string | null;
    stage1Diagnostics?: readonly Stage1Diagnostic[];
  }[]): void {
    const allowed = new Set<string>(STAGE1_DIAGNOSTICS);
    const update = this.#db.prepare(`UPDATE market_capsules SET
      employer_key=COALESCE(employer_key, ?), diagnostics=?
      WHERE vacancy_id=? AND EXISTS (
        SELECT 1 FROM vacancy_attempts v
        JOIN autoapply_sessions s ON s.session_id=v.session_id
        WHERE v.owner_key=market_capsules.owner_key AND v.vacancy_id=market_capsules.vacancy_id
          AND s.account_space_hash=?
      ) AND (diagnostics<>? OR (employer_key IS NULL AND ? IS NOT NULL))`);
    this.#transaction(() => {
      for (const evaluation of evaluations) {
        const vacancyId = nullableText(evaluation.vacancyId);
        const accountSpaceId = nullableText(evaluation.accountSpaceId);
        if (!vacancyId || !accountSpaceId) continue;
        const diagnostics = [...new Set((evaluation.stage1Diagnostics ?? []).filter((code) => allowed.has(code)))];
        const employerKey = evaluation.employerId ? hashId(evaluation.employerId) : null;
        const diagnosticsJson = JSON.stringify(diagnostics);
        update.run(
          employerKey,
          diagnosticsJson,
          hashId(vacancyId),
          hashId(accountSpaceId),
          diagnosticsJson,
          employerKey,
        );
      }
    });
  }

  ingestCrmRun(
    entities: readonly CandidateCrmEntityInput[],
    summary: Omit<CandidateCrmRunSummary, "changedEntities">,
    subjectKeys: ReadonlyMap<string, string> = new Map(),
  ): void {
    const negotiations = entities.filter((entity) => entity.entityType === "negotiation");
    const conversations = entities.filter((entity) => entity.entityType === "conversation");
    const links = buildCrmLinks(negotiations, conversations);
    const resumeHashesById = buildResumeHashesById(conversations);
    const runSubjectHashes = [...new Set(subjectKeys.values())].map(hashId);
    const runSubjectHash = runSubjectHashes.length === 1 ? runSubjectHashes[0]! : null;
    this.#transaction(() => {
      const runKey = hashId(summary.runId);
      this.#db.prepare(`INSERT INTO crm_collection_runs (run_id, hh_subject_hash, started_at, finished_at, status, collection_kind, observed_count)
        VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(run_id) DO UPDATE SET hh_subject_hash=COALESCE(excluded.hh_subject_hash, crm_collection_runs.hh_subject_hash),
        finished_at=excluded.finished_at, status=excluded.status, collection_kind=excluded.collection_kind, observed_count=excluded.observed_count`).run(
        runKey, runSubjectHash, summary.startedAt, summary.finishedAt, summary.status, summary.collectionKind, summary.observedEntities,
      );
      const runSpaces = new Set(entities.map((entity) => entity.accountSpaceId));
      for (const accountSpaceId of runSpaces) this.#db.prepare("INSERT OR IGNORE INTO crm_run_spaces (run_id, account_space_hash) VALUES (?, ?)").run(runKey, hashId(accountSpaceId));
      // Negotiations run first: they seed provider-observed applied_at, which the
      // message-driven contact advance depends on within the same run.
      for (const entity of negotiations) {
        const subjectHash = subjectKeys.get(entity.accountSpaceId) ? hashId(subjectKeys.get(entity.accountSpaceId)!) : null;
        this.#ingestOpportunityStage(entity, summary.finishedAt, subjectHash, resumeHashesById);
      }
      this.#ingestChatApplications(entities, links, subjectKeys, resumeHashesById);
      this.#ingestResumeViewSnapshots(entities, subjectKeys);
      for (const entity of entities) {
        const subjectHash = subjectKeys.get(entity.accountSpaceId) ? hashId(subjectKeys.get(entity.accountSpaceId)!) : null;
        if (entity.entityType === "message") this.#ingestMessage(entity, links, subjectHash);
        if (entity.entityType === "opportunity_stage_evidence") this.#ingestOpportunityStageEvidence(entity, subjectHash);
      }
      this.#reconcileMessageSignals();
    });
  }

  backfillCrmEntities(entities: readonly CandidateCrmEntityInput[], subjectKeys: ReadonlyMap<string, string>): void {
    const negotiations = entities.filter((entity) => entity.entityType === "negotiation");
    const conversations = entities.filter((entity) => entity.entityType === "conversation");
    const links = buildCrmLinks(negotiations, conversations);
    const resumeHashesById = buildResumeHashesById(conversations);
    this.#transaction(() => {
      for (const entity of negotiations) {
        const subjectHash = subjectKeys.get(entity.accountSpaceId) ? hashId(subjectKeys.get(entity.accountSpaceId)!) : null;
        this.#ingestOpportunityStage(entity, entity.observedAt, subjectHash, resumeHashesById);
      }
      this.#ingestChatApplications(entities, links, subjectKeys, resumeHashesById);
      this.#ingestResumeViewSnapshots(entities, subjectKeys);
      for (const entity of entities) {
        const subjectHash = subjectKeys.get(entity.accountSpaceId) ? hashId(subjectKeys.get(entity.accountSpaceId)!) : null;
        if (entity.entityType === "message") this.#ingestMessage(entity, links, subjectHash);
        if (entity.entityType === "opportunity_stage_evidence") this.#ingestOpportunityStageEvidence(entity, subjectHash);
      }
      this.#reconcileMessageSignals();
    });
  }

  readCrmBackfillCheckpoint(): CandidateCrmBackfillCheckpoint | null {
    const row = this.#db.prepare(`SELECT source_revision,scope_hash,updated_at FROM derived_backfill_checkpoints
      WHERE source='candidate_crm_entities_v1'`).get() as SqlRow | undefined;
    if (!row) return null;
    const sourceRevision = Number(row.source_revision);
    const scopeHash = String(row.scope_hash);
    if (!Number.isSafeInteger(sourceRevision) || sourceRevision < 0 || !/^[a-f0-9]{64}$/u.test(scopeHash)) {
      throw new Error("candidate_crm_situation_checkpoint_invalid");
    }
    return { sourceRevision, scopeHash, updatedAt: canonicalTimestamp(String(row.updated_at)) };
  }

  writeCrmBackfillCheckpoint(checkpoint: CandidateCrmBackfillCheckpoint): void {
    if (!Number.isSafeInteger(checkpoint.sourceRevision) || checkpoint.sourceRevision < 0 || !/^[a-f0-9]{64}$/u.test(checkpoint.scopeHash)) {
      throw new Error("candidate_crm_situation_checkpoint_invalid");
    }
    const updatedAt = canonicalTimestamp(checkpoint.updatedAt);
    this.#transaction(() => {
      this.#db.prepare(`INSERT INTO derived_backfill_checkpoints(source,source_revision,scope_hash,updated_at)
        VALUES('candidate_crm_entities_v1',?,?,?)
        ON CONFLICT(source) DO UPDATE SET source_revision=excluded.source_revision,scope_hash=excluded.scope_hash,updated_at=excluded.updated_at`)
        .run(checkpoint.sourceRevision, checkpoint.scopeHash, updatedAt);
    });
  }

  deleteAccountSpace(accountSpaceId: string): void {
    const accountHash = hashId(accountSpaceId);
    this.#transaction(() => {
      for (const table of ["resume_view_facts", "message_facts", "opportunity_stage_events", "opportunity_latest_stage", "opportunity_stage_evidence"]) {
        this.#db.prepare(`DELETE FROM ${table} WHERE account_space_hash = ?`).run(accountHash);
      }
      // Provider-observed rows without a subject are owned by the deleted space alone.
      this.#db.prepare("DELETE FROM vacancy_attempts WHERE session_id IS NULL AND owner_key = ?").run(`space:${accountHash}`);
      const sessions = this.#db.prepare("SELECT session_id, hh_subject_hash FROM autoapply_sessions WHERE account_space_hash = ?").all(accountHash) as SqlRow[];
      for (const row of sessions) {
        const subjectHash = nullableText(row.hh_subject_hash);
        const replacement = subjectHash ? this.#db.prepare(`SELECT session_id FROM autoapply_sessions
          WHERE account_space_hash<>? AND hh_subject_hash=? ORDER BY updated_at DESC LIMIT 1`).get(accountHash, subjectHash) as SqlRow | undefined : undefined;
        if (replacement) this.#db.prepare("UPDATE vacancy_attempts SET session_id=? WHERE session_id=?").run(String(replacement.session_id), String(row.session_id));
        this.#db.prepare("DELETE FROM autoapply_sessions WHERE session_id = ?").run(String(row.session_id));
      }
      this.#db.prepare("DELETE FROM crm_run_spaces WHERE account_space_hash = ?").run(accountHash);
      this.#db.exec("DELETE FROM crm_collection_runs WHERE NOT EXISTS (SELECT 1 FROM crm_run_spaces WHERE crm_run_spaces.run_id=crm_collection_runs.run_id)");
    });
  }

  readResumeViewTimeline(
    query: CandidateCrmResumeViewTimelineQuery,
    subjectKeys?: ReadonlySet<string>,
  ): CandidateCrmResumeViewTimelinePage {
    const from = canonicalTimestamp(query.from);
    const to = canonicalTimestamp(query.to);
    if (Date.parse(to) <= Date.parse(from) || Date.parse(to) - Date.parse(from) > MAX_RANGE_MS) {
      throw new Error("candidate_crm_situation_range_invalid");
    }
    const limit = boundedInteger(query.limit, 1, 5_000, 500);
    const subjectScope = subjectScopeSql(subjectKeys);
    const clauses = ["occurred_at>=?", "occurred_at<?"];
    const parameters: Array<string | number> = [from, to];
    if (query.after) {
      const afterAt = canonicalTimestamp(query.after.occurredAt);
      if (!isPseudonymousId(query.after.eventKey)) throw new Error("candidate_crm_situation_cursor_invalid");
      clauses.push("(occurred_at>? OR (occurred_at=? AND event_key>?))");
      parameters.push(afterAt, afterAt, query.after.eventKey);
    }
    parameters.push(...subjectScope.values, limit + 1);

    // Keyset pagination keeps the cost proportional to one visible page. OFFSET would
    // make page 2,000 walk past every older event again on exactly the weak machines
    // this local database must support. event_key is the deterministic tie-breaker.
    const fetched = this.#db.prepare(`SELECT event_key, resume_key, employer_id, company_key, occurred_at, view_count, approximate
      FROM resume_view_facts
      WHERE ${clauses.join(" AND ")} ${subjectScope.clause("hh_subject_hash")}
      ORDER BY occurred_at, event_key
      LIMIT ?`).all(...parameters) as SqlRow[];
    const hasMore = fetched.length > limit;
    const pageRows = fetched.slice(0, limit);
    const last = pageRows.at(-1);
    return {
      rows: pageRows.map((row) => ({
        occurredAt: String(row.occurred_at),
        viewCount: Number(row.view_count),
        approximate: Number(row.approximate) === 1,
        resumeKey: String(row.resume_key),
        companyKey: String(row.company_key),
        employerId: nullableText(row.employer_id),
      })),
      nextCursor: hasMore && last ? { occurredAt: String(last.occurred_at), eventKey: String(last.event_key) } : null,
    };
  }

  readAnalytics(query: CandidateCrmSituationQuery, context: ReadContext = {}): CandidateCrmSituationAnalytics {
    const generatedAt = canonicalTimestamp(context.now ?? new Date().toISOString());
    const subjectScope = subjectScopeSql(context.subjectKeys);
    const coverage = this.#coverage(subjectScope);
    const range = resolveRange(query.range, coverage.startedAt, generatedAt);
    const funnelMode: CandidateCrmFunnelMode = query.funnelMode ?? "cohort";
    const currentCounts = this.#funnelCounts(range.from, range.to, range.to, subjectScope, funnelMode);
    const previousCounts = this.#funnelCounts(range.comparisonFrom, range.comparisonTo, range.comparisonTo, subjectScope, funnelMode);
    const unknownCounts = this.#funnelUnknownCounts(range.from, range.to, range.to, subjectScope);
    const stages = STAGES.map((stage, index) => ({
      stage,
      count: currentCounts[stage],
      previousCount: previousCounts[stage],
      conversionFromPrevious: index === 0 ? null : ratio(currentCounts[stage], currentCounts[STAGES[index - 1]!]),
      changeVsPreviousPeriod: relativeChange(currentCounts[stage], previousCounts[stage]),
      unknownCount: unknownCounts[stage],
    }));
    const biggestLoss = biggestFunnelLoss(stages);
    const outcomes = this.#funnelOutcomes(range.from, range.to, range.to, subjectScope);
    const routeDistribution = this.#funnelRouteDistribution(range.from, range.to, subjectScope);
    const messageDistribution = this.#funnelMessageDistribution(range.from, range.to, subjectScope);
    const salary = this.#salaryProjection(range.from, range.to, query.salaryScope, subjectScope);
    const routeTrend = this.#routeTrend(range.from, range.to, query.timeZone, subjectScope);
    const { rows: resumePerformance, unmapped: unmappedResumeOutcomes } = this.#resumePerformance(range.from, range.to, context.resumeLabels, subjectScope);
    const activityPatterns = this.#activityPatterns(range.from, range.to, query.timeZone, subjectScope);
    const actorDynamics = this.#actorDynamics(range.from, range.to, routeTrend, query.timeZone, subjectScope);
    const companySignals = this.#companySignals(range.from, range.to, context.companies, subjectScope);
    const portfolio = portfolioProjection(companySignals.filter((company) => company.portfolioEligible));
    const companies = companySignals.filter((company) => company.rankingEligible);
    const offset = boundedInteger(query.companyOffset, 0, 100_000, 0);
    const limit = boundedInteger(query.companyLimit, 1, 5_000, 100);
    const sessionCount = Number(this.#db.prepare(`SELECT COUNT(*) AS count FROM autoapply_sessions WHERE ended_at IS NOT NULL AND started_at >= ? AND started_at < ? ${subjectScope.clause("hh_subject_hash")}`).get(range.from, range.to, ...subjectScope.values)?.count ?? 0);
    const headline = currentCounts.applied
      ? `${currentCounts.applied} откликов: ${currentCounts.replied} получили ответ, ${currentCounts.negotiations} дошли до переговоров`
      : currentCounts.taken_into_work ? `${currentCounts.taken_into_work} вакансий взяли в работу, откликов пока нет` : "За этот период данных нет";
    return {
      schemaVersion: 1,
      generatedAt,
      timeZone: query.timeZone,
      range,
      coverage: {
        ...coverage,
        stageTiming: coverage.crmCollectionCount ? "mixed" : "unavailable",
        limitations: [
          "Старые этапы до начала истории восстановить нельзя.",
          "Время событий может быть немного неточным.",
          "Просмотр привязан к вакансии только при точном совпадении.",
          "Отклик подтверждает HH или ваше первое сообщение.",
        ],
      },
      marketBrief: { state: "waiting", generatedAt: null, inputHash: null, headline, bullets: deterministicBullets(stages, biggestLoss, portfolio), sessionCount, includedSessionCount: 0, detailedSessionCount: 0, excludedSessionCount: 0, source: "deterministic" },
      ...(Date.parse(range.to) > Date.parse(range.from)
        ? {
            marketCapsules: this.readMarketCapsuleAnalytics({ from: range.from, to: range.to }, context.subjectKeys),
            fitContractTimeline: this.readFitContractTimeline({ from: range.from, to: range.to }),
          }
        : {}),
      funnel: {
        mode: funnelMode,
        basis: "vacancy_taken_into_work_in_period",
        asOf: range.to,
        cohortSize: currentCounts.taken_into_work,
        stages,
        biggestLoss,
        outcomes,
        routeDistribution,
        messageDistribution,
        timings: [],
      },
      salary,
      routeTrend,
      resumePerformance,
      unmappedResumeOutcomes,
      activityPatterns,
      actorDynamics,
      portfolio,
      companyRanking: {
        total: companies.length,
        offset,
        limit,
        rows: companies.slice(offset, offset + limit).map(({ weight: _weight, portfolioEligible: _portfolioEligible, rankingEligible: _rankingEligible, ...company }, index) => ({ ...company, rank: offset + index + 1 })),
      },
    };
  }

  readMarketCapsuleAnalytics(
    query: CandidateCrmMarketCapsuleQuery,
    subjectKeys?: ReadonlySet<string>,
  ): CandidateCrmMarketCapsuleAnalytics {
    const from = canonicalTimestamp(query.from);
    const to = canonicalTimestamp(query.to);
    if (Date.parse(to) <= Date.parse(from) || Date.parse(to) - Date.parse(from) > MAX_RANGE_MS) {
      throw new Error("candidate_crm_situation_range_invalid");
    }
    const subjectScope = subjectScopeSql(subjectKeys);
    const rows = this.#db.prepare(`SELECT m.*, v.route, v.salary_minimum, v.salary_currency, s.account_space_hash
      FROM market_capsules m
      JOIN vacancy_attempts v ON v.owner_key=m.owner_key AND v.vacancy_id=m.vacancy_id
      JOIN autoapply_sessions s ON s.session_id=v.session_id
      WHERE m.evaluated_at>=? AND m.evaluated_at<? ${subjectScope.clause("v.hh_subject_hash")}`)
      .all(from, to, ...subjectScope.values) as SqlRow[];
    const weightedRows = marketWeightedRows(rows);
    const payRows = weightedRows.filter(({ row }) => marketPayRecognized(row));
    const factsRows = weightedRows.filter(({ row }) => marketFactsRecognized(row));
    const fitRows = weightedRows.filter(({ row }) => marketFitRecognized(row));
    const trust = new Map<string, number>();
    const reasons = new Map<string, number>();
    const buyPrimary = new Map<string, number>();
    const buyCombinations = new Map<string, number>();
    const formats = new Map<string, number>();
    const oddsVsRoute = new Map<string, number>();
    const floorsByCurrency = new Map<string, { known: number[]; zero: number }>();
    const salaryGapsByCurrency = new Map<string, number[]>();
    let explicitZeroCount = 0;
    let unknownFloorCount = 0;
    const checks = Object.entries(MARKET_CHECK_COLUMNS).map(([check, column]) => {
      let failCount = 0;
      let observedCount = 0;
      for (const { row } of fitRows) {
        if (typeof row[column] !== "string") continue;
        observedCount += 1;
        if (row[column] === "FAIL") failCount += 1;
      }
      return { check: check as keyof typeof MARKET_CHECK_COLUMNS, failCount, observedCount, failShare: ratio(failCount, observedCount) };
    });
    for (const { row } of payRows) {
      increment(trust, nullableText(row.trust)!);
      const primary = nullableText(row.buy_primary);
      const secondary = nullableText(row.buy_secondary);
      if (primary) {
        increment(buyPrimary, primary);
        increment(buyCombinations, [primary, secondary].filter(Boolean).join(","));
      }
      const floor = typeof row.floor === "number" ? row.floor : null;
      if (floor === null) unknownFloorCount += 1;
      else {
        const currency = nullableText(row.cur)?.toUpperCase() ?? "UNKNOWN";
        const values = floorsByCurrency.get(currency) ?? { known: [], zero: 0 };
        if (floor === 0) {
          explicitZeroCount += 1;
          values.zero += 1;
        } else values.known.push(floor);
        floorsByCurrency.set(currency, values);
        const advertisedCurrency = nullableText(row.salary_currency)?.toUpperCase();
        if (advertisedCurrency === currency && typeof row.salary_minimum === "number") {
          const gaps = salaryGapsByCurrency.get(currency) ?? [];
          gaps.push(row.salary_minimum - floor);
          salaryGapsByCurrency.set(currency, gaps);
        }
      }
    }
    for (const { row } of factsRows) increment(formats, nullableText(row.format)!);
    for (const { row } of fitRows) {
      for (const reason of jsonTextArray(row.reasons)) increment(reasons, reason);
      const route = nullableText(row.route);
      const odds = nullableText(row.odds);
      if (route && odds) increment(oddsVsRoute, `${odds}\0${route}`);
    }
    const floorByCurrency = [...floorsByCurrency.entries()]
      .map(([currency, values]) => ({
        currency,
        knownCount: values.known.length,
        explicitZeroCount: values.zero,
        percentiles: {
          p25: percentile(values.known, 0.25),
          p50: percentile(values.known, 0.5),
          p75: percentile(values.known, 0.75),
          p90: percentile(values.known, 0.9),
        },
      }))
      .sort((left, right) => left.currency.localeCompare(right.currency));
    const salaryGapByCurrency = [...salaryGapsByCurrency.entries()]
      .map(([currency, values]) => {
        const positiveGapCount = values.filter((gap) => gap > 0).length;
        return {
          currency,
          sampleSize: values.length,
          positiveGapCount,
          positiveGapShare: ratio(positiveGapCount, values.length),
          medianAdvertisedMinimumMinusFloor: percentile(values, 0.5),
          p90AdvertisedMinimumMinusFloor: percentile(values, 0.9),
        };
      })
      .sort((left, right) => left.currency.localeCompare(right.currency));
    const oneFloorCurrency = floorByCurrency.length === 1 ? floorByCurrency[0]! : null;
    const oneGapCurrency = salaryGapByCurrency.length === 1 ? salaryGapByCurrency[0]! : null;
    const knownFloorCount = floorByCurrency.reduce((sum, currency) => sum + currency.knownCount, 0);
    const salaryGapCount = salaryGapByCurrency.reduce((sum, currency) => sum + currency.sampleSize, 0);
    const positiveSalaryGapCount = salaryGapByCurrency.reduce((sum, currency) => sum + currency.positiveGapCount, 0);
    const diagnosticCounts = new Map<Stage1Diagnostic, number>();
    for (const row of rows) {
      for (const code of marketDiagnostics(row)) diagnosticCounts.set(code, (diagnosticCounts.get(code) ?? 0) + 1);
    }
    const guaranteedPart = (["STATED", "ZERO", "SILENT"] as const).map((value) => ({
      value,
      share: marketShare(payRows, ({ row }) => marketFloorBucket(row.floor) === value),
    }));
    const trustTransparency = (["OPEN", "VAGUE", "HYPE"] as const).map((value) => ({
      value,
      share: marketShare(payRows, ({ row }) => row.trust === value),
    }));
    const globalFloorBands = marketFloorBands(payRows);
    const personalChecks = marketCheckShares(fitRows);
    const checkStats = marketCheckStats(fitRows, this.#readContractCheckMeta());
    const portfolio = buildMarketPortfolio(weightedRows);
    const targets = buildMarketTargets(weightedRows);
    return {
      sampleSize: rows.length,
      thresholds: {
        minPercentN: CANDIDATE_CRM_MARKET_THRESHOLDS.minPercentN,
        minPercentileN: CANDIDATE_CRM_MARKET_THRESHOLDS.minPercentileN,
        minGapN: CANDIDATE_CRM_MARKET_THRESHOLDS.minGapN,
      },
      health: {
        totalEvaluated: rows.length,
        payRecognized: payRows.length,
        factsRecognized: factsRows.length,
        fitDetailRecognized: fitRows.length,
        diagnostics: [...diagnosticCounts.entries()]
          .map(([code, count]) => ({
            code,
            count,
            share: marketShare(weightedRows, ({ row }) => marketDiagnostics(row).includes(code)),
          }))
          .sort((left, right) => right.count - left.count || left.code.localeCompare(right.code)),
      },
      portfolio,
      transparency: {
        guaranteedPart,
        trust: trustTransparency,
      },
      guaranteedFloor: {
        bands: globalFloorBands,
        silentCount: guaranteedPart.find((row) => row.value === "SILENT")!.share.count,
        zeroCount: guaranteedPart.find((row) => row.value === "ZERO")!.share.count,
      },
      personal: {
        checkFailRates: personalChecks,
        checkStats,
        oddsVsRoute: [...oddsVsRoute.entries()]
          .map(([key, count]) => {
            const [odds, route] = key.split("\0");
            return {
              odds: odds as CandidateCrmMarketCapsuleAnalytics["personal"]["oddsVsRoute"][number]["odds"],
              route: route as CandidateCrmMarketCapsuleAnalytics["personal"]["oddsVsRoute"][number]["route"],
              count,
            };
          }),
        targets,
      },
      trust: distribution(trust) as CandidateCrmMarketCapsuleAnalytics["trust"],
      floor: {
        knownCount: knownFloorCount,
        explicitZeroCount,
        unknownCount: unknownFloorCount,
        percentiles: oneFloorCurrency?.percentiles ?? { p25: null, p50: null, p75: null, p90: null },
        byCurrency: floorByCurrency,
      },
      checkFailRates: checks,
      reasons: distribution(reasons),
      buyPrimary: distribution(buyPrimary),
      buyCombinations: distribution(buyCombinations),
      format: distribution(formats),
      oddsVsRoute: [...oddsVsRoute.entries()]
        .map(([key, count]) => {
          const [odds, route] = key.split("\0");
          return { odds: odds!, route: route!, count };
        })
        .sort((left, right) => right.count - left.count || left.odds.localeCompare(right.odds) || left.route.localeCompare(right.route)),
      salaryGap: {
        sampleSize: salaryGapCount,
        positiveGapCount: positiveSalaryGapCount,
        positiveGapShare: ratio(positiveSalaryGapCount, salaryGapCount),
        medianAdvertisedMinimumMinusFloor: oneGapCurrency?.medianAdvertisedMinimumMinusFloor ?? null,
        p90AdvertisedMinimumMinusFloor: oneGapCurrency?.p90AdvertisedMinimumMinusFloor ?? null,
        byCurrency: salaryGapByCurrency,
      },
    };
  }

  /*
    Описания проверок по ревизиям — то, из чего дашборд собирает карточки.
    Порядок внутри ревизии сохраняется: компилятор выстроил проверки по
    важности, и дашборд показывает их в том же порядке.
  */
  #readContractCheckMeta(): Map<number, MarketCheckMeta[]> {
    const rows = this.#db.prepare("SELECT rev,slugs_json,kinds_json,checks_meta_json FROM contract_revisions").all() as SqlRow[];
    const registry = this.#readCheckNames();
    const byRevision = new Map<number, MarketCheckMeta[]>();
    for (const row of rows) {
      const rev = typeof row.rev === "number" && Number.isSafeInteger(row.rev) && row.rev > 0 ? row.rev : null;
      if (!rev) continue;
      if (typeof row.checks_meta_json !== "string") {
        /* Ревизия, подтверждённая до типизации: мерок у неё нет, но дашборд
           всё равно собирается — бинарными карточками с именами из шаблонов. */
        const legacy = legacyCheckMeta(row, registry);
        if (legacy.length) byRevision.set(rev, legacy);
        continue;
      }
      try {
        const parsed: unknown = JSON.parse(row.checks_meta_json);
        if (!Array.isArray(parsed) || parsed.length < 1 || parsed.length > 12) continue;
        const checks = parsed.flatMap((candidate) => {
          if (!candidate || typeof candidate !== "object") return [];
          const check = candidate as Record<string, unknown>;
          const kind: MarketCheckMeta["kind"] | null = check.kind === "HARD" || check.kind === "SOFT" ? check.kind : null;
          if (!isFitContractSlug(String(check.slug)) || !kind) return [];
          const bands = Array.isArray(check.bands) && check.bands.every((band) => typeof band === "string") ? check.bands as string[] : [];
          return [{
            slug: String(check.slug),
            kind,
            measurement: FIT_CONTRACT_MEASUREMENTS.includes(check.measurement as FitContractMeasurement)
              ? check.measurement as FitContractMeasurement : "binary",
            label: typeof check.label === "string" && check.label.trim() ? check.label.trim() : String(check.slug),
            bands,
            unit: typeof check.unit === "string" && check.unit.trim() ? check.unit.trim() : null,
            phrase: typeof check.phrase === "string" && check.phrase.trim() ? check.phrase.trim() : null,
          }];
        });
        if (checks.length === parsed.length) byRevision.set(rev, checks);
      } catch {
        continue;
      }
    }
    return byRevision;
  }

  readFitContractTimeline(query: CandidateCrmMarketCapsuleQuery): CandidateCrmFitContractTimeline {
    const from = canonicalTimestamp(query.from);
    const to = canonicalTimestamp(query.to);
    if (Date.parse(to) <= Date.parse(from) || Date.parse(to) - Date.parse(from) > MAX_RANGE_MS) {
      throw new Error("candidate_crm_situation_range_invalid");
    }
    const revisions = (this.#db.prepare(`SELECT rev,confirmed_at,source,slugs_json,kinds_json
      FROM contract_revisions WHERE confirmed_at<? ORDER BY rev`).all(to) as SqlRow[])
      .flatMap((row) => {
        const rev = typeof row.rev === "number" && Number.isSafeInteger(row.rev) && row.rev > 0 ? row.rev : null;
        const confirmedAt = nullableText(row.confirmed_at);
        const slugs = jsonTextArray(row.slugs_json);
        const kinds = jsonTextArray(row.kinds_json);
        if (!rev || !confirmedAt || !Number.isFinite(Date.parse(confirmedAt)) || slugs.length !== kinds.length
          || !slugs.length || slugs.length > 12
          || !slugs.every(isFitContractSlug)
          || !kinds.every((kind) => kind === "HARD" || kind === "SOFT")
          || new Set(slugs).size !== slugs.length
          || row.source !== "compiled" && row.source !== "compiled_edited" && row.source !== "manual") return [];
        return [{
          contractRev: rev,
          confirmedAt: new Date(Date.parse(confirmedAt)).toISOString(),
          source: row.source as "compiled" | "compiled_edited" | "manual",
          checks: slugs.map((slug, index) => ({ slug, kind: kinds[index] as "HARD" | "SOFT" })),
        }];
      });
    const histories = this.#db.prepare(`SELECT contract_rev,evaluated_at,checks_json,derived_route
      FROM fit_evaluation_history WHERE evaluated_at>=? AND evaluated_at<? ORDER BY evaluated_at`)
      .all(from, to) as SqlRow[];
    return {
      segments: revisions.flatMap((revision, index) => {
        const previous = revisions[index - 1];
        const endsAt = revisions[index + 1]?.confirmedAt ?? null;
        if (endsAt && Date.parse(endsAt) <= Date.parse(from)) return [];
        const rows = histories.filter((row) => row.contract_rev === revision.contractRev
          && Date.parse(String(row.evaluated_at)) >= Math.max(Date.parse(from), Date.parse(revision.confirmedAt))
          && (!endsAt || Date.parse(String(row.evaluated_at)) < Date.parse(endsAt)));
        const failCounts = new Map<string, number>();
        for (const row of rows) for (const check of marketHistoryChecks({ ...row, checks_json: row.checks_json, contract_rev: revision.contractRev })) {
          if (check.verdict === "FAIL") increment(failCounts, check.slug);
        }
        const goodCount = rows.filter((row) => row.derived_route === "ROUTE_GOOD").length;
        const mostFrequentFail = [...failCounts.entries()]
          .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))[0];
        const previousSlugs = new Set(previous?.checks.map((check) => check.slug) ?? []);
        const currentSlugs = new Set(revision.checks.map((check) => check.slug));
        return [{
          ...revision,
          endsAt,
          addedSlugs: [...currentSlugs].filter((slug) => !previousSlugs.has(slug)),
          removedSlugs: [...previousSlugs].filter((slug) => !currentSlugs.has(slug)),
          evaluatedCount: rows.length,
          good: {
            count: goodCount,
            denominator: rows.length,
            weightedShare: ratio(goodCount, rows.length),
            presentation: rows.length >= CANDIDATE_CRM_MARKET_THRESHOLDS.minPercentN ? "percent" as const : "count" as const,
          },
          mostFrequentFail: mostFrequentFail ? { slug: mostFrequentFail[0], count: mostFrequentFail[1] } : null,
        }];
      }),
    };
  }

  readFunnelStageBreakdown(
    query: CandidateCrmFunnelStageQuery,
    subjectKeys?: ReadonlySet<string>,
  ): { total: number; rows: Array<{
    vacancyKey: string; origin: "autoapply" | "provider_observed"; route: string | null;
    collectedAt: string; evaluatedAt: string | null; appliedAt: string | null; seenAt: string | null;
    repliedAt: string | null; interestAt: string | null; negotiationsAt: string | null; offerAt: string | null;
  }> } {
    const from = canonicalTimestamp(query.from);
    const to = canonicalTimestamp(query.to);
    if (Date.parse(to) <= Date.parse(from) || Date.parse(to) - Date.parse(from) > MAX_RANGE_MS) {
      throw new Error("candidate_crm_situation_range_invalid");
    }
    const limit = boundedInteger(query.limit, 1, 1_000, 300);
    const subjectScope = subjectScopeSql(subjectKeys);
    const stageColumns: Record<CandidateCrmFunnelStageId, string> = {
      taken_into_work: "taken_into_work_at",
      eligible: "eligible_at",
      applied: "applied_at",
      seen: "seen_at",
      replied: "replied_at_final",
      interest: "interest_at",
      negotiations: "negotiations_at_derived",
      offer: "offer_at_derived",
    };
    const stageAt = stageColumns[query.stage];
    const windowSql = query.mode === "events"
      ? `${stageAt}>=? AND ${stageAt}<? AND ${stageAt}<>'~'`
      : `taken_into_work_at>=? AND taken_into_work_at<? AND ${stageAt}<? AND ${stageAt}<>'~'`;
    const windowValues = query.mode === "events" ? [from, to] : [from, to, to];
    const total = Number(this.#db.prepare(`${this.#funnelProjectionCte(subjectScope)}
      SELECT COUNT(*) AS count FROM final_projection WHERE ${windowSql}`)
      .get(to, ...subjectScope.values, ...windowValues)?.count ?? 0);
    const rows = this.#db.prepare(`${this.#funnelProjectionCte(subjectScope)}
      SELECT vacancy_id, session_id, route, terminal_kind, collected_at, evaluated_at, applied_at,
        seen_at, replied_at_final, interest_at, negotiations_at_derived, offer_at_derived,
        ${stageAt} AS stage_at
      FROM final_projection WHERE ${windowSql}
      ORDER BY stage_at DESC, vacancy_id LIMIT ?`).all(to, ...subjectScope.values, ...windowValues, limit) as SqlRow[];
    // From the applied stage onward, origin reflects the evidence for the
    // application itself: a locally confirmed submit belongs to autoapply, any
    // other applied_at was seeded from provider negotiations observed on HH.
    const appliedEvidenceStage = query.stage !== "taken_into_work" && query.stage !== "eligible";
    return {
      total,
      rows: rows.map((row) => {
        const locallyConfirmedSubmit = row.terminal_kind === "sent_confirmed" || row.terminal_kind === "sent_confirmed_without_letter";
        const origin = appliedEvidenceStage
          ? locallyConfirmedSubmit ? "autoapply" as const : "provider_observed" as const
          : row.session_id === null ? "provider_observed" as const : "autoapply" as const;
        return {
          vacancyKey: String(row.vacancy_id),
          origin,
          route: nullableText(row.route),
          collectedAt: String(row.collected_at),
          evaluatedAt: nullableText(row.evaluated_at),
          appliedAt: nullableText(row.applied_at),
          seenAt: nullableText(row.seen_at),
          repliedAt: nullableText(row.replied_at_final),
          interestAt: nullableText(row.interest_at),
          negotiationsAt: nullableText(row.negotiations_at_derived),
          offerAt: nullableText(row.offer_at_derived),
        };
      }),
    };
  }

  readSituationTimeline(
    query: CandidateCrmSituationTimelineQuery,
    subjectKeys?: ReadonlySet<string>,
  ): CandidateCrmSituationTimeline {
    const from = canonicalTimestamp(query.from);
    const to = canonicalTimestamp(query.to);
    const fromMs = Date.parse(from);
    const toMs = Date.parse(to);
    if (toMs <= fromMs || toMs - fromMs > MAX_RANGE_MS) throw new Error("candidate_crm_situation_range_invalid");
    const requested = boundedInteger(query.bucketMinutes, TIMELINE_BUCKET_MINUTES[0], TIMELINE_BUCKET_MINUTES.at(-1)!, 1440);
    const spanMinutes = (toMs - fromMs) / 60_000;
    const bucketMinutes = TIMELINE_BUCKET_MINUTES.find((candidate) => candidate >= requested && spanMinutes / candidate <= TIMELINE_MAX_BUCKETS)
      ?? [...TIMELINE_BUCKET_MINUTES].reverse().find((candidate) => spanMinutes / candidate <= TIMELINE_MAX_BUCKETS)
      ?? TIMELINE_BUCKET_MINUTES.at(-1)!;
    const bucketMs = bucketMinutes * 60_000;
    const subjectScope = subjectScopeSql(subjectKeys);
    const buckets = new Map<number, CandidateCrmSituationTimeline["buckets"][number]>();
    const bucketFor = (occurredAt: string): CandidateCrmSituationTimeline["buckets"][number] | null => {
      const at = Date.parse(occurredAt);
      if (!Number.isFinite(at) || at < fromMs || at >= toMs) return null;
      const start = fromMs + Math.floor((at - fromMs) / bucketMs) * bucketMs;
      const existing = buckets.get(start);
      if (existing) return existing;
      const created = {
        bucketStart: new Date(start).toISOString(),
        applications: 0, resumeViews: 0, approximateResumeViews: 0, responses: 0, interests: 0,
      };
      buckets.set(start, created);
      return created;
    };
    for (const row of this.#db.prepare(`SELECT occurred_at, view_count, approximate FROM resume_view_facts
      WHERE occurred_at>=? AND occurred_at<? ${subjectScope.clause("hh_subject_hash")}`)
      .iterate(from, to, ...subjectScope.values) as NodeJS.Iterator<SqlRow>) {
      const bucket = bucketFor(String(row.occurred_at));
      if (!bucket) continue;
      if (Number(row.approximate) === 1) bucket.approximateResumeViews += Number(row.view_count);
      else bucket.resumeViews += Number(row.view_count);
    }
    for (const row of this.#db.prepare(`SELECT occurred_at, actor_kind, counts_as_interest FROM message_facts
      WHERE occurred_at>=? AND occurred_at<? AND actor_kind IN ('recruiter','automation','candidate') ${subjectScope.clause("hh_subject_hash")}`)
      .iterate(from, to, ...subjectScope.values) as NodeJS.Iterator<SqlRow>) {
      const bucket = bucketFor(String(row.occurred_at));
      if (!bucket) continue;
      if (row.actor_kind !== "candidate" && Number(row.counts_as_interest) === 1) bucket.responses += 1;
    }
    for (const row of this.#db.prepare(`${this.#funnelProjectionCte(subjectScope)}
      SELECT applied_at, interest_event_at FROM final_projection
      WHERE (applied_at>=? AND applied_at<?) OR (interest_event_at>=? AND interest_event_at<?)`)
      .iterate(to, ...subjectScope.values, from, to, from, to) as NodeJS.Iterator<SqlRow>) {
      const applied = nullableText(row.applied_at);
      const interest = nullableText(row.interest_event_at);
      const appliedBucket = applied ? bucketFor(applied) : null;
      const interestBucket = interest ? bucketFor(interest) : null;
      if (appliedBucket) appliedBucket.applications += 1;
      if (interestBucket) interestBucket.interests += 1;
    }
    const sessions = this.#db.prepare(`SELECT started_at, ended_at, session_state, mode FROM autoapply_sessions
      WHERE started_at<? AND (ended_at IS NULL OR ended_at>=?) ${subjectScope.clause("hh_subject_hash")}
      ORDER BY started_at LIMIT 200`).all(to, from, ...subjectScope.values) as SqlRow[];
    return {
      from, to, bucketMinutes,
      buckets: [...buckets.entries()].sort(([left], [right]) => left - right).map(([, bucket]) => bucket),
      sessions: sessions.map((row) => ({
        startedAt: String(row.started_at),
        endedAt: nullableText(row.ended_at),
        sessionState: String(row.session_state),
        mode: String(row.mode),
      })),
    };
  }

  #migrate(): void {
    let version = Number(this.#db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
    if (version > SCHEMA_VERSION) throw new Error("candidate_crm_situation_schema_newer_than_runtime");
    if (version === 0) {
      this.#transaction(() => {
        this.#db.exec(`
          CREATE TABLE autoapply_sessions (
            session_id TEXT PRIMARY KEY, account_space_hash TEXT NOT NULL, hh_subject_hash TEXT, started_at TEXT NOT NULL, updated_at TEXT NOT NULL,
            completed_at TEXT, ended_at TEXT, end_reason TEXT, session_state TEXT NOT NULL, mode TEXT NOT NULL, response_policy TEXT NOT NULL,
            collected_count INTEGER NOT NULL, evaluated_count INTEGER NOT NULL, applied_count INTEGER NOT NULL,
            route_good INTEGER NOT NULL, route_meh INTEGER NOT NULL, route_bad INTEGER NOT NULL,
            market_report_ready INTEGER NOT NULL, market_report_hash TEXT
          ) STRICT;
          CREATE INDEX autoapply_sessions_subject_range_idx ON autoapply_sessions(hh_subject_hash, started_at);
          CREATE TABLE vacancy_attempts (
            owner_key TEXT NOT NULL,
            session_id TEXT NOT NULL REFERENCES autoapply_sessions(session_id) ON DELETE CASCADE,
            hh_subject_hash TEXT, response_policy TEXT NOT NULL,
            vacancy_id TEXT NOT NULL, employer_id TEXT, collected_at TEXT NOT NULL, evaluated_at TEXT, route TEXT, terminal_kind TEXT,
            resume_key TEXT, salary_raw TEXT, salary_minimum INTEGER, salary_maximum INTEGER, salary_midpoint INTEGER,
            salary_currency TEXT, salary_period TEXT, salary_gross INTEGER, applied_at TEXT, viewed_at TEXT, contacted_at TEXT,
            interview_at TEXT, offer_at TEXT, PRIMARY KEY(owner_key, vacancy_id)
          ) STRICT;
          CREATE INDEX vacancy_attempts_range_idx ON vacancy_attempts(collected_at, evaluated_at);
          CREATE INDEX vacancy_attempts_vacancy_idx ON vacancy_attempts(vacancy_id);
          CREATE INDEX vacancy_attempts_subject_range_idx ON vacancy_attempts(hh_subject_hash, collected_at);
          CREATE TABLE crm_collection_runs (
            run_id TEXT PRIMARY KEY, hh_subject_hash TEXT, started_at TEXT NOT NULL, finished_at TEXT NOT NULL, status TEXT NOT NULL,
            collection_kind TEXT NOT NULL, observed_count INTEGER NOT NULL
          ) STRICT;
          CREATE TABLE crm_run_spaces (
            run_id TEXT NOT NULL REFERENCES crm_collection_runs(run_id) ON DELETE CASCADE,
            account_space_hash TEXT NOT NULL,
            PRIMARY KEY(run_id, account_space_hash)
          ) STRICT;
          CREATE INDEX crm_run_spaces_account_idx ON crm_run_spaces(account_space_hash);
          CREATE INDEX crm_runs_subject_range_idx ON crm_collection_runs(hh_subject_hash, started_at);
          CREATE TABLE resume_view_facts (
            event_key TEXT PRIMARY KEY, account_space_hash TEXT NOT NULL, hh_subject_hash TEXT, resume_key TEXT NOT NULL, employer_id TEXT,
            company_key TEXT NOT NULL, occurred_at TEXT NOT NULL, view_count INTEGER NOT NULL, approximate INTEGER NOT NULL
          ) STRICT;
          CREATE INDEX resume_view_range_idx ON resume_view_facts(occurred_at);
          CREATE INDEX resume_view_subject_range_idx ON resume_view_facts(hh_subject_hash, occurred_at);
          CREATE TABLE message_facts (
            event_key TEXT PRIMARY KEY, account_space_hash TEXT NOT NULL, hh_subject_hash TEXT, chat_key TEXT NOT NULL, vacancy_id TEXT,
            employer_id TEXT, company_key TEXT NOT NULL, actor_kind TEXT NOT NULL, counts_as_interest INTEGER NOT NULL, occurred_at TEXT NOT NULL
          ) STRICT;
          CREATE INDEX message_range_idx ON message_facts(occurred_at);
          CREATE INDEX message_subject_range_idx ON message_facts(hh_subject_hash, occurred_at);
          CREATE TABLE opportunity_stage_events (
            event_key TEXT PRIMARY KEY, opportunity_key TEXT NOT NULL, account_space_hash TEXT NOT NULL, hh_subject_hash TEXT, vacancy_id TEXT,
            employer_id TEXT, company_key TEXT NOT NULL, resume_key TEXT, stage TEXT NOT NULL, occurred_at TEXT NOT NULL,
            precision TEXT NOT NULL
          ) STRICT;
          CREATE INDEX opportunity_stage_range_idx ON opportunity_stage_events(occurred_at);
          CREATE INDEX opportunity_stage_subject_range_idx ON opportunity_stage_events(hh_subject_hash, occurred_at);
          CREATE TABLE opportunity_latest_stage (
            opportunity_key TEXT PRIMARY KEY, account_space_hash TEXT NOT NULL, hh_subject_hash TEXT, stage TEXT NOT NULL, observed_at TEXT NOT NULL
          ) STRICT;
          CREATE TABLE company_aliases (
            name_key TEXT NOT NULL,
            company_key TEXT NOT NULL,
            PRIMARY KEY(name_key, company_key)
          ) STRICT;
          PRAGMA user_version=5;
        `);
      });
    }
    if (version === 1) {
      this.#transaction(() => {
        this.#db.exec(`
          ALTER TABLE autoapply_sessions ADD COLUMN hh_subject_hash TEXT;
          ALTER TABLE crm_collection_runs ADD COLUMN hh_subject_hash TEXT;
          ALTER TABLE resume_view_facts ADD COLUMN hh_subject_hash TEXT;
          ALTER TABLE message_facts ADD COLUMN hh_subject_hash TEXT;
          ALTER TABLE message_facts ADD COLUMN counts_as_interest INTEGER NOT NULL DEFAULT 1;
          ALTER TABLE opportunity_stage_events ADD COLUMN hh_subject_hash TEXT;
          ALTER TABLE opportunity_latest_stage ADD COLUMN hh_subject_hash TEXT;
          CREATE INDEX autoapply_sessions_subject_range_idx ON autoapply_sessions(hh_subject_hash, started_at);
          CREATE INDEX crm_runs_subject_range_idx ON crm_collection_runs(hh_subject_hash, started_at);
          CREATE INDEX resume_view_subject_range_idx ON resume_view_facts(hh_subject_hash, occurred_at);
          CREATE INDEX message_subject_range_idx ON message_facts(hh_subject_hash, occurred_at);
          CREATE INDEX opportunity_stage_subject_range_idx ON opportunity_stage_events(hh_subject_hash, occurred_at);
          ALTER TABLE autoapply_sessions ADD COLUMN ended_at TEXT;
          ALTER TABLE autoapply_sessions ADD COLUMN end_reason TEXT;
          UPDATE autoapply_sessions SET ended_at=completed_at, end_reason='completed' WHERE completed_at IS NOT NULL;
          PRAGMA user_version=3;
        `);
      });
      version = 3;
    }
    if (version === 2) {
      this.#transaction(() => {
        this.#db.exec(`
          ALTER TABLE autoapply_sessions ADD COLUMN ended_at TEXT;
          ALTER TABLE autoapply_sessions ADD COLUMN end_reason TEXT;
          UPDATE autoapply_sessions SET ended_at=completed_at, end_reason='completed' WHERE completed_at IS NOT NULL;
          PRAGMA user_version=3;
        `);
      });
      version = 3;
    }
    if (version === 3) {
      this.#transaction(() => {
        this.#db.exec("PRAGMA defer_foreign_keys=ON");
        if (this.#tableExists("crm_collection_runs")) {
          this.#db.exec(`
            CREATE TABLE IF NOT EXISTS crm_run_spaces (
              run_id TEXT NOT NULL REFERENCES crm_collection_runs(run_id) ON DELETE CASCADE,
              account_space_hash TEXT NOT NULL,
              PRIMARY KEY(run_id, account_space_hash)
            ) STRICT;
            CREATE INDEX IF NOT EXISTS crm_run_spaces_account_idx ON crm_run_spaces(account_space_hash);
          `);
        }
        this.#db.exec("CREATE TABLE IF NOT EXISTS company_aliases (name_key TEXT NOT NULL, company_key TEXT NOT NULL, PRIMARY KEY(name_key, company_key)) STRICT");
        if (this.#columnExists("autoapply_sessions", "session_id")) {
          const sessions = this.#db.prepare("SELECT session_id FROM autoapply_sessions").all() as SqlRow[];
          const updateVacancySession = this.#columnExists("vacancy_attempts", "session_id") ? this.#db.prepare("UPDATE vacancy_attempts SET session_id=? WHERE session_id=?") : null;
          const updateSession = this.#db.prepare("UPDATE autoapply_sessions SET session_id=? WHERE session_id=?");
          for (const row of sessions) {
            const previous = String(row.session_id); const next = hashId(previous);
            updateVacancySession?.run(next, previous); updateSession.run(next, previous);
          }
        }
        this.#rehashColumn("crm_collection_runs", "run_id");
        for (const column of ["vacancy_id", "employer_id"] as const) this.#rehashColumn("vacancy_attempts", column);
        for (const column of ["event_key", "account_space_hash", "resume_key", "employer_id", "company_key"] as const) this.#rehashColumn("resume_view_facts", column);
        for (const column of ["event_key", "account_space_hash", "chat_key", "vacancy_id", "employer_id", "company_key"] as const) this.#rehashColumn("message_facts", column);
        for (const column of ["event_key", "opportunity_key", "account_space_hash", "vacancy_id", "employer_id", "company_key", "resume_key"] as const) this.#rehashColumn("opportunity_stage_events", column);
        for (const column of ["opportunity_key", "account_space_hash"] as const) this.#rehashColumn("opportunity_latest_stage", column);
        if (this.#columnExists("vacancy_attempts", "salary_raw")) this.#db.exec("UPDATE vacancy_attempts SET salary_raw=NULL");
        this.#db.exec("PRAGMA user_version=4");
      });
    }
    version = Number(this.#db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
    if (version === 4) this.#migrateVacancyAttemptsV5();
    version = Number(this.#db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
    if (version === 5) this.#migrateQueryIndexesV6();
    version = Number(this.#db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
    if (version === 6) this.#migrateProviderFunnelV7();
    version = Number(this.#db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
    if (version === 7) this.#migrateUnifiedFunnelV8();
    version = Number(this.#db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
    if (version === 8) {
      this.#transaction(() => {
        this.#db.exec(`
          CREATE TABLE IF NOT EXISTS derived_backfill_checkpoints (
            source TEXT PRIMARY KEY,
            source_revision INTEGER NOT NULL CHECK(source_revision>=0),
            scope_hash TEXT NOT NULL,
            updated_at TEXT NOT NULL
          ) STRICT;
          PRAGMA user_version=9;
        `);
      });
    }
    version = Number(this.#db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
    if (version === 9) {
      this.#transaction(() => {
        this.#db.exec(`
          CREATE TABLE IF NOT EXISTS market_capsules (
            owner_key TEXT NOT NULL,
            vacancy_id TEXT NOT NULL,
            evaluated_at TEXT NOT NULL,
            buy_primary TEXT,
            buy_secondary TEXT,
            floor INTEGER,
            typical INTEGER,
            dream INTEGER,
            cur TEXT,
            net INTEGER,
            trust TEXT,
            strings TEXT NOT NULL,
            perk_tags TEXT NOT NULL,
            format TEXT,
            biz TEXT,
            seller TEXT,
            load TEXT NOT NULL,
            check_remote TEXT,
            check_base_pay TEXT,
            check_no_pure_commission TEXT,
            check_halal TEXT,
            check_leverage TEXT,
            check_role_feasible TEXT,
            check_workload TEXT,
            odds TEXT,
            reasons TEXT NOT NULL,
            derived_route TEXT,
            route_conflict INTEGER NOT NULL,
            PRIMARY KEY(owner_key, vacancy_id),
            FOREIGN KEY(owner_key, vacancy_id) REFERENCES vacancy_attempts(owner_key, vacancy_id) ON DELETE CASCADE
          ) STRICT;
          CREATE INDEX IF NOT EXISTS market_capsules_range_idx ON market_capsules(evaluated_at);
          PRAGMA user_version=10;
        `);
      });
    }
    version = Number(this.#db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
    if (version === 10) {
      this.#transaction(() => {
        if (!this.#columnExists("market_capsules", "employer_key")) {
          this.#db.exec("ALTER TABLE market_capsules ADD COLUMN employer_key TEXT");
        }
        if (!this.#columnExists("market_capsules", "diagnostics")) {
          this.#db.exec("ALTER TABLE market_capsules ADD COLUMN diagnostics TEXT NOT NULL DEFAULT '[]'");
        }
        this.#db.exec("PRAGMA user_version=11");
      });
    }
    version = Number(this.#db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
    if (version === 11) {
      this.#transaction(() => {
        if (!this.#columnExists("market_capsules", "contract_rev")) {
          this.#db.exec("ALTER TABLE market_capsules ADD COLUMN contract_rev INTEGER");
        }
        if (!this.#columnExists("market_capsules", "checks_json")) {
          this.#db.exec("ALTER TABLE market_capsules ADD COLUMN checks_json TEXT");
        }
        this.#db.exec(`
          CREATE TABLE IF NOT EXISTS contract_revisions (
            rev INTEGER PRIMARY KEY CHECK(rev>0),
            confirmed_at TEXT NOT NULL,
            source TEXT NOT NULL CHECK(source IN ('compiled','compiled_edited','manual')),
            slugs_json TEXT NOT NULL,
            kinds_json TEXT NOT NULL
          ) STRICT;
          CREATE INDEX IF NOT EXISTS contract_revisions_confirmed_idx ON contract_revisions(confirmed_at);
          CREATE TABLE IF NOT EXISTS fit_evaluation_history (
            owner_key TEXT NOT NULL,
            vacancy_id TEXT NOT NULL,
            contract_rev INTEGER NOT NULL,
            evaluated_at TEXT NOT NULL,
            checks_json TEXT NOT NULL,
            derived_route TEXT,
            route_conflict INTEGER NOT NULL CHECK(route_conflict IN (0,1)),
            PRIMARY KEY(owner_key,vacancy_id,contract_rev,evaluated_at)
          ) STRICT;
          CREATE INDEX IF NOT EXISTS fit_evaluation_history_range_idx ON fit_evaluation_history(evaluated_at,contract_rev);
          PRAGMA user_version=12;
        `);
      });
    }
    version = Number(this.#db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
    if (version === 12) {
      this.#transaction(() => {
        /* Описания проверок целиком: слаг и жёсткость уже лежат рядом, но
           дашборду нужны имя, фраза, тип измерения и ступени — иначе карточку
           не из чего собрать. Старые ревизии остаются с NULL и читаются как
           бинарные проверки без фраз. */
        if (!this.#columnExists("contract_revisions", "checks_meta_json")) {
          this.#db.exec("ALTER TABLE contract_revisions ADD COLUMN checks_meta_json TEXT");
        }
        this.#db.exec("PRAGMA user_version=13");
      });
    }
    version = Number(this.#db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
    if (version === 13) {
      this.#transaction(() => {
        /* Оценки по личным критериям переезжают из общего свёртка в колонки:
           по колонке на проверку, рядом — ступень, число или область. Старые
           строки переносятся один в один, свёрток после этого не нужен. */
        for (const [rev, checks] of this.#readContractCheckMeta()) {
          if (rev > 0) this.#ensureCheckColumns(checks);
        }
        if (this.#columnExists("market_capsules", "checks_json")) {
          const rows = this.#db.prepare("SELECT owner_key,vacancy_id,contract_rev,checks_json FROM market_capsules WHERE checks_json IS NOT NULL").all() as SqlRow[];
          for (const row of rows) {
            this.#writeCheckColumns(String(row.owner_key), String(row.vacancy_id), marketHistoryChecks(row));
          }
          this.#db.exec("ALTER TABLE market_capsules DROP COLUMN checks_json");
          this.#checkColumns = null;
        }
        this.#db.exec("PRAGMA user_version=14");
      });
    }
    version = Number(this.#db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
    if (version === 14) {
      this.#transaction(() => {
        /* Реестр имён: имена критериев придумывает ИИ по рассказу кандидата,
           и колонка с накопленной статистикой живёт дольше той ревизии, в
           которой имя появилось. Без реестра старая колонка осталась бы
           безымянной. */
        this.#db.exec(`
          CREATE TABLE IF NOT EXISTS contract_check_names (
            slug TEXT PRIMARY KEY,
            label TEXT NOT NULL,
            measurement TEXT NOT NULL,
            first_seen_at TEXT NOT NULL,
            last_seen_at TEXT NOT NULL
          ) STRICT;
        `);
        for (const [, checks] of this.#readContractCheckMeta()) {
          this.#recordCheckNames(checks, "1970-01-01T00:00:00.000Z");
        }
        this.#db.exec("PRAGMA user_version=15");
      });
    }
  }

  #migrateVacancyAttemptsV5(): void {
    this.#transaction(() => {
      const hasLegacyRows = this.#tableExists("vacancy_attempts");
      if (hasLegacyRows) this.#db.exec("ALTER TABLE vacancy_attempts RENAME TO vacancy_attempts_v4");
      this.#db.exec(`
        CREATE TABLE vacancy_attempts_v5 (
          owner_key TEXT NOT NULL,
          session_id TEXT NOT NULL REFERENCES autoapply_sessions(session_id) ON DELETE CASCADE,
          hh_subject_hash TEXT, response_policy TEXT NOT NULL,
          vacancy_id TEXT NOT NULL, employer_id TEXT, collected_at TEXT NOT NULL, evaluated_at TEXT, route TEXT, terminal_kind TEXT,
          resume_key TEXT, salary_raw TEXT, salary_minimum INTEGER, salary_maximum INTEGER, salary_midpoint INTEGER,
          salary_currency TEXT, salary_period TEXT, salary_gross INTEGER, applied_at TEXT, viewed_at TEXT, contacted_at TEXT,
          interview_at TEXT, offer_at TEXT, PRIMARY KEY(owner_key, vacancy_id)
        ) STRICT;
      `);
      if (hasLegacyRows) {
        this.#db.exec(`
          INSERT INTO vacancy_attempts_v5 (
            owner_key, session_id, hh_subject_hash, response_policy, vacancy_id, employer_id, collected_at, evaluated_at,
            route, terminal_kind, resume_key, salary_raw, salary_minimum, salary_maximum, salary_midpoint, salary_currency,
            salary_period, salary_gross, applied_at, viewed_at, contacted_at, interview_at, offer_at
          )
          SELECT CASE WHEN sessions.hh_subject_hash IS NOT NULL THEN 'subject:' || sessions.hh_subject_hash ELSE 'space:' || sessions.account_space_hash END,
            attempts.session_id, sessions.hh_subject_hash, sessions.response_policy, attempts.vacancy_id, attempts.employer_id,
            attempts.collected_at, attempts.evaluated_at, attempts.route, attempts.terminal_kind, attempts.resume_key,
            attempts.salary_raw, attempts.salary_minimum, attempts.salary_maximum, attempts.salary_midpoint,
            attempts.salary_currency, attempts.salary_period, attempts.salary_gross, attempts.applied_at, attempts.viewed_at,
            attempts.contacted_at, attempts.interview_at, attempts.offer_at
          FROM vacancy_attempts_v4 AS attempts JOIN autoapply_sessions AS sessions USING(session_id)
          WHERE 1 ORDER BY attempts.collected_at, attempts.evaluated_at, attempts.session_id
          ON CONFLICT(owner_key, vacancy_id) DO UPDATE SET
            session_id=CASE WHEN (vacancy_attempts_v5.applied_at IS NULL AND excluded.applied_at IS NOT NULL)
              OR (vacancy_attempts_v5.evaluated_at IS NULL AND excluded.evaluated_at IS NOT NULL)
              THEN excluded.session_id ELSE vacancy_attempts_v5.session_id END,
            hh_subject_hash=COALESCE(vacancy_attempts_v5.hh_subject_hash, excluded.hh_subject_hash),
            response_policy=CASE WHEN (vacancy_attempts_v5.applied_at IS NULL AND excluded.applied_at IS NOT NULL)
              OR (vacancy_attempts_v5.evaluated_at IS NULL AND excluded.evaluated_at IS NOT NULL)
              THEN excluded.response_policy ELSE vacancy_attempts_v5.response_policy END,
            employer_id=COALESCE(vacancy_attempts_v5.employer_id, excluded.employer_id),
            collected_at=MIN(vacancy_attempts_v5.collected_at, excluded.collected_at),
            evaluated_at=COALESCE(MIN(vacancy_attempts_v5.evaluated_at, excluded.evaluated_at), vacancy_attempts_v5.evaluated_at, excluded.evaluated_at),
            route=CASE WHEN (vacancy_attempts_v5.applied_at IS NULL AND excluded.applied_at IS NOT NULL)
              OR (vacancy_attempts_v5.evaluated_at IS NULL AND excluded.evaluated_at IS NOT NULL)
              THEN excluded.route ELSE COALESCE(vacancy_attempts_v5.route, excluded.route) END,
            terminal_kind=CASE WHEN vacancy_attempts_v5.applied_at IS NULL AND excluded.applied_at IS NOT NULL
              THEN excluded.terminal_kind ELSE COALESCE(vacancy_attempts_v5.terminal_kind, excluded.terminal_kind) END,
            resume_key=COALESCE(vacancy_attempts_v5.resume_key, excluded.resume_key),
            salary_raw=NULL,
            salary_minimum=COALESCE(vacancy_attempts_v5.salary_minimum, excluded.salary_minimum),
            salary_maximum=COALESCE(vacancy_attempts_v5.salary_maximum, excluded.salary_maximum),
            salary_midpoint=COALESCE(vacancy_attempts_v5.salary_midpoint, excluded.salary_midpoint),
            salary_currency=COALESCE(vacancy_attempts_v5.salary_currency, excluded.salary_currency),
            salary_period=COALESCE(vacancy_attempts_v5.salary_period, excluded.salary_period),
            salary_gross=COALESCE(vacancy_attempts_v5.salary_gross, excluded.salary_gross),
            applied_at=COALESCE(MIN(vacancy_attempts_v5.applied_at, excluded.applied_at), vacancy_attempts_v5.applied_at, excluded.applied_at),
            viewed_at=COALESCE(MIN(vacancy_attempts_v5.viewed_at, excluded.viewed_at), vacancy_attempts_v5.viewed_at, excluded.viewed_at),
            contacted_at=COALESCE(MIN(vacancy_attempts_v5.contacted_at, excluded.contacted_at), vacancy_attempts_v5.contacted_at, excluded.contacted_at),
            interview_at=COALESCE(MIN(vacancy_attempts_v5.interview_at, excluded.interview_at), vacancy_attempts_v5.interview_at, excluded.interview_at),
            offer_at=COALESCE(MIN(vacancy_attempts_v5.offer_at, excluded.offer_at), vacancy_attempts_v5.offer_at, excluded.offer_at);
          DROP TABLE vacancy_attempts_v4;
        `);
      }
      this.#db.exec(`
        ALTER TABLE vacancy_attempts_v5 RENAME TO vacancy_attempts;
        CREATE INDEX vacancy_attempts_range_idx ON vacancy_attempts(collected_at, evaluated_at);
        CREATE INDEX vacancy_attempts_vacancy_idx ON vacancy_attempts(vacancy_id);
        CREATE INDEX vacancy_attempts_subject_range_idx ON vacancy_attempts(hh_subject_hash, collected_at);
        PRAGMA user_version=5;
      `);
    });
  }

  #migrateQueryIndexesV6(): void {
    this.#transaction(() => this.#db.exec(`
      CREATE INDEX vacancy_attempts_evaluated_idx ON vacancy_attempts(evaluated_at) WHERE evaluated_at IS NOT NULL;
      CREATE INDEX vacancy_attempts_applied_idx ON vacancy_attempts(applied_at) WHERE applied_at IS NOT NULL AND resume_key IS NOT NULL;
      PRAGMA user_version=6;
    `));
  }

  // Provider negotiations observed on HH prove that applications exist even when this
  // install never confirmed a submit locally. v7 lets vacancy_attempts hold such rows
  // (session_id becomes nullable) and replays already-archived stage events and
  // recruiter messages so the funnel reflects HH reality immediately after upgrade.
  #migrateProviderFunnelV7(): void {
    this.#transaction(() => {
      this.#db.exec("PRAGMA defer_foreign_keys=ON");
      this.#db.exec(`
        CREATE TABLE vacancy_attempts_v7 (
          owner_key TEXT NOT NULL,
          session_id TEXT REFERENCES autoapply_sessions(session_id) ON DELETE CASCADE,
          hh_subject_hash TEXT, response_policy TEXT NOT NULL,
          vacancy_id TEXT NOT NULL, employer_id TEXT, collected_at TEXT NOT NULL, evaluated_at TEXT, route TEXT, terminal_kind TEXT,
          resume_key TEXT, salary_raw TEXT, salary_minimum INTEGER, salary_maximum INTEGER, salary_midpoint INTEGER,
          salary_currency TEXT, salary_period TEXT, salary_gross INTEGER, applied_at TEXT, viewed_at TEXT, contacted_at TEXT,
          interview_at TEXT, offer_at TEXT, PRIMARY KEY(owner_key, vacancy_id)
        ) STRICT;
      `);
      // Preparing DML against the new table requires a well-formed parent key;
      // degenerate legacy sidecars without one hold no rows worth copying.
      if (this.#columnExists("autoapply_sessions", "session_id")) {
        this.#db.exec("INSERT INTO vacancy_attempts_v7 SELECT * FROM vacancy_attempts");
      }
      this.#db.exec(`
        DROP TABLE vacancy_attempts;
        ALTER TABLE vacancy_attempts_v7 RENAME TO vacancy_attempts;
        CREATE INDEX vacancy_attempts_range_idx ON vacancy_attempts(collected_at, evaluated_at);
        CREATE INDEX vacancy_attempts_vacancy_idx ON vacancy_attempts(vacancy_id);
        CREATE INDEX vacancy_attempts_subject_range_idx ON vacancy_attempts(hh_subject_hash, collected_at);
        CREATE INDEX vacancy_attempts_evaluated_idx ON vacancy_attempts(evaluated_at) WHERE evaluated_at IS NOT NULL;
        CREATE INDEX vacancy_attempts_applied_idx ON vacancy_attempts(applied_at) WHERE applied_at IS NOT NULL AND resume_key IS NOT NULL;
      `);
      if (this.#columnExists("message_facts", "vacancy_id")) {
        this.#db.exec("CREATE INDEX IF NOT EXISTS message_facts_vacancy_idx ON message_facts(vacancy_id) WHERE vacancy_id IS NOT NULL");
      }
      // Degenerate legacy sidecars may lack fact columns entirely; they hold no
      // provider history worth replaying.
      const events = this.#columnExists("opportunity_stage_events", "vacancy_id")
        ? this.#db.prepare(`SELECT account_space_hash, hh_subject_hash, vacancy_id, employer_id, resume_key, stage, occurred_at
          FROM opportunity_stage_events WHERE vacancy_id IS NOT NULL ORDER BY occurred_at, event_key`).all() as SqlRow[]
        : [];
      for (const event of events) {
        const stage = String(event.stage);
        const hhSubjectHash = nullableText(event.hh_subject_hash);
        const accountSpaceHash = String(event.account_space_hash);
        const ownerKey = candidateVacancyOwnerKey(hhSubjectHash, accountSpaceHash);
        const occurredAt = String(event.occurred_at);
        const vacancyKey = String(event.vacancy_id);
        if (APPLIED_IMPLYING_STAGES.has(stage)) {
          this.#seedProviderApplied({
            ownerKey, hhSubjectHash, accountSpaceHash, vacancyKey,
            employerKey: nullableText(event.employer_id), resumeKey: nullableText(event.resume_key), occurredAt,
          });
        }
      }
      if (this.#columnExists("message_facts", "vacancy_id")) this.#reconcileContactedFromMessagesLegacy();
      this.#db.exec("PRAGMA user_version=7");
    });
  }

  #migrateUnifiedFunnelV8(): void {
    this.#transaction(() => {
      for (const column of ["reaction_at", "replied_at", "human_message_at", "external_link_at"]) {
        if (!this.#columnExists("vacancy_attempts", column)) this.#db.exec(`ALTER TABLE vacancy_attempts ADD COLUMN ${column} TEXT`);
      }
      if (!this.#tableExists("resume_view_facts") || !this.#columnExists("resume_view_facts", "event_key")) {
        this.#db.exec("DROP TABLE IF EXISTS resume_view_facts");
        this.#db.exec(`CREATE TABLE resume_view_facts (
          event_key TEXT PRIMARY KEY, account_space_hash TEXT NOT NULL, hh_subject_hash TEXT, resume_key TEXT NOT NULL, employer_id TEXT,
          company_key TEXT NOT NULL, occurred_at TEXT NOT NULL, view_count INTEGER NOT NULL, approximate INTEGER NOT NULL
        ) STRICT`);
      }
      if (!this.#tableExists("message_facts") || !this.#columnExists("message_facts", "event_key")) {
        this.#db.exec("DROP TABLE IF EXISTS message_facts");
        this.#db.exec(`CREATE TABLE message_facts (
          event_key TEXT PRIMARY KEY, account_space_hash TEXT NOT NULL, hh_subject_hash TEXT, chat_key TEXT NOT NULL, vacancy_id TEXT,
          employer_id TEXT, company_key TEXT NOT NULL, actor_kind TEXT NOT NULL, counts_as_interest INTEGER NOT NULL,
          has_external_link INTEGER NOT NULL DEFAULT 0, occurred_at TEXT NOT NULL
        ) STRICT`);
      } else if (!this.#columnExists("message_facts", "has_external_link")) {
        this.#db.exec("ALTER TABLE message_facts ADD COLUMN has_external_link INTEGER NOT NULL DEFAULT 0");
      }
      if (!this.#tableExists("opportunity_stage_events") || !this.#columnExists("opportunity_stage_events", "event_key")) {
        this.#db.exec("DROP TABLE IF EXISTS opportunity_stage_events");
        this.#db.exec(`CREATE TABLE opportunity_stage_events (
          event_key TEXT PRIMARY KEY, opportunity_key TEXT NOT NULL, account_space_hash TEXT NOT NULL, hh_subject_hash TEXT, vacancy_id TEXT,
          employer_id TEXT, company_key TEXT NOT NULL, resume_key TEXT, stage TEXT NOT NULL, occurred_at TEXT NOT NULL,
          precision TEXT NOT NULL
        ) STRICT`);
      }
      this.#db.exec(`
        CREATE TABLE IF NOT EXISTS opportunity_stage_evidence (
          event_key TEXT PRIMARY KEY,
          account_space_hash TEXT NOT NULL,
          hh_subject_hash TEXT,
          vacancy_id TEXT NOT NULL,
          stage TEXT NOT NULL,
          source TEXT NOT NULL,
          active INTEGER NOT NULL,
          occurred_at TEXT NOT NULL
        ) STRICT;
        CREATE INDEX IF NOT EXISTS resume_view_range_idx ON resume_view_facts(occurred_at);
        CREATE INDEX IF NOT EXISTS resume_view_subject_range_idx ON resume_view_facts(hh_subject_hash, occurred_at);
        CREATE INDEX IF NOT EXISTS message_range_idx ON message_facts(occurred_at);
        CREATE INDEX IF NOT EXISTS message_subject_range_idx ON message_facts(hh_subject_hash, occurred_at);
        CREATE INDEX IF NOT EXISTS opportunity_stage_range_idx ON opportunity_stage_events(occurred_at);
        CREATE INDEX IF NOT EXISTS opportunity_stage_subject_range_idx ON opportunity_stage_events(hh_subject_hash, occurred_at);
        CREATE INDEX IF NOT EXISTS resume_view_funnel_idx ON resume_view_facts(hh_subject_hash, employer_id, resume_key, occurred_at);
        CREATE INDEX IF NOT EXISTS message_funnel_idx ON message_facts(hh_subject_hash, vacancy_id, occurred_at) WHERE vacancy_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS opportunity_stage_funnel_idx ON opportunity_stage_events(hh_subject_hash, vacancy_id, occurred_at) WHERE vacancy_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS opportunity_stage_evidence_funnel_idx ON opportunity_stage_evidence(hh_subject_hash, vacancy_id, occurred_at);
        PRAGMA user_version=8;
      `);
      this.#reconcileMessageSignals();
      const stageRows = this.#db.prepare(`SELECT account_space_hash, hh_subject_hash, vacancy_id, stage, occurred_at
        FROM opportunity_stage_events WHERE vacancy_id IS NOT NULL ORDER BY occurred_at, event_key`).all() as SqlRow[];
      for (const row of stageRows) {
        this.#advanceVacancyReactionFromProviderStage(
          candidateVacancyOwnerKey(nullableText(row.hh_subject_hash), String(row.account_space_hash)),
          String(row.vacancy_id),
          String(row.stage),
          String(row.occurred_at),
          nullableText(row.hh_subject_hash),
        );
      }
    });
  }

  /*
    Колонка на критерий.

    Требования кандидата разбирает ИИ на этапе сбора правил, и ровно тогда же
    под них закладываются колонки: вердикт есть у каждой проверки, а рядом —
    ступень, число или область, смотря чем эту проверку меряют. Обработка
    вакансий колонки наполняет, дашборд их читает и ничего не вычисляет.

    Имена колонок безопасны по построению: слаг приходит из закрытого списка
    шаблонов либо имеет вид custom_N, произвольного текста здесь быть не может.
  */
  #checkColumns: Set<string> | null = null;

  #knownCheckColumns(): Set<string> {
    if (!this.#checkColumns) {
      this.#checkColumns = new Set((this.#db.prepare("PRAGMA table_info(market_capsules)").all() as SqlRow[])
        .map((row) => String(row.name))
        .filter((name) => name.startsWith(CHECK_COLUMN_PREFIX)));
    }
    return this.#checkColumns;
  }

  /*
    Наполнение колонок при обработке вакансии. Заодно чистятся колонки
    проверок, которых в этой оценке нет: строка описывает ровно одну ревизию
    контракта, и остатки от прошлых требований в ней жить не должны.
  */
  #writeCheckColumns(ownerKey: string, vacancyKey: string, checks: readonly MarketCheck[] | null): void {
    this.#ensureCheckColumns((checks ?? []).map((check) => ({ slug: check.slug, measurement: measurementOfObservation(check) })));
    const known = this.#knownCheckColumns();
    if (!known.size) return;
    const values = new Map<string, string | number | null>([...known].map((column) => [column, null]));
    for (const check of checks ?? []) {
      if (!isFitContractSlug(check.slug)) continue;
      const measurement = measurementOfObservation(check);
      values.set(checkVerdictColumn(check.slug), check.verdict);
      const column = checkObservationColumn(check.slug, measurement);
      if (column) values.set(column, check.band ?? check.value ?? check.tag ?? null);
    }
    const columns = [...values.keys()];
    this.#db.prepare(`UPDATE market_capsules SET ${columns.map((column) => `${column}=?`).join(",")}
      WHERE owner_key=? AND vacancy_id=?`)
      .run(...columns.map((column) => values.get(column) ?? null), ownerKey, vacancyKey);
  }

  #ensureCheckColumns(checks: readonly { slug: string; measurement: FitContractMeasurement }[]): void {
    const known = this.#knownCheckColumns();
    for (const check of checks) {
      if (!isFitContractSlug(check.slug)) continue;
      for (const column of checkColumnsFor(check.slug, check.measurement)) {
        if (known.has(column.name)) continue;
        /* Имена критериев придумывает ИИ, поэтому колонки могут копиться от
           ревизии к ревизии. Упереться в предел SQLite молча нельзя: лучше
           внятная ошибка, чем испорченная таблица. */
        if (known.size >= MAX_CHECK_COLUMNS) throw new Error("candidate_crm_situation_check_columns_exhausted");
        this.#db.exec(`ALTER TABLE market_capsules ADD COLUMN ${column.name} ${column.type}`);
        known.add(column.name);
      }
    }
  }

  /*
    Имя критерия переживает контракт: ревизия может уйти, а колонка с
    накопленной статистикой остаётся. Реестр помнит, что это имя значило, —
    иначе на дашборде по старой ревизии остался бы голый машинный слаг.
  */
  #recordCheckNames(checks: readonly { slug: string; label: string; measurement: FitContractMeasurement }[], seenAt: string): void {
    const upsert = this.#db.prepare(`INSERT INTO contract_check_names(slug,label,measurement,first_seen_at,last_seen_at)
      VALUES(?,?,?,?,?)
      ON CONFLICT(slug) DO UPDATE SET label=excluded.label, measurement=excluded.measurement, last_seen_at=excluded.last_seen_at`);
    for (const check of checks) {
      if (!isFitContractSlug(check.slug)) continue;
      upsert.run(check.slug, check.label.slice(0, 40), check.measurement, seenAt, seenAt);
    }
  }

  #readCheckNames(): Map<string, { label: string; measurement: FitContractMeasurement }> {
    if (!this.#tableExists("contract_check_names")) return new Map();
    return new Map((this.#db.prepare("SELECT slug,label,measurement FROM contract_check_names").all() as SqlRow[])
      .map((row) => [String(row.slug), {
        label: String(row.label),
        measurement: FIT_CONTRACT_MEASUREMENTS.includes(row.measurement as FitContractMeasurement)
          ? row.measurement as FitContractMeasurement : "binary",
      }]));
  }

  #tableExists(table: string): boolean {
    return Boolean(this.#db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table));
  }

  #columnExists(table: string, column: string): boolean {
    return this.#tableExists(table) && (this.#db.prepare(`PRAGMA table_info(${table})`).all() as SqlRow[]).some((row) => row.name === column);
  }

  #rehashColumn(table: string, column: string): void {
    if (!this.#columnExists(table, column)) return;
    const rows = this.#db.prepare(`SELECT rowid, ${column} AS value FROM ${table} WHERE ${column} IS NOT NULL`).all() as SqlRow[];
    const update = this.#db.prepare(`UPDATE ${table} SET ${column}=? WHERE rowid=?`);
    for (const row of rows) {
      const value = String(row.value);
      update.run(isPseudonymousId(value) ? value : hashId(value), Number(row.rowid));
    }
  }

  #transaction(work: () => void): void {
    this.#db.exec("BEGIN IMMEDIATE");
    try { work(); this.#db.exec("COMMIT"); } catch (error) { this.#db.exec("ROLLBACK"); throw error; }
  }

  #upsertVacancy(input: {
    sessionId: string; ownerKey: string; hhSubjectHash: string | null; responsePolicy: string;
    vacancyId: string; employerId?: string | null; collectedAt: string; evaluatedAt?: string | null;
    route?: string | null; terminalKind?: string | null; resumeKey?: string | null; salaryRaw?: string | null;
    salaryMinimum?: number | null; salaryMaximum?: number | null; salaryMidpoint?: number | null; salaryCurrency?: string | null;
    salaryPeriod?: string | null; salaryGross?: number | null; appliedAt?: string | null;
  }): void {
    const sessionKey = hashId(input.sessionId);
    const vacancyKey = hashId(input.vacancyId);
    const employerKey = input.employerId ? hashId(input.employerId) : null;
    this.#db.prepare(`INSERT INTO vacancy_attempts (
      owner_key, session_id, hh_subject_hash, response_policy, vacancy_id, employer_id, collected_at, evaluated_at, route, terminal_kind, resume_key,
      salary_raw, salary_minimum, salary_maximum, salary_midpoint, salary_currency, salary_period, salary_gross, applied_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(owner_key, vacancy_id) DO UPDATE SET
      session_id=CASE WHEN (vacancy_attempts.applied_at IS NULL AND excluded.applied_at IS NOT NULL)
        OR (vacancy_attempts.evaluated_at IS NULL AND excluded.evaluated_at IS NOT NULL)
        THEN excluded.session_id ELSE vacancy_attempts.session_id END,
      hh_subject_hash=COALESCE(vacancy_attempts.hh_subject_hash, excluded.hh_subject_hash),
      response_policy=CASE WHEN (vacancy_attempts.applied_at IS NULL AND excluded.applied_at IS NOT NULL)
        OR (vacancy_attempts.evaluated_at IS NULL AND excluded.evaluated_at IS NOT NULL)
        THEN excluded.response_policy ELSE vacancy_attempts.response_policy END,
      employer_id=COALESCE(vacancy_attempts.employer_id, excluded.employer_id),
      collected_at=MIN(excluded.collected_at, vacancy_attempts.collected_at),
      evaluated_at=COALESCE(vacancy_attempts.evaluated_at, excluded.evaluated_at),
      route=CASE WHEN (vacancy_attempts.applied_at IS NULL AND excluded.applied_at IS NOT NULL)
        OR (vacancy_attempts.evaluated_at IS NULL AND excluded.evaluated_at IS NOT NULL)
        THEN excluded.route ELSE COALESCE(vacancy_attempts.route, excluded.route) END,
      terminal_kind=CASE WHEN vacancy_attempts.applied_at IS NULL AND excluded.applied_at IS NOT NULL
        THEN excluded.terminal_kind ELSE COALESCE(vacancy_attempts.terminal_kind, excluded.terminal_kind) END,
      resume_key=COALESCE(vacancy_attempts.resume_key, excluded.resume_key), salary_raw=NULL,
      salary_minimum=COALESCE(vacancy_attempts.salary_minimum, excluded.salary_minimum),
      salary_maximum=COALESCE(vacancy_attempts.salary_maximum, excluded.salary_maximum),
      salary_midpoint=COALESCE(vacancy_attempts.salary_midpoint, excluded.salary_midpoint),
      salary_currency=COALESCE(vacancy_attempts.salary_currency, excluded.salary_currency), salary_period=COALESCE(vacancy_attempts.salary_period, excluded.salary_period),
      salary_gross=COALESCE(vacancy_attempts.salary_gross, excluded.salary_gross), applied_at=COALESCE(vacancy_attempts.applied_at, excluded.applied_at)`).run(
      input.ownerKey, sessionKey, input.hhSubjectHash, input.responsePolicy, vacancyKey, employerKey, input.collectedAt,
      input.evaluatedAt ?? null, input.route ?? null, input.terminalKind ?? null, input.resumeKey ?? null, null,
      input.salaryMinimum ?? null, input.salaryMaximum ?? null,
      input.salaryMidpoint ?? null, input.salaryCurrency ?? null, input.salaryPeriod ?? null, input.salaryGross ?? null, input.appliedAt ?? null,
    );
  }

  #upsertMarketCapsule(
    ownerKey: string,
    vacancyId: string,
    evaluatedAt: string,
    employerId: string | null,
    stage1: Stage1RouteFitCapsule,
    contractRev: number | null,
  ): void {
    const pay = stage1.pay;
    const facts = stage1.facts;
    const fit = stage1.fitDetail;
    const contractChecks = stage1.fitContractDetail?.checks.map(({ slug, verdict, band, value, tag }) =>
      ({ slug, verdict, ...(band ? { band } : {}), ...(value === undefined ? {} : { value }), ...(tag ? { tag } : {}) })) ?? null;
    const contractChecksJson = contractChecks ? JSON.stringify(contractChecks) : null;
    this.#db.prepare(`INSERT INTO market_capsules (
      owner_key, vacancy_id, evaluated_at, employer_key, diagnostics, contract_rev, buy_primary, buy_secondary, floor, typical, dream, cur, net, trust,
      strings, perk_tags, format, biz, seller, load, check_remote, check_base_pay, check_no_pure_commission,
      check_halal, check_leverage, check_role_feasible, check_workload, odds, reasons, derived_route, route_conflict
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(owner_key, vacancy_id) DO UPDATE SET
      evaluated_at=excluded.evaluated_at, employer_key=COALESCE(excluded.employer_key, market_capsules.employer_key),
      diagnostics=excluded.diagnostics, contract_rev=excluded.contract_rev,
      buy_primary=excluded.buy_primary, buy_secondary=excluded.buy_secondary,
      floor=excluded.floor, typical=excluded.typical, dream=excluded.dream, cur=excluded.cur, net=excluded.net,
      trust=excluded.trust, strings=excluded.strings, perk_tags=excluded.perk_tags, format=excluded.format,
      biz=excluded.biz, seller=excluded.seller, load=excluded.load, check_remote=excluded.check_remote,
      check_base_pay=excluded.check_base_pay, check_no_pure_commission=excluded.check_no_pure_commission,
      check_halal=excluded.check_halal, check_leverage=excluded.check_leverage,
      check_role_feasible=excluded.check_role_feasible, check_workload=excluded.check_workload,
      odds=excluded.odds, reasons=excluded.reasons, derived_route=excluded.derived_route,
      route_conflict=excluded.route_conflict`).run(
      ownerKey,
      hashId(vacancyId),
      evaluatedAt,
      employerId ? hashId(employerId) : null,
      JSON.stringify(stage1.diagnostics ?? []),
      contractRev,
      pay?.buy[0] ?? null,
      pay?.buy[1] ?? null,
      pay?.floor ?? null,
      pay?.typical ?? null,
      pay?.dream ?? null,
      pay?.currency ?? null,
      pay?.net === null || pay?.net === undefined ? null : pay.net ? 1 : 0,
      pay?.trust ?? null,
      JSON.stringify(pay?.strings ?? []),
      JSON.stringify(pay?.perks.map((perk) => perk.tag) ?? []),
      facts?.format ?? null,
      facts?.business ?? null,
      facts?.seller ?? null,
      JSON.stringify(facts?.load ?? []),
      fit?.remote ?? null,
      fit?.basePay ?? null,
      fit?.noPureCommission ?? null,
      fit?.halal ?? null,
      fit?.leverage ?? null,
      fit?.roleFeasible ?? null,
      fit?.workload ?? null,
      stage1.fitContractDetail?.odds ?? fit?.odds ?? null,
      JSON.stringify(fit?.reasons ?? []),
      stage1.derivedRoute ?? null,
      stage1.diagnostics?.includes("route_checks_conflict") ? 1 : 0,
    );
    this.#writeCheckColumns(ownerKey, hashId(vacancyId), contractChecks);
    if (contractRev && contractChecksJson) {
      this.#db.prepare(`INSERT OR IGNORE INTO fit_evaluation_history(
        owner_key,vacancy_id,contract_rev,evaluated_at,checks_json,derived_route,route_conflict
      ) VALUES(?,?,?,?,?,?,?)`).run(
        ownerKey,
        hashId(vacancyId),
        contractRev,
        evaluatedAt,
        contractChecksJson,
        stage1.derivedRoute ?? null,
        stage1.diagnostics?.includes("route_checks_conflict") ? 1 : 0,
      );
    }
  }

  #ingestResumeViewSnapshots(entities: readonly CandidateCrmEntityInput[], subjectKeys: ReadonlyMap<string, string>): void {
    const authoritative = new Map<string, { accountHash: string; subjectHash: string | null; resumeHash: string; resumeKey: string }>();
    for (const entity of entities) {
      const resumeHash = nullableText(entity.payload.resumeHash);
      if (entity.entityType !== "resume_metric_snapshot" || entity.payload.historySnapshotComplete !== true
        || entity.payload.sourceSurface !== "resume_history"
        || entity.payload.sourceCompleteness !== "complete" && entity.payload.sourceCompleteness !== "empty_confirmed"
        || !resumeHash) continue;
      const subjectHash = subjectKeys.get(entity.accountSpaceId) ? hashId(subjectKeys.get(entity.accountSpaceId)!) : null;
      authoritative.set(`${entity.accountSpaceId}:${resumeHash}`, {
        accountHash: hashId(entity.accountSpaceId),
        subjectHash,
        resumeHash,
        resumeKey: hashId(resumeHash),
      });
    }
    for (const snapshot of authoritative.values()) {
      if (snapshot.subjectHash) {
        this.#db.prepare(`DELETE FROM resume_view_facts
          WHERE resume_key=? AND (hh_subject_hash=? OR (hh_subject_hash IS NULL AND account_space_hash=?))`)
          .run(snapshot.resumeKey, snapshot.subjectHash, snapshot.accountHash);
      } else {
        this.#db.prepare("DELETE FROM resume_view_facts WHERE resume_key=? AND hh_subject_hash IS NULL AND account_space_hash=?")
          .run(snapshot.resumeKey, snapshot.accountHash);
      }
    }
    for (const entity of entities) {
      const resumeHash = nullableText(entity.payload.resumeHash);
      const snapshot = resumeHash ? authoritative.get(`${entity.accountSpaceId}:${resumeHash}`) : null;
      if (entity.entityType === "resume_view" && snapshot && entity.payload.retracted !== true) this.#ingestResumeView(entity, snapshot.subjectHash);
    }
    const snapshots = new Map<string, {
      entities: CandidateCrmEntityInput[];
      latestObservedAt: number;
      subjectHash: string | null;
      accountHash: string;
      resumeKey: string;
      companyKey: string;
      from: string;
      to: string;
    }>();
    for (const entity of entities) {
      if (entity.entityType !== "resume_view") continue;
      const resumeHash = text(entity.payload.resumeHash);
      if (authoritative.has(`${entity.accountSpaceId}:${resumeHash}`)) continue;
      const date = nullableText(entity.payload.date);
      const range = date ? resumeViewDayRange(date) : null;
      if (!resumeHash || !range) continue;
      const view = record(entity.payload.view);
      const subjectHash = subjectKeys.get(entity.accountSpaceId) ? hashId(subjectKeys.get(entity.accountSpaceId)!) : null;
      const accountHash = hashId(entity.accountSpaceId);
      const resumeKey = hashId(resumeHash);
      const companyKey = this.#resolveCompanyKey(nullableText(view.employerId), nullableText(view.employerName));
      const key = `${subjectHash ?? `space:${accountHash}`}:${resumeKey}:${companyKey}:${range.from}`;
      const observedAt = Date.parse(entity.observedAt);
      const snapshot = snapshots.get(key);
      if (snapshot) {
        snapshot.entities.push(entity);
        snapshot.latestObservedAt = Math.max(snapshot.latestObservedAt, observedAt);
      } else {
        snapshots.set(key, {
          entities: [entity], latestObservedAt: observedAt, subjectHash, accountHash, resumeKey, companyKey,
          from: range.from, to: range.to,
        });
      }
    }
    for (const snapshot of snapshots.values()) {
      const current = snapshot.entities.filter((entity) => Date.parse(entity.observedAt) === snapshot.latestObservedAt);
      if (current.some((entity) => entity.payload.sourceCompleteness === "partial")) continue;
      if (snapshot.subjectHash) {
        this.#db.prepare(`DELETE FROM resume_view_facts
          WHERE (hh_subject_hash=? OR (hh_subject_hash IS NULL AND account_space_hash=?))
            AND resume_key=? AND company_key=? AND occurred_at>=? AND occurred_at<?`).run(
          snapshot.subjectHash, snapshot.accountHash, snapshot.resumeKey, snapshot.companyKey, snapshot.from, snapshot.to,
        );
      } else {
        this.#db.prepare(`DELETE FROM resume_view_facts
          WHERE hh_subject_hash IS NULL AND account_space_hash=?
            AND resume_key=? AND company_key=? AND occurred_at>=? AND occurred_at<?`).run(
          snapshot.accountHash, snapshot.resumeKey, snapshot.companyKey, snapshot.from, snapshot.to,
        );
      }
      for (const entity of current) this.#ingestResumeView(entity, snapshot.subjectHash);
    }
  }

  #ingestResumeView(entity: CandidateCrmEntityInput, hhSubjectHash: string | null): void {
    const view = record(entity.payload.view);
    const resumeHash = text(entity.payload.resumeHash);
    if (!resumeHash) return;
    // An HH date label that the parser could not understand is unknown history,
    // not a view that happened at collection time. Keep the encrypted source
    // row, but do not manufacture a false point on the analytics timeline.
    const date = nullableText(entity.payload.date);
    if (!date) return;
    const time = nullableText(view.time);
    const occurredAt = resumeViewOccurredAt(date, time);
    if (!occurredAt) return;
    const employerId = nullableText(view.employerId);
    const employerKey = employerId ? hashId(employerId) : null;
    const name = nullableText(view.employerName);
    const scopeKey = hhSubjectHash ?? hashId(entity.accountSpaceId);
    const exactInstance = entity.payload.precision === "exact" ? entity.entityKey.match(/:(\d+)$/u)?.[1] ?? null : null;
    const eventKey = hashId(`${scopeKey}:resume_view:${resumeHash}:${date}:${employerId ?? ""}:${name ?? ""}:${time ?? ""}:${exactInstance ?? ""}`);
    const resumeKey = hashId(resumeHash);
    const company = this.#resolveCompanyKey(employerId, name);
    if (entity.payload.retracted === true || view.count === 0) {
      this.#db.prepare(`DELETE FROM resume_view_facts
        WHERE ((? IS NULL AND hh_subject_hash IS NULL) OR hh_subject_hash=?)
          AND resume_key=? AND company_key=? AND occurred_at=? AND approximate=1`).run(
        hhSubjectHash, hhSubjectHash, resumeKey, company, occurredAt,
      );
      return;
    }
    const count = boundedInteger(view.count, 1, 10_000, 1);
    // Grouped/legacy rows are semantic snapshots and must deduplicate across a
    // moved Account Space. Exact disclosed rows carry a stable ordinal in their
    // main-store key; two real views can legitimately share the same minute.
    if (!exactInstance) this.#db.prepare(`DELETE FROM resume_view_facts WHERE event_key<>?
        AND ((? IS NULL AND hh_subject_hash IS NULL) OR hh_subject_hash=?)
        AND resume_key=? AND company_key=? AND occurred_at=? AND view_count=? AND approximate=?`).run(
        eventKey, hhSubjectHash, hhSubjectHash, resumeKey, company, occurredAt, count, count > 1 || !time ? 1 : 0,
      );
    this.#db.prepare(`INSERT INTO resume_view_facts (event_key, account_space_hash, hh_subject_hash, resume_key, employer_id, company_key, occurred_at, view_count, approximate)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(event_key) DO UPDATE SET hh_subject_hash=COALESCE(excluded.hh_subject_hash, resume_view_facts.hh_subject_hash),
      account_space_hash=excluded.account_space_hash, employer_id=excluded.employer_id, company_key=excluded.company_key,
      occurred_at=excluded.occurred_at, view_count=excluded.view_count, approximate=excluded.approximate`).run(
      eventKey, hashId(entity.accountSpaceId), hhSubjectHash, resumeKey, employerKey, company, occurredAt, count, count > 1 || !time ? 1 : 0,
    );
  }

  #ingestMessage(entity: CandidateCrmEntityInput, links: ReadonlyMap<string, CrmLink>, hhSubjectHash: string | null): void {
    const actorKind = text(entity.payload.actorKind);
    if (!["candidate", "recruiter", "automation", "system"].includes(actorKind)) return;
    const chatId = text(entity.payload.chatId);
    const link = links.get(`${entity.accountSpaceId}:${chatId}`);
    const occurredAt = canonicalTimestamp(nullableText(entity.payload.createdAt) ?? entity.observedAt);
    const employerId = link?.employerId ?? null;
    const employerKey = employerId ? hashId(employerId) : null;
    const company = this.#resolveCompanyKey(employerId, link?.employerName ?? null);
    const countsAsInterest = messageCountsAsInterest(actorKind, entity.payload);
    const hasExternalLink = candidateCrmMessageHasExternalLink(entity.payload);
    const messageIdentity = nullableText(entity.payload.messageId) ?? `${occurredAt}:${actorKind}:${hashId(nullableText(entity.payload.text) ?? "")}`;
    const eventKey = hashId(`${hhSubjectHash ?? hashId(entity.accountSpaceId)}:message:${chatId}:${messageIdentity}`);
    const chatKey = hashId(chatId);
    const vacancyKey = link?.vacancyId ? hashId(link.vacancyId) : null;
    this.#db.prepare(`DELETE FROM message_facts WHERE event_key<>?
      AND ((? IS NULL AND hh_subject_hash IS NULL) OR hh_subject_hash=?)
      AND chat_key=? AND company_key=? AND occurred_at=? AND actor_kind=? AND counts_as_interest=?
      AND COALESCE(vacancy_id, '')=COALESCE(?, '')`).run(
      eventKey, hhSubjectHash, hhSubjectHash, chatKey, company, occurredAt, actorKind, countsAsInterest ? 1 : 0, vacancyKey,
    );
    this.#db.prepare(`INSERT INTO message_facts
      (event_key, account_space_hash, hh_subject_hash, chat_key, vacancy_id, employer_id, company_key, actor_kind, counts_as_interest, has_external_link, occurred_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(event_key) DO UPDATE SET
      account_space_hash=excluded.account_space_hash, hh_subject_hash=COALESCE(excluded.hh_subject_hash, message_facts.hh_subject_hash), vacancy_id=excluded.vacancy_id,
      employer_id=excluded.employer_id, company_key=excluded.company_key, actor_kind=excluded.actor_kind,
      counts_as_interest=excluded.counts_as_interest, has_external_link=excluded.has_external_link, occurred_at=excluded.occurred_at`).run(
      eventKey, hashId(entity.accountSpaceId), hhSubjectHash, chatKey, vacancyKey, employerKey, company, actorKind,
      countsAsInterest ? 1 : 0, hasExternalLink ? 1 : 0, occurredAt,
    );
    if ((actorKind === "recruiter" || actorKind === "automation") && link?.vacancyId) {
      const ownerKey = candidateVacancyOwnerKey(hhSubjectHash, hashId(entity.accountSpaceId));
      this.#advanceVacancyContacted(ownerKey, hashId(link.vacancyId), occurredAt, hhSubjectHash);
    }
  }

  #ingestChatApplications(
    entities: readonly CandidateCrmEntityInput[],
    links: ReadonlyMap<string, CrmLink>,
    subjectKeys: ReadonlyMap<string, string>,
    resumeHashesById: ReadonlyMap<string, string>,
  ): void {
    const firstByChat = new Map<string, { entity: CandidateCrmEntityInput; occurredAt: string }>();
    for (const entity of entities) {
      if (entity.entityType !== "message") continue;
      const chatId = nullableText(entity.payload.chatId);
      const actorKind = nullableText(entity.payload.actorKind);
      if (!chatId || !actorKind || actorKind === "system") continue;
      const occurredAt = canonicalTimestamp(nullableText(entity.payload.createdAt) ?? entity.observedAt);
      const key = `${entity.accountSpaceId}:${chatId}`;
      const current = firstByChat.get(key);
      if (!current || occurredAt < current.occurredAt) firstByChat.set(key, { entity, occurredAt });
    }
    for (const [key, first] of firstByChat) {
      const link = links.get(key);
      if (!link?.vacancyId || !link.historyComplete) continue;
      const actorKind = nullableText(first.entity.payload.actorKind);
      if (actorKind !== "candidate" && !link.applicantResponse) continue;
      const accountSpaceHash = hashId(first.entity.accountSpaceId);
      const hhSubjectHash = subjectKeys.get(first.entity.accountSpaceId) ? hashId(subjectKeys.get(first.entity.accountSpaceId)!) : null;
      const mappedResumeHash = link.resumeId ? resumeHashesById.get(`${first.entity.accountSpaceId}:${link.resumeId}`) ?? null : null;
      this.#seedProviderApplied({
        ownerKey: candidateVacancyOwnerKey(hhSubjectHash, accountSpaceHash),
        hhSubjectHash,
        accountSpaceHash,
        vacancyKey: hashId(link.vacancyId),
        employerKey: link.employerId ? hashId(link.employerId) : null,
        resumeKey: mappedResumeHash ? hashId(mappedResumeHash) : link.resumeId ? hashId(link.resumeId) : null,
        replaceResumeKey: mappedResumeHash !== null,
        occurredAt: first.occurredAt,
      });
    }
  }

  #ingestOpportunityStageEvidence(entity: CandidateCrmEntityInput, hhSubjectHash: string | null): void {
    const vacancyId = nullableText(entity.payload.vacancyId);
    const stage = entity.payload.stage === "negotiations" || entity.payload.stage === "offer" ? entity.payload.stage : null;
    const source = entity.payload.source === "user" || entity.payload.source === "ai" ? entity.payload.source : null;
    if (!vacancyId || !stage || !source || typeof entity.payload.active !== "boolean") return;
    if (source === "ai" && entity.payload.active && !validAiStageClassifier(entity.payload.classifier, entity.payload.evidenceRefs)) return;
    const occurredAt = canonicalTimestamp(nullableText(entity.payload.occurredAt) ?? entity.observedAt);
    const accountSpaceHash = hashId(entity.accountSpaceId);
    const vacancyKey = hashId(vacancyId);
    const ownerKey = candidateVacancyOwnerKey(hhSubjectHash, accountSpaceHash);
    if (entity.payload.active === true) {
      this.#seedProviderApplied({
        ownerKey,
        hhSubjectHash,
        accountSpaceHash,
        vacancyKey,
        employerKey: null,
        resumeKey: null,
        occurredAt,
      });
    }
    this.#db.prepare(`INSERT INTO opportunity_stage_evidence
      (event_key, account_space_hash, hh_subject_hash, vacancy_id, stage, source, active, occurred_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(event_key) DO UPDATE SET
        account_space_hash=excluded.account_space_hash,
        hh_subject_hash=COALESCE(excluded.hh_subject_hash, opportunity_stage_evidence.hh_subject_hash),
        vacancy_id=excluded.vacancy_id,
        stage=excluded.stage,
        source=excluded.source,
        active=excluded.active,
        occurred_at=excluded.occurred_at`).run(
      hashId(entity.entityKey), accountSpaceHash, hhSubjectHash, vacancyKey, stage, source,
      entity.payload.active ? 1 : 0, occurredAt,
    );
  }

  #ingestOpportunityStage(
    entity: CandidateCrmEntityInput,
    observedAt: string,
    hhSubjectHash: string | null,
    resumeHashesById: ReadonlyMap<string, string>,
  ): void {
    const opportunityId = nullableText(entity.payload.vacancyId) ?? nullableText(entity.payload.negotiationTopicId) ?? entity.entityKey;
    const opportunityKey = hashId(`${hhSubjectHash ?? hashId(entity.accountSpaceId)}:opportunity:${opportunityId}`);
    const stage = negotiationStage(entity.payload);
    const employerId = nullableText(entity.payload.employerId);
    const employerKey = employerId ? hashId(employerId) : null;
    const vacancyId = nullableText(entity.payload.vacancyId);
    const vacancyKey = vacancyId ? hashId(vacancyId) : null;
    const company = this.#resolveCompanyKey(employerId, nullableText(entity.payload.employerName));
    const resumeId = nullableText(entity.payload.resumeId);
    const mappedResumeHash = resumeId ? resumeHashesById.get(`${entity.accountSpaceId}:${resumeId}`) ?? null : null;
    const resumeKey = mappedResumeHash ? hashId(mappedResumeHash) : resumeId ? hashId(resumeId) : null;
    const accountSpaceHash = hashId(entity.accountSpaceId);
    const ownerKey = candidateVacancyOwnerKey(hhSubjectHash, accountSpaceHash);
    if (vacancyKey && APPLIED_IMPLYING_STAGES.has(stage)) {
      const createdAt = nullableText(entity.payload.createdAt);
      const providerAppliedAt = createdAt && Number.isFinite(Date.parse(createdAt))
        ? new Date(Date.parse(createdAt)).toISOString()
        : observedAt;
      // This runs even when the visible stage did not change. A later, richer HH
      // payload can therefore repair an applied_at that an older parser had only
      // approximated with the first synchronization timestamp.
      this.#seedProviderApplied({
        ownerKey, hhSubjectHash, accountSpaceHash, vacancyKey, employerKey, resumeKey,
        replaceResumeKey: mappedResumeHash !== null,
        occurredAt: providerAppliedAt,
      });
    }
    const previous = this.#db.prepare("SELECT stage FROM opportunity_latest_stage WHERE opportunity_key=?").get(opportunityKey)?.stage;
    if (previous === stage) return;
    this.#db.prepare(`DELETE FROM opportunity_stage_events WHERE opportunity_key<>?
      AND ((? IS NULL AND hh_subject_hash IS NULL) OR hh_subject_hash=?)
      AND company_key=? AND stage=? AND occurred_at=?
      AND COALESCE(vacancy_id, '')=COALESCE(?, '') AND COALESCE(resume_key, '')=COALESCE(?, '')`).run(
      opportunityKey, hhSubjectHash, hhSubjectHash, company, stage, observedAt, vacancyKey, resumeKey,
    );
    this.#db.prepare(`INSERT OR IGNORE INTO opportunity_stage_events
      (event_key, opportunity_key, account_space_hash, hh_subject_hash, vacancy_id, employer_id, company_key, resume_key, stage, occurred_at, precision)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      hashId(`${opportunityKey}:${stage}:${observedAt}`), opportunityKey, hashId(entity.accountSpaceId), hhSubjectHash, vacancyKey, employerKey,
      company, resumeKey,
      stage, observedAt, "first_observed_15m",
    );
    this.#db.prepare(`INSERT INTO opportunity_latest_stage (opportunity_key, account_space_hash, hh_subject_hash, stage, observed_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(opportunity_key) DO UPDATE SET account_space_hash=excluded.account_space_hash, hh_subject_hash=COALESCE(excluded.hh_subject_hash, opportunity_latest_stage.hh_subject_hash), stage=excluded.stage, observed_at=excluded.observed_at`).run(opportunityKey, hashId(entity.accountSpaceId), hhSubjectHash, stage, observedAt);
    if (!vacancyId) return;
    this.#advanceVacancyReactionFromProviderStage(ownerKey, vacancyKey!, stage, observedAt, hhSubjectHash);
  }

  // Ensures a vacancy row exists for a provider-observed application and seeds its
  // applied_at with the earliest observation. Never overwrites locally-confirmed
  // submit facts: on conflict only evidence gaps are filled.
  #seedProviderApplied(input: {
    ownerKey: string;
    hhSubjectHash: string | null;
    accountSpaceHash: string;
    vacancyKey: string;
    employerKey: string | null;
    resumeKey: string | null;
    replaceResumeKey?: boolean;
    occurredAt: string;
  }): void {
    const seedSetSql = `hh_subject_hash=COALESCE(hh_subject_hash, ?),
      employer_id=COALESCE(employer_id, ?),
      resume_key=CASE WHEN ?=1 THEN ? ELSE COALESCE(resume_key, ?) END,
      collected_at=MIN(collected_at, ?),
      applied_at=COALESCE(MIN(applied_at, ?), applied_at, ?)`;
    const seedValues = [
      input.hhSubjectHash, input.employerKey,
      input.replaceResumeKey ? 1 : 0, input.resumeKey, input.resumeKey,
      input.occurredAt, input.occurredAt, input.occurredAt,
    ];
    const exact = this.#db.prepare(`UPDATE vacancy_attempts SET ${seedSetSql}
      WHERE owner_key=? AND vacancy_id=?`).run(...seedValues, input.ownerKey, input.vacancyKey);
    if (exact.changes) return;
    // Owner keys can differ between the autoapply and CRM ingestion paths (for
    // example a session archived before HH identity verification). Adopt the one
    // existing row whose identity does not contradict ours instead of inserting a
    // duplicate that would double-count the funnel.
    const fallback = this.#db.prepare(`UPDATE vacancy_attempts SET ${seedSetSql}
      WHERE rowid=(SELECT MIN(rowid) FROM vacancy_attempts WHERE vacancy_id=?
        AND (hh_subject_hash IS NULL OR hh_subject_hash=?) HAVING COUNT(*)=1)`).run(
      ...seedValues, input.vacancyKey, input.hhSubjectHash,
    );
    if (fallback.changes) return;
    this.#db.prepare(`INSERT INTO vacancy_attempts (
      owner_key, session_id, hh_subject_hash, response_policy, vacancy_id, employer_id, collected_at, applied_at, resume_key
    ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(owner_key, vacancy_id) DO UPDATE SET
      hh_subject_hash=COALESCE(vacancy_attempts.hh_subject_hash, excluded.hh_subject_hash),
      employer_id=COALESCE(vacancy_attempts.employer_id, excluded.employer_id),
      resume_key=CASE WHEN ?=1 THEN excluded.resume_key ELSE COALESCE(vacancy_attempts.resume_key, excluded.resume_key) END,
      collected_at=MIN(vacancy_attempts.collected_at, excluded.collected_at),
      applied_at=COALESCE(MIN(vacancy_attempts.applied_at, excluded.applied_at), vacancy_attempts.applied_at, excluded.applied_at)`).run(
      input.ownerKey, input.hhSubjectHash, PROVIDER_RESPONSE_POLICY, input.vacancyKey, input.employerKey,
      input.occurredAt, input.occurredAt, input.resumeKey, input.replaceResumeKey ? 1 : 0,
    );
  }

  #advanceVacancyContacted(
    ownerKey: string,
    vacancyKey: string,
    occurredAt: string,
    hhSubjectHash: string | null,
  ): void {
    const result = this.#db.prepare(`UPDATE vacancy_attempts SET contacted_at=COALESCE(MIN(contacted_at, ?), contacted_at, ?)
      WHERE owner_key=? AND vacancy_id=? AND applied_at IS NOT NULL AND applied_at<=?`).run(
      occurredAt, occurredAt, ownerKey, vacancyKey, occurredAt,
    );
    if (result.changes || hhSubjectHash !== null) return;
    this.#db.prepare(`UPDATE vacancy_attempts SET contacted_at=COALESCE(MIN(contacted_at, ?), contacted_at, ?)
      WHERE rowid=(SELECT MIN(rowid) FROM vacancy_attempts WHERE vacancy_id=? AND hh_subject_hash IS NULL
        AND applied_at IS NOT NULL AND applied_at<=? HAVING COUNT(*)=1)`).run(occurredAt, occurredAt, vacancyKey, occurredAt);
  }

  // Messages arrive in the same runs as (or earlier runs than) the stage events that
  // seed applied_at, so a per-message advance can silently miss the contact fact.
  // This idempotent pass derives contacted_at from the durable message_facts table.
  #reconcileContactedFromMessagesLegacy(): void {
    this.#db.exec(`UPDATE vacancy_attempts SET contacted_at=(
        SELECT MIN(messages.occurred_at) FROM message_facts AS messages
        WHERE messages.vacancy_id=vacancy_attempts.vacancy_id
          AND messages.actor_kind IN ('recruiter','automation')
          AND messages.occurred_at>=vacancy_attempts.applied_at
          AND (messages.hh_subject_hash=vacancy_attempts.hh_subject_hash
            OR (messages.hh_subject_hash IS NULL AND vacancy_attempts.hh_subject_hash IS NULL))
      )
      WHERE applied_at IS NOT NULL AND contacted_at IS NULL AND EXISTS (
        SELECT 1 FROM message_facts AS messages
        WHERE messages.vacancy_id=vacancy_attempts.vacancy_id
          AND messages.actor_kind IN ('recruiter','automation')
          AND messages.occurred_at>=vacancy_attempts.applied_at
          AND (messages.hh_subject_hash=vacancy_attempts.hh_subject_hash
            OR (messages.hh_subject_hash IS NULL AND vacancy_attempts.hh_subject_hash IS NULL))
      )`);
  }

  #reconcileMessageSignals(): void {
    this.#reconcileContactedFromMessagesLegacy();
    for (const [column, predicate] of [
      ["reaction_at", "messages.actor_kind IN ('recruiter','automation')"],
      ["replied_at", "messages.actor_kind IN ('recruiter','automation')"],
      ["human_message_at", "messages.actor_kind='recruiter' AND messages.counts_as_interest=1"],
      ["external_link_at", "messages.actor_kind IN ('recruiter','automation') AND messages.counts_as_interest=1 AND messages.has_external_link=1"],
    ] as const) {
      this.#db.exec(`UPDATE vacancy_attempts SET ${column}=(
          SELECT MIN(messages.occurred_at) FROM message_facts AS messages
          WHERE messages.vacancy_id=vacancy_attempts.vacancy_id
            AND ${predicate}
            AND messages.occurred_at>=vacancy_attempts.applied_at
            AND (messages.hh_subject_hash=vacancy_attempts.hh_subject_hash
              OR (messages.hh_subject_hash IS NULL AND vacancy_attempts.hh_subject_hash IS NULL))
        )
        WHERE applied_at IS NOT NULL AND EXISTS (
          SELECT 1 FROM message_facts AS messages
          WHERE messages.vacancy_id=vacancy_attempts.vacancy_id
            AND ${predicate}
            AND messages.occurred_at>=vacancy_attempts.applied_at
            AND (messages.hh_subject_hash=vacancy_attempts.hh_subject_hash
              OR (messages.hh_subject_hash IS NULL AND vacancy_attempts.hh_subject_hash IS NULL))
        )`);
    }
  }

  #advanceVacancyReactionFromProviderStage(
    ownerKey: string,
    vacancyKey: string,
    stage: string,
    occurredAt: string,
    hhSubjectHash: string | null,
  ): void {
    if (stage !== "rejected") return;
    const result = this.#db.prepare(`UPDATE vacancy_attempts SET reaction_at=COALESCE(MIN(reaction_at, ?), reaction_at, ?)
      WHERE owner_key=? AND vacancy_id=? AND applied_at IS NOT NULL AND applied_at<=?`).run(
      occurredAt, occurredAt, ownerKey, vacancyKey, occurredAt,
    );
    if (result.changes || hhSubjectHash !== null) return;
    this.#db.prepare(`UPDATE vacancy_attempts SET reaction_at=COALESCE(MIN(reaction_at, ?), reaction_at, ?)
      WHERE rowid=(SELECT MIN(rowid) FROM vacancy_attempts WHERE vacancy_id=? AND hh_subject_hash IS NULL
        AND applied_at IS NOT NULL AND applied_at<=? HAVING COUNT(*)=1)`).run(occurredAt, occurredAt, vacancyKey, occurredAt);
  }

  #resolveCompanyKey(employerId: string | null, employerName: string | null): string {
    const employerKey = employerId ? companyKey(employerId, null) : null;
    const nameKey = employerName ? companyKey(null, employerName) : null;
    if (employerKey && nameKey) {
      this.#db.prepare("INSERT OR IGNORE INTO company_aliases (name_key, company_key) VALUES (?, ?)").run(nameKey, employerKey);
      return employerKey;
    }
    return nameKey ?? employerKey ?? companyKey(null, null);
  }

  #canonicalCompanyKey(value: string): string {
    const aliases = this.#db.prepare("SELECT company_key FROM company_aliases WHERE name_key=? LIMIT 2").all(value) as SqlRow[];
    return aliases.length === 1 ? String(aliases[0]!.company_key) : value;
  }

  #coverage(subjectScope: SubjectScope): { startedAt: string | null; runtimeStartedAt: string | null; crmFactStartedAt: string | null; lastArchivedAt: string | null; runtimeSessionCount: number; crmCollectionCount: number } {
    const session = this.#db.prepare(`SELECT MIN(started_at) AS first, MAX(updated_at) AS last, COUNT(*) AS count FROM autoapply_sessions WHERE ended_at IS NOT NULL ${subjectScope.clause("hh_subject_hash")}`).get(...subjectScope.values) as SqlRow;
    const crm = this.#db.prepare(`SELECT MIN(started_at) AS first, MAX(finished_at) AS last, COUNT(*) AS count FROM crm_collection_runs
      WHERE status IN ('completed','partial') AND observed_count>0 ${subjectScope.clause("hh_subject_hash")}`).get(...subjectScope.values) as SqlRow;
    const facts = ["resume_view_facts", "message_facts", "opportunity_stage_events"].map((table) => this.#db.prepare(`SELECT MIN(occurred_at) AS first, MAX(occurred_at) AS last FROM ${table} WHERE 1=1 ${subjectScope.clause("hh_subject_hash")}`).get(...subjectScope.values) as SqlRow);
    const runtimeStartedAt = nullableText(session.first);
    const crmFactStartedAt = earliestTimestamp(facts.map((fact) => nullableText(fact.first)));
    return {
      startedAt: earliestTimestamp([runtimeStartedAt, crmFactStartedAt, nullableText(crm.first)]),
      runtimeStartedAt,
      crmFactStartedAt,
      lastArchivedAt: latestTimestamp([nullableText(session.last), nullableText(crm.last), ...facts.map((fact) => nullableText(fact.last))]),
      runtimeSessionCount: Number(session.count ?? 0),
      crmCollectionCount: Number(crm.count ?? 0),
    };
  }

  #funnelProjectionCte(subjectScope: SubjectScope): string {
    return `WITH
      boundary(value) AS (VALUES(?)),
      filtered_attempts AS (
        SELECT attempts.*
        FROM vacancy_attempts AS attempts
        LEFT JOIN autoapply_sessions USING(session_id)
        WHERE (attempts.session_id IS NULL OR autoapply_sessions.ended_at IS NOT NULL)
          ${subjectScope.clause("attempts.hh_subject_hash")}
      ),
      candidate_view_events AS (
        SELECT attempts.owner_key, attempts.vacancy_id, views.event_key, views.occurred_at, views.view_count,
          COUNT(*) OVER(PARTITION BY views.event_key) AS candidate_count
        FROM filtered_attempts AS attempts
        JOIN resume_view_facts AS views
          ON views.hh_subject_hash IS attempts.hh_subject_hash
          AND views.employer_id=attempts.employer_id
          AND views.resume_key=attempts.resume_key
          AND views.occurred_at>=attempts.applied_at
          AND views.occurred_at<(SELECT value FROM boundary)
        WHERE attempts.applied_at IS NOT NULL AND attempts.employer_id IS NOT NULL AND attempts.resume_key IS NOT NULL
      ),
      attributed_running AS (
        SELECT *,
          SUM(view_count) OVER(
            PARTITION BY owner_key, vacancy_id
            ORDER BY occurred_at, event_key
            ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
          ) AS running_views
        FROM candidate_view_events
        WHERE candidate_count=1
      ),
      view_rollup AS (
        SELECT owner_key, vacancy_id, SUM(view_count) AS view_count, MIN(occurred_at) AS first_view_at,
          MIN(CASE WHEN running_views>1 THEN occurred_at END) AS second_view_at
        FROM attributed_running
        GROUP BY owner_key, vacancy_id
      ),
      ambiguous_view_rollup AS (
        SELECT owner_key, vacancy_id, SUM(view_count) AS ambiguous_view_count
        FROM candidate_view_events
        WHERE candidate_count>1
        GROUP BY owner_key, vacancy_id
      ),
      message_rollup AS (
        SELECT attempts.owner_key, attempts.vacancy_id,
          MIN(CASE WHEN messages.actor_kind IN ('recruiter','automation') THEN messages.occurred_at END) AS replied_at,
          MIN(CASE WHEN messages.actor_kind='recruiter' AND messages.counts_as_interest=1 THEN messages.occurred_at END) AS human_message_at,
          MIN(CASE WHEN messages.actor_kind IN ('recruiter','automation') AND messages.counts_as_interest=1 AND messages.has_external_link=1 THEN messages.occurred_at END) AS external_link_at,
          MAX(CASE WHEN (messages.actor_kind='recruiter' AND messages.counts_as_interest=1)
            OR (messages.actor_kind IN ('recruiter','automation') AND messages.counts_as_interest=1 AND messages.has_external_link=1)
            THEN messages.occurred_at END) AS latest_positive_at,
          MAX(CASE WHEN messages.actor_kind IN ('recruiter','automation') AND messages.counts_as_interest=0
            THEN messages.occurred_at END) AS latest_rejection_message_at
        FROM filtered_attempts AS attempts
        JOIN message_facts AS messages
          ON messages.hh_subject_hash IS attempts.hh_subject_hash
          AND messages.vacancy_id=attempts.vacancy_id
          AND messages.occurred_at>=attempts.applied_at
          AND messages.occurred_at<(SELECT value FROM boundary)
        WHERE attempts.applied_at IS NOT NULL
        GROUP BY attempts.owner_key, attempts.vacancy_id
      ),
      stage_rollup AS (
        SELECT attempts.owner_key, attempts.vacancy_id,
          MIN(CASE WHEN events.stage='rejected' THEN events.occurred_at END) AS rejected_at
        FROM filtered_attempts AS attempts
        JOIN opportunity_stage_events AS events
          ON events.hh_subject_hash IS attempts.hh_subject_hash
          AND events.vacancy_id=attempts.vacancy_id
          AND events.occurred_at>=attempts.applied_at
          AND events.occurred_at<(SELECT value FROM boundary)
        WHERE attempts.applied_at IS NOT NULL
        GROUP BY attempts.owner_key, attempts.vacancy_id
      ),
      evidence_rollup AS (
        SELECT attempts.owner_key, attempts.vacancy_id,
          MIN(CASE WHEN evidence.stage IN ('negotiations','offer') THEN evidence.occurred_at END) AS negotiations_at,
          MIN(CASE WHEN evidence.stage='offer' THEN evidence.occurred_at END) AS offer_at
        FROM filtered_attempts AS attempts
        JOIN opportunity_stage_evidence AS evidence
          ON evidence.hh_subject_hash IS attempts.hh_subject_hash
          AND evidence.vacancy_id=attempts.vacancy_id
          AND evidence.active=1
          AND evidence.occurred_at>=attempts.applied_at
          AND evidence.occurred_at<(SELECT value FROM boundary)
        WHERE attempts.applied_at IS NOT NULL
        GROUP BY attempts.owner_key, attempts.vacancy_id
      ),
      base_projection AS (
        SELECT attempts.*,
          NULLIF(MIN(COALESCE(attempts.evaluated_at,'~'),COALESCE(attempts.applied_at,'~')),'~') AS taken_into_work_at,
          CASE
            WHEN attempts.evaluated_at IS NOT NULL AND (
              attempts.route='ROUTE_GOOD'
              OR attempts.route='ROUTE_MEH' AND attempts.response_policy='respond_good_and_meh'
            ) THEN attempts.evaluated_at
            WHEN attempts.applied_at IS NOT NULL THEN attempts.applied_at
            ELSE NULL
          END AS eligible_at,
          COALESCE(views.view_count,0) AS attributed_view_count,
          COALESCE(ambiguous.ambiguous_view_count,0) AS ambiguous_view_count,
          views.first_view_at,
          views.second_view_at,
          NULLIF(MIN(COALESCE(messages.replied_at,'~'),COALESCE(stages.rejected_at,'~')),'~') AS reaction_at_derived,
          NULLIF(MIN(COALESCE(attempts.replied_at,'~'),COALESCE(messages.replied_at,'~')),'~') AS replied_at_derived,
          NULLIF(MIN(COALESCE(attempts.human_message_at,'~'),COALESCE(messages.human_message_at,'~')),'~') AS human_message_at_derived,
          NULLIF(MIN(COALESCE(attempts.external_link_at,'~'),COALESCE(messages.external_link_at,'~')),'~') AS external_link_at_derived,
          messages.latest_positive_at,
          messages.latest_rejection_message_at,
          NULLIF(MIN(COALESCE(evidence.negotiations_at,'~'),COALESCE(evidence.offer_at,'~')),'~') AS negotiations_at_derived,
          evidence.offer_at AS offer_at_derived,
          stages.rejected_at
        FROM filtered_attempts AS attempts
        LEFT JOIN view_rollup AS views USING(owner_key,vacancy_id)
        LEFT JOIN ambiguous_view_rollup AS ambiguous USING(owner_key,vacancy_id)
        LEFT JOIN message_rollup AS messages USING(owner_key,vacancy_id)
        LEFT JOIN stage_rollup AS stages USING(owner_key,vacancy_id)
        LEFT JOIN evidence_rollup AS evidence USING(owner_key,vacancy_id)
      ),
      projected AS (
        SELECT base.*,
          NULLIF(MIN(
            COALESCE(base.reaction_at_derived,'~'),
            COALESCE(base.first_view_at,'~'),
            COALESCE(base.negotiations_at_derived,'~'),
            COALESCE(base.offer_at_derived,'~')
          ),'~') AS seen_at,
          NULLIF(MIN(
            COALESCE(base.replied_at_derived,'~'),
            COALESCE(base.negotiations_at_derived,'~'),
            COALESCE(base.offer_at_derived,'~')
          ),'~') AS replied_at_final,
          CASE
            WHEN (
              base.rejected_at IS NOT NULL
              AND MAX(
                COALESCE(base.latest_positive_at,''),
                COALESCE(base.negotiations_at_derived,''),
                COALESCE(base.offer_at_derived,'')
              )<=base.rejected_at
            ) OR (
              base.latest_rejection_message_at IS NOT NULL
              AND MAX(
                COALESCE(base.latest_positive_at,''),
                COALESCE(base.negotiations_at_derived,''),
                COALESCE(base.offer_at_derived,'')
              )<=base.latest_rejection_message_at
            )
            THEN 1 ELSE 0
          END AS is_rejected,
          NULLIF(MIN(
            COALESCE(base.external_link_at_derived,'~'),
            COALESCE(CASE
              WHEN base.attributed_view_count>1 AND base.human_message_at_derived IS NOT NULL
              THEN MAX(base.second_view_at, base.human_message_at_derived)
              ELSE NULL
            END,'~')
          ),'~') AS heuristic_interest_at
        FROM base_projection AS base
      ),
      final_projection AS (
        SELECT projected.*,
          NULLIF(MIN(
            COALESCE(heuristic_interest_at,'~'),
            COALESCE(negotiations_at_derived,'~'),
            COALESCE(offer_at_derived,'~')
          ),'~') AS interest_event_at,
          CASE WHEN is_rejected=0 THEN NULLIF(MIN(
            COALESCE(heuristic_interest_at,'~'),
            COALESCE(negotiations_at_derived,'~'),
            COALESCE(offer_at_derived,'~')
          ),'~') ELSE NULL END AS interest_at,
          CASE WHEN is_rejected=0
            AND negotiations_at_derived IS NULL
            AND human_message_at_derived IS NOT NULL
            AND external_link_at_derived IS NULL
            AND attributed_view_count<=1
            AND attributed_view_count+ambiguous_view_count>1
            THEN 1 ELSE 0 END AS interest_unknown
        FROM projected
      )`;
  }

  #funnelCounts(from: string, to: string, asOf: string, subjectScope: SubjectScope, mode: CandidateCrmFunnelMode): Record<CandidateCrmFunnelStageId, number> {
    const columns: Record<CandidateCrmFunnelStageId, string> = {
      taken_into_work: "taken_into_work_at",
      eligible: "eligible_at",
      applied: "applied_at",
      seen: "seen_at",
      replied: "replied_at_final",
      interest: "interest_at",
      negotiations: "negotiations_at_derived",
      offer: "offer_at_derived",
    };
    const condition = (column: string) => mode === "events"
      ? `${column}>=? AND ${column}<?`
      : `taken_into_work_at>=? AND taken_into_work_at<? AND ${column}<?`;
    const values = mode === "events"
      ? STAGES.flatMap(() => [from, to])
      : STAGES.flatMap(() => [from, to, asOf]);
    const select = STAGES.map((stage) => `SUM(CASE WHEN ${condition(columns[stage])} THEN 1 ELSE 0 END) AS ${stage}`).join(",\n");
    const row = this.#db.prepare(`${this.#funnelProjectionCte(subjectScope)}
      SELECT ${select} FROM final_projection`).get(asOf, ...subjectScope.values, ...values) as SqlRow;
    return Object.fromEntries(STAGES.map((stage) => [stage, Number(row[stage] ?? 0)])) as Record<CandidateCrmFunnelStageId, number>;
  }

  #funnelUnknownCounts(from: string, to: string, asOf: string, subjectScope: SubjectScope): Record<CandidateCrmFunnelStageId, number> {
    const row = this.#db.prepare(`${this.#funnelProjectionCte(subjectScope)}
      SELECT SUM(CASE WHEN taken_into_work_at>=? AND taken_into_work_at<? AND interest_unknown=1 THEN 1 ELSE 0 END) AS interest
      FROM final_projection`).get(asOf, ...subjectScope.values, from, to) as SqlRow;
    return Object.fromEntries(STAGES.map((stage) => [stage, stage === "interest" ? Number(row.interest ?? 0) : 0])) as Record<CandidateCrmFunnelStageId, number>;
  }

  #funnelOutcomes(from: string, to: string, asOf: string, subjectScope: SubjectScope): CandidateCrmSituationAnalytics["funnel"]["outcomes"] {
    const row = this.#db.prepare(`${this.#funnelProjectionCte(subjectScope)}
      SELECT
        SUM(CASE WHEN taken_into_work_at>=? AND taken_into_work_at<? AND is_rejected=1 THEN 1 ELSE 0 END) AS rejected,
        0 AS withdrawn,
        0 AS archived
      FROM final_projection`).get(asOf, ...subjectScope.values, from, to) as SqlRow;
    return {
      rejected: Number(row.rejected ?? 0),
      withdrawn: Number(row.withdrawn ?? 0),
      archived: Number(row.archived ?? 0),
    };
  }

  #funnelRouteDistribution(from: string, to: string, subjectScope: SubjectScope): CandidateCrmSituationAnalytics["funnel"]["routeDistribution"] {
    const row = this.#db.prepare(`
      SELECT
        SUM(attempts.route='ROUTE_GOOD') AS good,
        SUM(attempts.route='ROUTE_MEH') AS meh,
        SUM(attempts.route='ROUTE_BAD') AS bad,
        SUM(attempts.route IS NULL AND attempts.terminal_kind IN ('local_error_before_submit','local_error_after_submit')) AS errors
      FROM vacancy_attempts AS attempts
      JOIN autoapply_sessions USING(session_id)
      WHERE autoapply_sessions.ended_at IS NOT NULL
        AND attempts.evaluated_at>=? AND attempts.evaluated_at<?
        ${subjectScope.clause("attempts.hh_subject_hash")}`)
      .get(from, to, ...subjectScope.values) as SqlRow;
    return {
      good: Number(row.good ?? 0),
      meh: Number(row.meh ?? 0),
      bad: Number(row.bad ?? 0),
      errors: Number(row.errors ?? 0),
    };
  }

  #funnelMessageDistribution(from: string, to: string, subjectScope: SubjectScope): CandidateCrmSituationAnalytics["funnel"]["messageDistribution"] {
    const row = this.#db.prepare(`SELECT
      SUM(actor_kind='recruiter') AS people,
      SUM(actor_kind='automation') AS bots
      FROM message_facts
      WHERE occurred_at>=? AND occurred_at<?
        AND actor_kind IN ('recruiter','automation')
        ${subjectScope.clause("hh_subject_hash")}`)
      .get(from, to, ...subjectScope.values) as SqlRow;
    return {
      people: Number(row.people ?? 0),
      bots: Number(row.bots ?? 0),
    };
  }

  #salaryProjection(from: string, to: string, scope: CandidateCrmSituationAnalytics["salary"]["scope"], subjectScope: SubjectScope): CandidateCrmSituationAnalytics["salary"] {
    const route = scope === "good_and_meh" ? "attempts.route IN ('ROUTE_GOOD','ROUTE_MEH')" : "attempts.route='ROUTE_GOOD'";
    const selectedSql = `FROM vacancy_attempts AS attempts JOIN autoapply_sessions USING(session_id)
      WHERE autoapply_sessions.ended_at IS NOT NULL AND attempts.evaluated_at>=? AND attempts.evaluated_at<? AND ${route}
      ${subjectScope.clause("attempts.hh_subject_hash")}`;
    const row = this.#db.prepare(`WITH selected AS (
      SELECT attempts.salary_currency,attempts.salary_minimum,attempts.salary_maximum,attempts.salary_midpoint,
        attempts.salary_gross,attempts.salary_period ${selectedSql}
    ), known(value) AS (
      SELECT salary_midpoint FROM selected WHERE salary_currency='RUB' AND salary_minimum IS NOT NULL
        AND salary_maximum IS NOT NULL AND salary_midpoint>0
    ), ranked AS (
      SELECT value,ROW_NUMBER() OVER(ORDER BY value) AS position,COUNT(*) OVER() AS total FROM known
    ) SELECT (SELECT COUNT(*) FROM selected) AS selected_count,(SELECT COUNT(*) FROM known) AS known_count,
      (SELECT MIN(value) FROM known) AS minimum,(SELECT MAX(value) FROM known) AS maximum,
      (SELECT AVG(value) FROM ranked WHERE position IN ((total+1)/2,(total+2)/2)) AS median,
      (SELECT SUM(salary_gross=1) FROM selected) AS gross_count,
      (SELECT SUM(salary_gross=0) FROM selected) AS net_count,
      (SELECT SUM(salary_gross IS NULL) FROM selected) AS tax_unspecified_count,
      (SELECT SUM(salary_currency IS NOT NULL AND (salary_minimum IS NULL OR salary_maximum IS NULL)) FROM selected) AS open_bound_count,
      (SELECT SUM(salary_currency IS NOT NULL AND salary_currency NOT IN ('RUB','UNKNOWN')) FROM selected) AS foreign_currency_count,
      (SELECT SUM(salary_currency IS NOT NULL AND salary_period IN ('hour','shift')) FROM selected) AS non_monthly_count`)
      .get(from, to, ...subjectScope.values) as SqlRow;
    const selectedCount = Number(row.selected_count ?? 0);
    const knownCount = Number(row.known_count ?? 0);
    const coverage = {
      grossCount: Number(row.gross_count ?? 0),
      netCount: Number(row.net_count ?? 0),
      taxUnspecifiedCount: Number(row.tax_unspecified_count ?? 0),
      openBoundCount: Number(row.open_bound_count ?? 0),
      foreignCurrencyCount: Number(row.foreign_currency_count ?? 0),
      nonMonthlyCount: Number(row.non_monthly_count ?? 0),
    };
    if (!knownCount) return { scope, currency: "RUB", basis: "monthly_midpoint", knownCount: 0, unknownCount: selectedCount, median: null, bins: [], coverage };
    const minimumValue = Number(row.minimum);
    const maximumValue = Number(row.maximum);
    const step = 25_000;
    const minimum = Math.floor(minimumValue / step) * step;
    const maximum = Math.max(minimum + step, Math.ceil(maximumValue / step) * step);
    const binCount = Math.min(10, Math.max(1, Math.ceil((maximum - minimum) / step)));
    const width = Math.ceil((maximum - minimum) / binCount / step) * step;
    const bins = Array.from({ length: binCount }, (_, index) => ({ from: minimum + index * width, to: minimum + (index + 1) * width, count: 0 }));
    const counts = this.#db.prepare(`SELECT MIN(?,CAST((attempts.salary_midpoint-?)/? AS INTEGER)) AS bucket,COUNT(*) AS count
      ${selectedSql} AND attempts.salary_currency='RUB' AND attempts.salary_minimum IS NOT NULL
        AND attempts.salary_maximum IS NOT NULL AND attempts.salary_midpoint>0 GROUP BY bucket`)
      .all(binCount - 1, minimum, width, from, to, ...subjectScope.values) as SqlRow[];
    for (const count of counts) bins[Number(count.bucket)]!.count = Number(count.count);
    return { scope, currency: "RUB", basis: "monthly_midpoint", knownCount, unknownCount: selectedCount - knownCount, median: Number(row.median), bins, coverage };
  }

  #routeTrend(from: string, to: string, timeZone: string, subjectScope: SubjectScope): CandidateCrmSituationAnalytics["routeTrend"] {
    const rows = this.#db.prepare(`SELECT vacancy_attempts.evaluated_at, vacancy_attempts.route FROM vacancy_attempts
      JOIN autoapply_sessions USING(session_id) WHERE autoapply_sessions.ended_at IS NOT NULL
      AND vacancy_attempts.evaluated_at>=? AND vacancy_attempts.evaluated_at<? ${subjectScope.clause("vacancy_attempts.hh_subject_hash")}
      ORDER BY vacancy_attempts.evaluated_at`).iterate(from, to, ...subjectScope.values) as NodeJS.Iterator<SqlRow>;
    const days = new Map<string, { date: string; good: number; meh: number; bad: number }>();
    const dateKey = localDateKeyProjector(timeZone);
    for (const row of rows) {
      const date = dateKey(String(row.evaluated_at)); const item = days.get(date) ?? { date, good: 0, meh: 0, bad: 0 };
      if (row.route === "ROUTE_GOOD") item.good += 1; else if (row.route === "ROUTE_MEH") item.meh += 1; else if (row.route === "ROUTE_BAD") item.bad += 1;
      days.set(date, item);
    }
    return [...days.values()].sort((left, right) => left.date.localeCompare(right.date));
  }

  #resumePerformance(from: string, to: string, labels: ReadonlyMap<string, string> = new Map(), subjectScope: SubjectScope): { rows: CandidateCrmSituationAnalytics["resumePerformance"]; unmapped: CandidateCrmSituationAnalytics["unmappedResumeOutcomes"] } {
    const applications = this.#db.prepare(`WITH selected AS (
        SELECT vacancy_attempts.hh_subject_hash, vacancy_attempts.vacancy_id, vacancy_attempts.applied_at
        FROM vacancy_attempts LEFT JOIN autoapply_sessions USING(session_id)
        WHERE (vacancy_attempts.session_id IS NULL OR autoapply_sessions.ended_at IS NOT NULL)
          AND applied_at>=? AND applied_at<? AND resume_key IS NOT NULL ${subjectScope.clause("vacancy_attempts.hh_subject_hash")}
      )
      SELECT COUNT(*) AS applications,
        SUM(EXISTS(SELECT 1 FROM message_facts AS messages
          WHERE messages.hh_subject_hash IS selected.hh_subject_hash AND messages.vacancy_id=selected.vacancy_id
            AND messages.actor_kind IN ('recruiter','automation') AND messages.occurred_at>=selected.applied_at)) AS contacts,
        SUM(EXISTS(SELECT 1 FROM opportunity_stage_evidence AS evidence
          WHERE evidence.hh_subject_hash IS selected.hh_subject_hash AND evidence.vacancy_id=selected.vacancy_id
            AND evidence.active=1 AND evidence.stage IN ('negotiations','offer') AND evidence.occurred_at>=selected.applied_at)) AS interviews,
        SUM(EXISTS(SELECT 1 FROM opportunity_stage_evidence AS evidence
          WHERE evidence.hh_subject_hash IS selected.hh_subject_hash AND evidence.vacancy_id=selected.vacancy_id
            AND evidence.active=1 AND evidence.stage='offer' AND evidence.occurred_at>=selected.applied_at)) AS offers
      FROM selected`).get(from, to, ...subjectScope.values) as SqlRow;
    const views = this.#db.prepare(`SELECT resume_key, SUM(view_count) AS views FROM resume_view_facts
      WHERE occurred_at>=? AND occurred_at<? ${subjectScope.clause("hh_subject_hash")} GROUP BY resume_key`).all(from, to, ...subjectScope.values) as SqlRow[];
    const viewsByResume = new Map(views.map((row) => [String(row.resume_key), Number(row.views ?? 0)]));
    const resumeKeys = [...new Set([...labels.keys(), ...viewsByResume.keys()])];
    const rows = resumeKeys.map((key, index) => {
      return { resumeKey: key, label: labels.get(key) ?? `Резюме ${index + 1}`, views: viewsByResume.get(key) ?? 0, applications: 0, externalContacts: 0, interviews: 0, offers: 0, mappingCoverage: "views_only" as const };
    }).sort((left, right) => right.views - left.views || left.label.localeCompare(right.label));
    return { rows, unmapped: { applications: Number(applications.applications ?? 0), externalContacts: Number(applications.contacts ?? 0), interviews: Number(applications.interviews ?? 0), offers: Number(applications.offers ?? 0), reason: "resume_id_hash_alias_unverified" } };
  }

  #activityPatterns(from: string, to: string, timeZone: string, subjectScope: SubjectScope): CandidateCrmSituationAnalytics["activityPatterns"] {
    const views = this.#db.prepare(`SELECT occurred_at, view_count, approximate FROM resume_view_facts WHERE occurred_at>=? AND occurred_at<? ${subjectScope.clause("hh_subject_hash")}`)
      .iterate(from, to, ...subjectScope.values) as NodeJS.Iterator<SqlRow>;
    const replies = this.#db.prepare(`SELECT occurred_at FROM message_facts WHERE actor_kind IN ('recruiter','automation') AND occurred_at>=? AND occurred_at<? ${subjectScope.clause("hh_subject_hash")}`)
      .iterate(from, to, ...subjectScope.values) as NodeJS.Iterator<SqlRow>;
    const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, views: 0, replies: 0 }));
    const weekdays = Array.from({ length: 7 }, (_, weekday) => ({ weekday, views: 0, replies: 0 }));
    const dateParts = localDatePartsProjector(timeZone);
    let approximateViewCount = 0;
    for (const row of views) {
      const parts = dateParts(String(row.occurred_at));
      if (Number(row.approximate) !== 1) hours[parts.hour]!.views += Number(row.view_count);
      else approximateViewCount += Number(row.view_count);
      weekdays[parts.weekday]!.views += Number(row.view_count);
    }
    for (const row of replies) { const parts = dateParts(String(row.occurred_at)); hours[parts.hour]!.replies += 1; weekdays[parts.weekday]!.replies += 1; }
    return { byHour: hours, byWeekday: weekdays, approximateViewCount };
  }

  #actorDynamics(from: string, to: string, routeTrend: CandidateCrmSituationAnalytics["routeTrend"], timeZone: string, subjectScope: SubjectScope): CandidateCrmSituationAnalytics["actorDynamics"] {
    const dates = new Map<string, { humanTouched: number; botOnly: number; handoff: number }>();
    let activeDate: string | null = null;
    let chats = new Map<string, { human: boolean; bot: boolean }>();
    const flush = () => {
      if (!activeDate) return;
      const current = dates.get(activeDate) ?? { humanTouched: 0, botOnly: 0, handoff: 0 };
      for (const chat of chats.values()) {
        if (chat.human && chat.bot) current.handoff += 1;
        else if (chat.human) current.humanTouched += 1;
        else if (chat.bot) current.botOnly += 1;
      }
      dates.set(activeDate, current);
      chats = new Map();
    };
    const dateKey = localDateKeyProjector(timeZone);
    for (const row of this.#db.prepare(`SELECT occurred_at,chat_key,actor_kind FROM message_facts
      WHERE occurred_at>=? AND occurred_at<? ${subjectScope.clause("hh_subject_hash")} ORDER BY occurred_at`)
      .iterate(from, to, ...subjectScope.values) as NodeJS.Iterator<SqlRow>) {
      const date = dateKey(String(row.occurred_at));
      if (activeDate !== date) { flush(); activeDate = date; }
      const key = String(row.chat_key);
      const chat = chats.get(key) ?? { human: false, bot: false };
      if (row.actor_kind === "recruiter") chat.human = true;
      else if (row.actor_kind === "automation") chat.bot = true;
      chats.set(key, chat);
    }
    flush();
    const routeByDate = new Map(routeTrend.map((row) => [row.date, row]));
    return [...dates.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([date, value]) => {
      const route = routeByDate.get(date); const people = value.humanTouched + value.handoff; const contacted = people + value.botOnly;
      return { date, ...value, humanShare: ratio(people, contacted), goodShare: route ? ratio(route.good, route.good + route.meh + route.bad) : null };
    });
  }

  #companySignals(from: string, to: string, labels: ReadonlyMap<string, { companyId: string; label: string }> = new Map(), subjectScope: SubjectScope): CompanySignal[] {
    const views = this.#db.prepare(`SELECT company_key, MAX(employer_id) AS employer_id, SUM(view_count) AS views, MAX(occurred_at) AS last_at FROM resume_view_facts
      WHERE occurred_at>=? AND occurred_at<? ${subjectScope.clause("hh_subject_hash")} GROUP BY company_key`).all(from, to, ...subjectScope.values) as SqlRow[];
    const messages = this.#db.prepare(`SELECT company_key, MAX(employer_id) AS employer_id,
      SUM(CASE WHEN actor_kind='recruiter' AND counts_as_interest=1 THEN 1 ELSE 0 END) AS humans,
      SUM(CASE WHEN actor_kind='automation' AND counts_as_interest=1 THEN 1 ELSE 0 END) AS bots,
      MAX(CASE WHEN actor_kind IN ('recruiter','automation') AND counts_as_interest=1 THEN occurred_at END) AS last_at
      FROM message_facts WHERE occurred_at>=? AND occurred_at<? ${subjectScope.clause("hh_subject_hash")} GROUP BY company_key`).all(from, to, ...subjectScope.values) as SqlRow[];
    const stageRows = this.#db.prepare(`SELECT company_key, MAX(employer_id) AS employer_id,
      CASE WHEN stage='rejected' THEN 'rejected' ELSE 'applied' END AS stage,
      CASE WHEN stage='rejected' THEN MAX(occurred_at) ELSE MIN(occurred_at) END AS last_at
      FROM opportunity_stage_events WHERE occurred_at>=? AND occurred_at<? ${subjectScope.clause("hh_subject_hash")}
      GROUP BY company_key, CASE WHEN stage='rejected' THEN 'rejected' ELSE 'applied' END`).all(from, to, ...subjectScope.values) as SqlRow[];
    const currentRows = this.#db.prepare(`WITH per_opportunity AS (
        SELECT events.company_key, MAX(events.employer_id) AS employer_id, events.opportunity_key,
          CASE WHEN MAX(CASE WHEN events.stage='rejected' THEN 1 ELSE 0 END)=1 THEN 'rejected' ELSE 'applied' END AS stage,
          CASE
            WHEN MAX(CASE WHEN events.stage='rejected' THEN 1 ELSE 0 END)=1
            THEN MAX(CASE WHEN events.stage='rejected' THEN events.occurred_at END)
            ELSE MIN(events.occurred_at)
          END AS occurred_at
        FROM opportunity_stage_events AS events WHERE events.occurred_at<? ${subjectScope.clause("events.hh_subject_hash")}
        GROUP BY events.company_key, events.opportunity_key
      )
      SELECT company_key, MAX(employer_id) AS employer_id, stage, MAX(occurred_at) AS last_at, COUNT(*) AS opportunities
      FROM per_opportunity GROUP BY company_key, stage`).all(to, ...subjectScope.values) as SqlRow[];
    const combined = new Map<string, { employerId: string | null; views: number; human: number; bot: number; stage: string; currentStage: string; currentStageAt: string | null; activeStage: string; activeStageAt: string | null; opportunities: number; observedOpportunities: number; lastInterestAt: string | null; last: string | null }>();
    const emptySignal = (employerId: string | null) => ({ employerId, views: 0, human: 0, bot: 0, stage: "unknown", currentStage: "unknown", currentStageAt: null, activeStage: "unknown", activeStageAt: null, opportunities: 0, observedOpportunities: 0, lastInterestAt: null, last: null });
    for (const row of views) {
      const key = this.#canonicalCompanyKey(String(row.company_key)); const item = combined.get(key) ?? emptySignal(nullableText(row.employer_id));
      item.views += Number(row.views); item.last = latestTimestamp([item.last, nullableText(row.last_at)]); combined.set(key, item);
    }
    for (const row of messages) {
      const key = this.#canonicalCompanyKey(String(row.company_key)); const item = combined.get(key) ?? emptySignal(nullableText(row.employer_id)); item.human += Number(row.humans); item.bot += Number(row.bots);
      if (item.human > 0 && (POSITIVE_STAGE_RANK.get(item.stage) ?? 0) < (POSITIVE_STAGE_RANK.get("human_contact") ?? 0)) item.stage = "human_contact";
      item.lastInterestAt = latestTimestamp([item.lastInterestAt, nullableText(row.last_at)]);
      item.last = latestTimestamp([item.last, item.lastInterestAt]); combined.set(key, item);
    }
    for (const row of stageRows) {
      const key = this.#canonicalCompanyKey(String(row.company_key)); const item = combined.get(key) ?? emptySignal(nullableText(row.employer_id)); const stage = String(row.stage); const stageAt = nullableText(row.last_at);
      if ((POSITIVE_STAGE_RANK.get(stage) ?? -1) > (POSITIVE_STAGE_RANK.get(item.stage) ?? 0)) item.stage = stage;
      item.last = latestTimestamp([item.last, stageAt]); combined.set(key, item);
    }
    for (const row of currentRows) {
      const key = this.#canonicalCompanyKey(String(row.company_key)); const item = combined.get(key) ?? emptySignal(nullableText(row.employer_id)); const stage = String(row.stage); const stageAt = nullableText(row.last_at);
      item.observedOpportunities += Number(row.opportunities);
      if (milliseconds(stageAt) >= milliseconds(item.currentStageAt)) { item.currentStage = stage; item.currentStageAt = stageAt; }
      if (!TERMINAL_STAGES.has(stage)) {
        item.opportunities += Number(row.opportunities);
        const rank = POSITIVE_STAGE_RANK.get(stage) ?? -1; const activeRank = POSITIVE_STAGE_RANK.get(item.activeStage) ?? -1;
        if (rank > activeRank || rank === activeRank && milliseconds(stageAt) >= milliseconds(item.activeStageAt)) { item.activeStage = stage; item.activeStageAt = stageAt; }
      }
      combined.set(key, item);
    }
    return [...combined.entries()].map(([key, item]) => {
      const stageWeight = item.stage === "hired" || item.stage === "offer" ? 120 : item.stage === "interview" ? 90 : item.stage === "human_contact" ? 65 : item.stage === "screening" ? 45 : 20;
      const messageReopened = item.opportunities === 0 && item.observedOpportunities > 0 && item.human + item.bot > 0 && milliseconds(item.lastInterestAt) > milliseconds(item.currentStageAt);
      const activeHumanContact = item.opportunities > 0 && item.human > 0;
      const activeOpportunities = item.opportunities + (messageReopened ? 1 : 0);
      const weight = stageWeight + Math.min(item.human, 4) * 15 + Math.min(item.bot, 3) * 3 + Math.min(item.views, 5) * 4 + Math.min(activeOpportunities, 3) * 5;
      const mapped = labels.get(key);
      const isActive = item.opportunities > 0 || messageReopened || item.observedOpportunities === 0 && (item.views >= 3 || item.human + item.bot > 0);
      const currentStage = item.opportunities > 0 ? activeHumanContact ? "human_contact" : item.activeStage : messageReopened ? "human_contact" : item.observedOpportunities === 0 ? item.stage : item.currentStage;
      return {
        companyKey: key, companyId: mapped?.companyId ?? null, employerId: null, label: mapped?.label ?? "Компания",
        bestStage: item.stage, currentStage, isActive, views: item.views, humanMessages: item.human, botMessages: item.bot, activeOpportunities,
        scoreBand: weight >= 120 ? "priority" as const : weight >= 85 ? "strong" as const : weight >= 55 ? "promising" as const : "watch" as const,
        reason: companyReason(item.stage, item.views, item.human, item.bot), lastSignalAt: item.last, weight,
        rankingEligible: item.views > 0 && item.human + item.bot > 0,
        portfolioEligible: isActive && (item.views >= 3 || item.human + item.bot > 0),
      };
    }).sort((left, right) => right.weight - left.weight || milliseconds(right.lastSignalAt) - milliseconds(left.lastSignalAt) || left.companyKey.localeCompare(right.companyKey));
  }
}

function probeSchemaVersionWithoutMutating(path: string): number {
  const hasWal = existsSync(`${path}-wal`);
  let probeDirectory: string | null = null;
  let probePath = path;
  if (hasWal) {
    // Even a read-only SQLite connection writes lock bytes into an existing SHM.
    // Probe a private copy so a future owner's main/WAL/SHM trio remains exactly
    // as we found it.
    probeDirectory = mkdtempSync(join(tmpdir(), "nn-situation-schema-probe-"));
    probePath = join(probeDirectory, "probe.sqlite");
    copyFileSync(path, probePath);
    copyFileSync(`${path}-wal`, `${probePath}-wal`);
    if (existsSync(`${path}-shm`)) copyFileSync(`${path}-shm`, `${probePath}-shm`);
  }
  const reader = new DatabaseSync(probePath, { readOnly: true, defensive: true });
  try {
    return Number(reader.prepare("PRAGMA user_version").get()?.user_version ?? 0);
  } finally {
    reader.close();
    if (probeDirectory) rmSync(probeDirectory, { recursive: true, force: true });
  }
}

type CrmLink = {
  vacancyId: string | null;
  employerId: string | null;
  employerName: string | null;
  resumeId: string | null;
  historyComplete: boolean;
  applicantResponse: boolean;
};

function buildCrmLinks(negotiations: readonly CandidateCrmEntityInput[], conversations: readonly CandidateCrmEntityInput[]): Map<string, CrmLink> {
  const result = new Map<string, CrmLink>();
  for (const entity of negotiations) {
    const chatId = nullableText(entity.payload.chatId); if (!chatId) continue;
    result.set(`${entity.accountSpaceId}:${chatId}`, {
      vacancyId: nullableText(entity.payload.vacancyId),
      employerId: nullableText(entity.payload.employerId),
      employerName: nullableText(entity.payload.employerName),
      resumeId: nullableText(entity.payload.resumeId),
      historyComplete: false,
      applicantResponse: chatPayloadProvesApplication(entity.payload),
    });
  }
  for (const entity of conversations) {
    const chatId = nullableText(entity.payload.chatId); if (!chatId) continue;
    const key = `${entity.accountSpaceId}:${chatId}`;
    const previous = result.get(key);
    result.set(key, {
      vacancyId: previous?.vacancyId ?? nullableText(entity.payload.vacancyId),
      employerId: previous?.employerId ?? nullableText(entity.payload.employerId) ?? nullableText(entity.payload.ownerEmployerId),
      employerName: previous?.employerName ?? nullableText(entity.payload.employerName),
      resumeId: previous?.resumeId ?? nullableText(entity.payload.resumeId),
      historyComplete: entity.payload.historyComplete === true,
      applicantResponse: previous?.applicantResponse === true || chatPayloadProvesApplication(entity.payload),
    });
  }
  return result;
}

function chatPayloadProvesApplication(payload: Record<string, unknown>): boolean {
  const initialTopicType = nullableText(payload.initialTopicType)?.toUpperCase();
  const topicSource = nullableText(payload.topicSource)?.toUpperCase();
  return initialTopicType === "RESPONSE" || topicSource === "APPLICANT" || payload.hasResponseLetter === true;
}

function buildResumeHashesById(conversations: readonly CandidateCrmEntityInput[]): Map<string, string> {
  const result = new Map<string, string>();
  for (const entity of conversations) {
    for (const [resumeId, resumeHash] of Object.entries(record(entity.payload.resumeHashById))) {
      const normalizedId = nullableText(resumeId);
      const normalizedHash = nullableText(resumeHash);
      if (normalizedId && normalizedHash) result.set(`${entity.accountSpaceId}:${normalizedId}`, normalizedHash);
    }
  }
  return result;
}

function messageCountsAsInterest(actorKind: string, payload: Record<string, unknown>): boolean {
  if (actorKind !== "recruiter" && actorKind !== "automation") return false;
  const disposition = classifyCandidateCrmReplyAutonomyDisposition(actorKind, { text: nullableText(payload.text) ?? "", structuredResources: payload.structuredResources });
  return !(disposition.kind === "no_reply" && disposition.reasonCode === "conversation_closed");
}

function validAiStageClassifier(classifier: unknown, evidenceRefs: unknown): boolean {
  const value = record(classifier);
  const bounded = (candidate: unknown, maximum: number) => typeof candidate === "string"
    && candidate.trim().length > 0
    && candidate.length <= maximum;
  return bounded(value.model, 200)
    && bounded(value.promptVersion, 200)
    && bounded(value.taxonomyVersion, 200)
    && Array.isArray(evidenceRefs)
    && evidenceRefs.length > 0
    && evidenceRefs.length <= 100
    && evidenceRefs.every((item) => bounded(item, 500));
}

function biggestFunnelLoss(stages: CandidateCrmSituationAnalytics["funnel"]["stages"]): CandidateCrmSituationAnalytics["funnel"]["biggestLoss"] {
  let result: CandidateCrmSituationAnalytics["funnel"]["biggestLoss"] = null;
  for (let index = 1; index < stages.length; index += 1) {
    const from = stages[index - 1]!; const to = stages[index]!; const lost = Math.max(0, from.count - to.count);
    if (lost > 0 && (!result || lost > result.lost)) result = { from: from.stage, to: to.stage, lost, lossRate: from.count ? lost / from.count : null };
  }
  return result;
}

function portfolioProjection(companies: Array<{ weight: number }>): CandidateCrmSituationAnalytics["portfolio"] {
  if (!companies.length) return { activeCompanyCount: 0, topCompanyShare: null, hhi: null, effectiveCompanyCount: null, remainingIfLeaderLeaves: 0, assessment: "empty" };
  const total = companies.reduce((sum, company) => sum + company.weight, 0); const shares = companies.map((company) => company.weight / total); const top = Math.max(...shares); const hhi = shares.reduce((sum, share) => sum + share * share, 0); const effective = 1 / hhi;
  return { activeCompanyCount: companies.length, topCompanyShare: top, hhi, effectiveCompanyCount: round(effective, 1), remainingIfLeaderLeaves: Math.max(0, companies.length - 1), assessment: companies.length <= 1 || top >= .7 ? "fragile" : top >= .45 ? "concentrated" : "diversified" };
}

function deterministicBullets(stages: CandidateCrmSituationAnalytics["funnel"]["stages"], loss: CandidateCrmSituationAnalytics["funnel"]["biggestLoss"], portfolio: CandidateCrmSituationAnalytics["portfolio"]): string[] {
  const applied = stages.find((stage) => stage.stage === "applied")!;
  const replied = stages.find((stage) => stage.stage === "replied")!;
  return [
    loss ? `Самая большая потеря: «${plainFunnelStage(loss.from)}» → «${plainFunnelStage(loss.to)}», минус ${loss.lost}.` : "Пока мало данных.",
    applied.count ? `Ответ получили на ${Math.round((replied.count / applied.count) * 100)}% откликов.` : "Откликов за этот период нет.",
    portfolio.assessment === "fragile" ? "Интерес есть только у одной компании." : portfolio.assessment === "concentrated" ? "Одна компания заметно впереди." : portfolio.assessment === "diversified" ? "Интерес есть у нескольких компаний." : "Заинтересованных компаний пока нет.",
  ];
}

function plainFunnelStage(stage: CandidateCrmFunnelStageId): string {
  return ({
    taken_into_work: "взяли в работу",
    eligible: "подходит по настройкам",
    applied: "отклик отправлен",
    seen: "резюме увидели",
    replied: "работодатель ответил",
    interest: "работодатель заинтересован",
    negotiations: "переговоры",
    offer: "предложение о работе",
  })[stage];
}

function resolveRange(input: CandidateCrmSituationQuery["range"], coverageStart: string | null, now: string): CandidateCrmSituationAnalytics["range"] {
  const nowMs = Date.parse(now); let fromMs: number; let preset: CandidateCrmSituationAnalytics["range"]["preset"] = null;
  if (input.kind === "preset") { preset = input.preset; fromMs = input.preset === "7d" ? nowMs - 7 * DAY_MS : input.preset === "30d" ? nowMs - 30 * DAY_MS : input.preset === "90d" ? nowMs - 90 * DAY_MS : Date.parse(coverageStart ?? now); }
  else { fromMs = Date.parse(input.from); const toMs = Date.parse(input.to); if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs || toMs - fromMs > MAX_RANGE_MS) throw new Error("candidate_crm_situation_range_invalid"); now = new Date(toMs).toISOString(); }
  if (!Number.isFinite(fromMs)) fromMs = nowMs;
  const toMs = Date.parse(now); const duration = Math.max(1, toMs - fromMs);
  return { kind: input.kind, preset, from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString(), comparisonFrom: new Date(fromMs - duration).toISOString(), comparisonTo: new Date(fromMs).toISOString() };
}

function negotiationStage(payload: Record<string, unknown>): string {
  const signal = [payload.providerState, payload.providerSubState, payload.funnelStage, payload.state].filter((value) => typeof value === "string").join(" ").toUpperCase();
  return /WITHDRAW|ОТОЗВАН/u.test(signal) ? "withdrawn" : /REJECT|DISCARD|DECLIN|ОТКАЗ/u.test(signal) ? "rejected" : payload.archived === true ? "archived" : /HIRED|НАНЯТ/u.test(signal) ? "hired" : /OFFER|ОФФЕР|ПРЕДЛОЖЕНИ/u.test(signal) ? "offer" : /INTERVIEW|СОБЕСЕД/u.test(signal) ? "interview" : /SCREEN|ASSESS|TEST|СКРИНИНГ|ТЕСТ/u.test(signal) ? "screening" : payload.viewedByOpponent === true || /VIEWED|ПРОСМОТР/u.test(signal) ? "viewed" : /RESPONSE|NOT_VIEWED|SHOW|ОТКЛИК/u.test(signal) ? "applied" : "unknown";
}

function companyReason(stage: string, views: number, human: number, bot: number): string {
  if (stage === "offer" || stage === "hired") return "Есть предложение о работе.";
  if (stage === "interview") return `Дошли до собеседования · ${human} сообщений от человека.`;
  if (human) return `${human} сообщений от человека и ${views} просмотров резюме.`;
  return `${views} просмотров и ${bot} автоматических сообщений.`;
}

function companyKey(employerId: string | null, employerName: string | null): string {
  return hashId(employerId ? `hh:${employerId}` : `name:${hashId(normalizeCompanyName(employerName ?? "unknown"))}`);
}
export function candidateCrmMarketArchetypeName(signature: NonNullable<MarketArchetype["signature"]>): string {
  const buy = { ROLE: "за роль", TIME: "за время", STANDBY: "за готовность", UNITS: "за объём", WINS: "за результат" }[signature.buyPrimary];
  const floor = { STATED: "оклад назван", ZERO: "без оклада", SILENT: "оклад не назван" }[signature.floorBucket];
  const trust = { OPEN: "условия ясны", VAGUE: "условия размыты", HYPE: "рекламные обещания" }[signature.trust];
  return `Платят ${buy}, ${floor}, ${trust}`;
}
export function candidateSituationEvaluationLookupKey(accountSpaceId: string, vacancyId: string): string {
  return hashId(`${hashId(accountSpaceId)}\0${hashId(vacancyId)}`);
}
function candidateVacancyOwnerKey(hhSubjectHash: string | null, accountSpaceHash: string): string {
  return hhSubjectHash ? `subject:${hhSubjectHash}` : `space:${accountSpaceHash}`;
}
function normalizeCompanyName(value: string): string { return value.trim().toLocaleLowerCase("ru-RU").replace(/\s+/gu, " "); }
export function candidateSituationResumeKey(value: string): string { return hashId(value); }
export function candidateSituationCompanyKey(employerId: string | null, employerName: string | null): string { return companyKey(employerId, employerName); }
function subjectScopeSql(subjectKeys: ReadonlySet<string> | undefined): SubjectScope {
  if (subjectKeys === undefined) return { clause: () => "", values: [] };
  const values = [...new Set([...subjectKeys].map(hashId))];
  if (!values.length) return { clause: () => " AND 0=1", values: [] };
  return { clause: (column) => ` AND ${column} IN (${values.map(() => "?").join(",")})`, values };
}
function runtimeStateHasArchiveEvidence(state: RuntimeState): boolean {
  return state.events.length > 0 || Boolean(state.sessionSnapshot || state.sourceBatch || state.queueFreeze || state.hhQueueCandidates?.length || state.hhVacancyTerminals.length || state.responseLedger.records.length);
}
function resumeViewOccurredAt(value: string, wallClock: string | null): string | null {
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return null;
  const match = wallClock?.match(/^(\d{1,2}):(\d{2})$/u);
  const local = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), match ? Number(match[1]) : 12, match ? Number(match[2]) : 0, 0, 0);
  return Number.isFinite(local.getTime()) ? local.toISOString() : null;
}
function resumeViewDayRange(value: string): { from: string; to: string } | null {
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return null;
  const from = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
  const to = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate() + 1);
  return { from: from.toISOString(), to: to.toISOString() };
}
function hashId(value: string): string { return createHash("sha256").update(value).digest("hex"); }
function isPseudonymousId(value: string): boolean { return /^[a-f0-9]{64}$/u.test(value); }
function record(value: unknown): Record<string, unknown> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function text(value: unknown): string { return typeof value === "string" ? value.trim() : ""; }
function nullableText(value: unknown): string | null { const result = text(value); return result || null; }
function boundedInteger(value: unknown, min: number, max: number, fallback: number): number { const parsed = typeof value === "number" ? value : Number(value); return Number.isSafeInteger(parsed) ? Math.max(min, Math.min(max, parsed)) : fallback; }
function canonicalTimestamp(value: string): string { const parsed = Date.parse(value); if (!Number.isFinite(parsed)) throw new Error("candidate_crm_situation_timestamp_invalid"); return new Date(parsed).toISOString(); }
function earliestTimestamp(values: Array<string | null | undefined>): string | null { const parsed = values.flatMap((value) => value && Number.isFinite(Date.parse(value)) ? [Date.parse(value)] : []); return parsed.length ? new Date(Math.min(...parsed)).toISOString() : null; }
function latestTimestamp(values: Array<string | null | undefined>): string | null { const parsed = values.flatMap((value) => value && Number.isFinite(Date.parse(value)) ? [Date.parse(value)] : []); return parsed.length ? new Date(Math.max(...parsed)).toISOString() : null; }
function sessionStartedAt(state: RuntimeState): string { return earliestTimestamp([state.sessionSnapshot?.createdAt, state.sourceBatch?.createdAt, state.companionState.finalSessionReport.createdAt, ...state.events.map((event) => event.occurredAt)]) ?? new Date(0).toISOString(); }
function ratio(numerator: number, denominator: number): number | null { return denominator > 0 ? numerator / denominator : null; }
function increment(counts: Map<string, number>, value: string): void { counts.set(value, (counts.get(value) ?? 0) + 1); }
function distribution(counts: Map<string, number>): Array<{ value: string; count: number }> {
  return [...counts.entries()].map(([value, count]) => ({ value, count }))
    .sort((left, right) => right.count - left.count || left.value.localeCompare(right.value));
}
function jsonTextArray(value: unknown): string[] {
  if (typeof value !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}
type MarketCheck = {
  slug: string;
  verdict: "PASS" | "FAIL" | "PARTIAL" | "UNKNOWN" | "NA";
  band?: string;
  value?: number;
  tag?: string;
};
const CHECK_COLUMN_PREFIX = "fit_";
/* Запас до предела SQLite в 2000 колонок: у таблицы есть и свои поля, а на
   критерий уходит до двух колонок. */
const MAX_CHECK_COLUMNS = 240;
/* Суффикс наблюдения виден в имени колонки, чтобы по одному списку колонок
   можно было понять и состав проверок, и чем каждая меряется. */
const CHECK_OBSERVATION_SUFFIX = { scale: "__band", threshold: "__num", category: "__tag" } as const;
function checkVerdictColumn(slug: string): string {
  return `${CHECK_COLUMN_PREFIX}${slug}`;
}
function checkObservationColumn(slug: string, measurement: FitContractMeasurement): string | null {
  const suffix = measurement === "scale" || measurement === "threshold" || measurement === "category"
    ? CHECK_OBSERVATION_SUFFIX[measurement] : null;
  return suffix ? `${CHECK_COLUMN_PREFIX}${slug}${suffix}` : null;
}
function checkColumnsFor(slug: string, measurement: FitContractMeasurement): Array<{ name: string; type: "TEXT" | "REAL" }> {
  const observation = checkObservationColumn(slug, measurement);
  return [
    { name: checkVerdictColumn(slug), type: "TEXT" as const },
    ...(observation ? [{ name: observation, type: measurement === "threshold" ? "REAL" as const : "TEXT" as const }] : []),
  ];
}
/* Слаги, чьи колонки уже есть в строке: по ним считается доля провалов по всем
   ревизиям, где описания проверок могут быть уже недоступны. */
function marketCheckSlugsInRow(row: SqlRow): string[] {
  return Object.keys(row)
    .filter((name) => name.startsWith(CHECK_COLUMN_PREFIX) && !name.includes("__"))
    .map((name) => name.slice(CHECK_COLUMN_PREFIX.length));
}
function marketCheckVerdict(row: SqlRow, slug: string): MarketCheck["verdict"] | null {
  const value = row[checkVerdictColumn(slug)];
  return typeof value === "string" && FIT_CONTRACT_VERDICTS.includes(value as MarketCheck["verdict"])
    ? value as MarketCheck["verdict"] : null;
}
/* Чем меряли проверку, видно по самому наблюдению: описание контракта для
   записи не нужно, а расхождения между ними быть не может. */
function measurementOfObservation(check: MarketCheck): FitContractMeasurement {
  if (check.band !== undefined) return "scale";
  if (check.value !== undefined) return "threshold";
  if (check.tag !== undefined) return "category";
  return "binary";
}
function marketCheckFromColumns(row: SqlRow, slug: string, measurement: FitContractMeasurement): MarketCheck | null {
  const verdict = marketCheckVerdict(row, slug);
  if (!verdict) return null;
  const column = checkObservationColumn(slug, measurement);
  const observed = column ? row[column] : null;
  return {
    slug,
    verdict,
    ...(measurement === "scale" && typeof observed === "string" && observed.trim() ? { band: observed.trim() } : {}),
    ...(measurement === "threshold" && typeof observed === "number" && Number.isFinite(observed) ? { value: observed } : {}),
    ...(measurement === "category" && typeof observed === "string" && observed.trim() ? { tag: observed.trim() } : {}),
  };
}
function marketContractRev(row: SqlRow): number | null {
  return typeof row.contract_rev === "number" && Number.isSafeInteger(row.contract_rev) && row.contract_rev > 0 ? row.contract_rev : null;
}
/*
  Оценки по личным критериям читаются из колонок: контракт заложил их при
  подтверждении правил, обработка вакансии наполнила. Чем меряли — видно по
  тому, какая из соседних колонок заполнена. Строка без ревизии контракта —
  из старых сессий, у неё остаётся прежний фиксированный набор проверок.
*/
function marketCapsuleChecks(row: SqlRow): MarketCheck[] {
  if (marketContractRev(row) !== null) {
    return marketCheckSlugsInRow(row).flatMap((slug) => {
      const verdict = marketCheckVerdict(row, slug);
      if (!verdict) return [];
      for (const measurement of ["scale", "threshold", "category"] as const) {
        const check = marketCheckFromColumns(row, slug, measurement);
        if (check && (check.band !== undefined || check.value !== undefined || check.tag !== undefined)) return [check];
      }
      return [{ slug, verdict }];
    });
  }
  if (!Object.values(MARKET_CHECK_COLUMNS).every((column) => typeof row[column] === "string")) return [];
  return Object.entries(MARKET_CHECK_COLUMNS).map(([slug, column]) => ({ slug, verdict: row[column] as MarketCheck["verdict"] }));
}
function marketHistoryChecks(row: SqlRow): MarketCheck[] {
  if (marketContractRev(row) !== null && typeof row.checks_json === "string") {
    try {
      const parsed: unknown = JSON.parse(row.checks_json);
      if (!Array.isArray(parsed) || parsed.length < 1 || parsed.length > 12) return [];
      const checks = parsed.flatMap((candidate) => {
        if (!candidate || typeof candidate !== "object") return [];
        const check = candidate as Record<string, unknown>;
        const slug = typeof check.slug === "string" ? check.slug : "";
        const verdict = check.verdict;
        if (!isFitContractSlug(slug)
          || !["PASS", "FAIL", "PARTIAL", "UNKNOWN", "NA"].includes(String(verdict))) return [];
        /* Наблюдение сверх вердикта: испорченное просто отсутствует и роняет
           одну строку статистики, а не всю проверку. */
        const band = typeof check.band === "string" && check.band.trim() ? check.band.trim() : undefined;
        const value = typeof check.value === "number" && Number.isFinite(check.value) ? check.value : undefined;
        const tag = typeof check.tag === "string" && check.tag.trim() ? check.tag.trim() : undefined;
        return [{
          slug,
          verdict: verdict as MarketCheck["verdict"],
          ...(band ? { band } : {}),
          ...(value === undefined ? {} : { value }),
          ...(tag ? { tag } : {}),
        }];
      });
      return checks.length === parsed.length && new Set(checks.map((check) => check.slug)).size === checks.length ? checks : [];
    } catch {
      return [];
    }
  }
  if (!Object.values(MARKET_CHECK_COLUMNS).every((column) => typeof row[column] === "string")) return [];
  return Object.entries(MARKET_CHECK_COLUMNS).map(([slug, column]) => ({ slug, verdict: row[column] as MarketCheck["verdict"] }));
}
function marketDiagnostics(row: SqlRow): Stage1Diagnostic[] {
  return jsonTextArray(row.diagnostics).filter((value): value is Stage1Diagnostic => STAGE1_DIAGNOSTIC_SET.has(value));
}
function marketHasBrokenBlock(row: SqlRow, block: "pay" | "facts" | "fit_detail"): boolean {
  return marketDiagnostics(row).some((code) => code === `${block}_block_missing`
    || code === `${block}_block_malformed`
    || code === `${block}_block_invalid`);
}
function marketPayRecognized(row: SqlRow): boolean {
  return !marketHasBrokenBlock(row, "pay")
    && MARKET_BUY_TAGS.has(String(row.buy_primary))
    && MARKET_TRUST_TAGS.has(String(row.trust));
}
function marketFactsRecognized(row: SqlRow): boolean {
  return !marketHasBrokenBlock(row, "facts") && MARKET_FORMAT_TAGS.has(String(row.format));
}
function marketFitRecognized(row: SqlRow): boolean {
  return !marketHasBrokenBlock(row, "fit_detail")
    && marketCapsuleChecks(row).length > 0
    && ["HIGH", "MID", "LOW", "UNKNOWN"].includes(String(row.odds));
}
function marketFloorBucket(value: unknown): "STATED" | "ZERO" | "SILENT" {
  return typeof value !== "number" ? "SILENT" : value === 0 ? "ZERO" : "STATED";
}
function marketSignature(row: SqlRow): NonNullable<MarketArchetype["signature"]> | null {
  if (!marketPayRecognized(row)) return null;
  return {
    buyPrimary: String(row.buy_primary) as NonNullable<MarketArchetype["signature"]>["buyPrimary"],
    floorBucket: marketFloorBucket(row.floor),
    trust: String(row.trust) as NonNullable<MarketArchetype["signature"]>["trust"],
  };
}
function marketSignatureKey(signature: NonNullable<MarketArchetype["signature"]>): string {
  return `${signature.buyPrimary}:${signature.floorBucket}:${signature.trust}`;
}
function marketWeightedRows(rows: readonly SqlRow[]): WeightedMarketRow[] {
  const employerCounts = new Map<string, number>();
  for (const row of rows) {
    const employer = nullableText(row.employer_key);
    if (employer) increment(employerCounts, employer);
  }
  return rows.map((row) => {
    const employer = nullableText(row.employer_key);
    return { row, weight: employer ? Math.max(MIN_EMPLOYER_WEIGHT, 1 / (employerCounts.get(employer) ?? 1)) : 1 };
  });
}
function marketShare<Row extends WeightedMarketRow>(rows: readonly Row[], matches: (row: Row) => boolean): CandidateCrmMarketCapsuleAnalytics["transparency"]["trust"][number]["share"] {
  const matching = rows.filter(matches);
  const denominatorWeight = rows.reduce((sum, row) => sum + row.weight, 0);
  return {
    count: matching.length,
    denominator: rows.length,
    weightedShare: denominatorWeight > 0 ? matching.reduce((sum, row) => sum + row.weight, 0) / denominatorWeight : null,
    presentation: rows.length >= CANDIDATE_CRM_MARKET_THRESHOLDS.minPercentN ? "percent" : "count",
  };
}
function marketFloorBands(rows: readonly WeightedMarketRow[]): CandidateCrmMarketCapsuleAnalytics["guaranteedFloor"]["bands"] {
  const byCurrency = new Map<string, number[]>();
  for (const { row } of rows) {
    if (typeof row.floor !== "number" || row.floor <= 0) continue;
    const currency = nullableText(row.cur)?.toUpperCase() ?? "UNKNOWN";
    const values = byCurrency.get(currency) ?? [];
    values.push(row.floor);
    byCurrency.set(currency, values);
  }
  return [...byCurrency.entries()].map(([currency, values]) => {
    const sufficient = values.length >= CANDIDATE_CRM_MARKET_THRESHOLDS.minPercentileN;
    return {
      currency,
      sampleSize: values.length,
      minimumSampleSize: CANDIDATE_CRM_MARKET_THRESHOLDS.minPercentileN,
      sufficient,
      p10: sufficient ? percentile(values, 0.1) : null,
      p25: sufficient ? percentile(values, 0.25) : null,
      p50: sufficient ? percentile(values, 0.5) : null,
      p75: sufficient ? percentile(values, 0.75) : null,
      p90: sufficient ? percentile(values, 0.9) : null,
    };
  }).sort((left, right) => left.currency.localeCompare(right.currency));
}
function marketGatedMedian(values: readonly number[], minimumSampleSize: number): CandidateCrmMarketCapsuleAnalytics["portfolio"]["groups"][number]["dreamToFloor"] {
  const sufficient = values.length >= minimumSampleSize;
  return {
    sampleSize: values.length,
    minimumSampleSize,
    sufficient,
    value: sufficient ? percentile(values, 0.5) : null,
  };
}
function marketCheckShares(rows: readonly WeightedMarketRow[]): MarketArchetype["checkFailRates"] {
  const byRevision = new Map<string, { contractRev: number | null; rows: WeightedMarketRow[] }>();
  for (const row of rows) {
    const contractRev = marketContractRev(row.row);
    const key = contractRev === null ? "legacy" : String(contractRev);
    const group = byRevision.get(key) ?? { contractRev, rows: [] };
    group.rows.push(row);
    byRevision.set(key, group);
  }
  return [...byRevision.values()].flatMap((group) => {
    const slugs = [...new Set(group.rows.flatMap(({ row }) => marketCapsuleChecks(row).map((check) => check.slug)))];
    return slugs.map((check) => ({
      check,
      contractRev: group.contractRev,
      share: marketShare(group.rows, ({ row }) => marketCapsuleChecks(row).some((candidate) => candidate.slug === check && candidate.verdict === "FAIL")),
    }));
  }).sort((left, right) => (right.contractRev ?? 0) - (left.contractRev ?? 0)
    || (right.share.weightedShare ?? 0) - (left.share.weightedShare ?? 0)
    || left.check.localeCompare(right.check));
}
type MarketCheckMeta = {
  slug: string;
  kind: "HARD" | "SOFT";
  measurement: FitContractMeasurement;
  label: string;
  bands: string[];
  unit: string | null;
  phrase: string | null;
};
function legacyCheckMeta(row: SqlRow, registry: ReadonlyMap<string, { label: string; measurement: FitContractMeasurement }>): MarketCheckMeta[] {
  const slugs = jsonTextArray(row.slugs_json);
  const kinds = jsonTextArray(row.kinds_json);
  if (!slugs.length || slugs.length !== kinds.length || !slugs.every(isFitContractSlug)) return [];
  return slugs.flatMap((slug, index) => {
    const kind = kinds[index];
    if (kind !== "HARD" && kind !== "SOFT") return [];
    /* Имя ищем по реестру, потом по шаблонам: у ревизии, записанной до
       типизации, описаний проверок нет, а голый слаг на дашборде — не имя. */
    const known = registry.get(slug);
    return [{
      slug,
      kind,
      measurement: known?.measurement ?? "binary",
      label: known?.label ?? fitContractTemplate(slug)?.[1] ?? slug,
      bands: [],
      unit: null,
      phrase: null,
    }];
  });
}
/*
  Персональный дашборд.

  Считается по одной ревизии контракта — самой свежей из тех, по которым в
  окне вообще есть замеры. Смешивать ревизии здесь нельзя: у них разные
  критерии, и «57% не проходят» превратилось бы в среднее по двум разным
  вопросам. Ревизия названа в каждой карточке, так что подпись под цифрой
  всегда честная.

  Знаменатель — вакансии, где проверка применима: NA выведен, потому что это
  не «провал» и не «молчание», а «к этой вакансии вопрос не относится».
*/
function marketCheckStats(
  rows: readonly WeightedMarketRow[],
  metaByRevision: ReadonlyMap<number, MarketCheckMeta[]>,
): CandidateCrmMarketCheckStat[] {
  const revisions = [...new Set(rows.map(({ row }) => marketContractRev(row)).filter((rev): rev is number => rev !== null))];
  const contractRev = revisions.filter((rev) => metaByRevision.has(rev)).sort((left, right) => right - left)[0];
  const meta = contractRev === undefined ? undefined : metaByRevision.get(contractRev);
  if (contractRev === undefined || !meta) return [];
  const revisionRows = rows.filter(({ row }) => marketContractRev(row) === contractRev);
  const ordered = [...meta].sort((left, right) => Number(right.kind === "HARD") - Number(left.kind === "HARD"));
  return ordered.flatMap((check) => {
    const observed = revisionRows.flatMap((weighted) => {
      /* Мерку берём из контракта, а не угадываем по строке: шкала, о которой
         вакансия промолчала, обязана остаться шкалой. */
      const observation = marketCheckFromColumns(weighted.row, check.slug, check.measurement);
      return observation && observation.verdict !== "NA" ? [{ ...weighted, observation }] : [];
    });
    if (!observed.length) return [];
    const shareOf = (matches: (observation: MarketCheck) => boolean) =>
      marketShare(observed, (weighted) => matches(weighted.observation));
    const numbers = check.measurement === "threshold"
      ? marketNumberBand(observed.flatMap(({ observation }) => typeof observation.value === "number" ? [observation.value] : []), check.unit)
      : null;
    return [{
      slug: check.slug,
      kind: check.kind,
      measurement: check.measurement,
      label: check.label,
      phrase: check.phrase,
      contractRev,
      applicableCount: observed.length,
      verdicts: FIT_CONTRACT_VERDICTS.filter((verdict) => verdict !== "NA")
        .map((verdict) => ({ verdict, share: shareOf((observation) => observation.verdict === verdict) })),
      met: shareOf((observation) => observation.verdict === "PASS"),
      missed: shareOf((observation) => observation.verdict === "FAIL"),
      partial: shareOf((observation) => observation.verdict === "PARTIAL"),
      silent: shareOf((observation) => observation.verdict === "UNKNOWN"),
      numbers,
      /* Ступени — только объявленные контрактом и в объявленном порядке: шкала
         читается слева направо от худшего к лучшему, а не по популярности. */
      bands: check.measurement === "scale"
        ? check.bands.map((band) => ({ band, share: shareOf((observation) => observation.band === band) })).filter((row) => row.share.count > 0)
        : [],
      tags: check.measurement === "category" ? marketTagShares(observed) : [],
    }];
  });
}
function marketNumberBand(values: readonly number[], unit: string | null): CandidateCrmMarketNumberBand {
  const sufficient = values.length >= CANDIDATE_CRM_MARKET_THRESHOLDS.minPercentileN;
  return {
    unit,
    sampleSize: values.length,
    minimumSampleSize: CANDIDATE_CRM_MARKET_THRESHOLDS.minPercentileN,
    sufficient,
    p10: sufficient ? percentile(values, 0.1) : null,
    p25: sufficient ? percentile(values, 0.25) : null,
    p50: sufficient ? percentile(values, 0.5) : null,
    p75: sufficient ? percentile(values, 0.75) : null,
    p90: sufficient ? percentile(values, 0.9) : null,
  };
}
const MARKET_CHECK_TAG_LIMIT = 8;
function marketTagShares(
  observed: readonly (WeightedMarketRow & { observation: MarketCheck })[],
): CandidateCrmMarketCheckStat["tags"] {
  const tags = [...new Set(observed.flatMap(({ observation }) => observation.tag ? [observation.tag.toLowerCase()] : []))];
  return tags
    .map((tag) => ({ tag, share: marketShare(observed, (weighted) => weighted.observation.tag?.toLowerCase() === tag) }))
    .sort((left, right) => right.share.count - left.share.count || left.tag.localeCompare(right.tag))
    .slice(0, MARKET_CHECK_TAG_LIMIT);
}
function buildMarketArchetype(
  rows: readonly WeightedMarketRow[],
  eligibleCount: number,
  eligibleWeight: number,
  signature: MarketArchetype["signature"],
  kind: MarketArchetype["kind"],
): MarketArchetype {
  const factsRows = rows.filter(({ row }) => marketFactsRecognized(row));
  const fitRows = rows.filter(({ row }) => marketFitRecognized(row));
  const formatValues = ["REMOTE", "HYBRID", "ONSITE", "FIELD", "CHOICE", "UNSTATED"] as const;
  const stringValues = ["BOSS", "TEAM", "CROWD", "TRAP", "FUTURE"] as const;
  const dreamRatios = rows.flatMap(({ row }) => typeof row.floor === "number" && row.floor > 0 && typeof row.dream === "number"
    ? [row.dream / row.floor] : []);
  const gaps = new Map<string, number[]>();
  for (const { row } of rows) {
    const currency = nullableText(row.cur)?.toUpperCase();
    if (typeof row.floor !== "number" || typeof row.salary_minimum !== "number"
      || !currency || nullableText(row.salary_currency)?.toUpperCase() !== currency) continue;
    const values = gaps.get(currency) ?? [];
    values.push(row.salary_minimum - row.floor);
    gaps.set(currency, values);
  }
  const groupWeight = rows.reduce((sum, row) => sum + row.weight, 0);
  return {
    kind,
    key: signature ? marketSignatureKey(signature) : "tail",
    signature,
    name: signature ? candidateCrmMarketArchetypeName(signature) : "Остальные сделки",
    share: {
      count: rows.length,
      denominator: eligibleCount,
      weightedShare: eligibleWeight > 0 ? groupWeight / eligibleWeight : null,
      presentation: eligibleCount >= CANDIDATE_CRM_MARKET_THRESHOLDS.minPercentN ? "percent" : "count",
    },
    formats: formatValues
      .map((value) => ({ value, share: marketShare(factsRows, ({ row }) => row.format === value) }))
      .filter((item) => item.share.count > 0)
      .sort((left, right) => (right.share.weightedShare ?? 0) - (left.share.weightedShare ?? 0) || left.value.localeCompare(right.value)),
    strings: stringValues
      .map((value) => ({ value, share: marketShare(rows, ({ row }) => new Set(jsonTextArray(row.strings)).has(value)) }))
      .filter((item) => item.share.count > 0)
      .sort((left, right) => (right.share.weightedShare ?? 0) - (left.share.weightedShare ?? 0)
        || right.share.count - left.share.count || left.value.localeCompare(right.value)),
    floorBands: marketFloorBands(rows),
    dreamToFloor: marketGatedMedian(dreamRatios, CANDIDATE_CRM_MARKET_THRESHOLDS.minGapN),
    checkFailRates: marketCheckShares(fitRows),
    advertisedGap: [...gaps.entries()]
      .map(([currency, values]) => ({ currency, metric: marketGatedMedian(values, CANDIDATE_CRM_MARKET_THRESHOLDS.minGapN) }))
      .sort((left, right) => left.currency.localeCompare(right.currency)),
  };
}
function buildMarketPortfolio(rows: readonly WeightedMarketRow[]): CandidateCrmMarketCapsuleAnalytics["portfolio"] {
  const eligible = rows.filter(({ row }) => marketSignature(row));
  const eligibleWeight = eligible.reduce((sum, row) => sum + row.weight, 0);
  const buckets = new Map<string, { signature: NonNullable<MarketArchetype["signature"]>; rows: WeightedMarketRow[]; weight: number }>();
  for (const weighted of eligible) {
    const signature = marketSignature(weighted.row)!;
    const key = marketSignatureKey(signature);
    const bucket = buckets.get(key) ?? { signature, rows: [], weight: 0 };
    bucket.rows.push(weighted);
    bucket.weight += weighted.weight;
    buckets.set(key, bucket);
  }
  const sorted = [...buckets.values()].sort((left, right) => right.weight - left.weight
    || right.rows.length - left.rows.length || marketSignatureKey(left.signature).localeCompare(marketSignatureKey(right.signature)));
  const selected: typeof sorted = [];
  let selectedWeight = 0;
  for (const bucket of sorted) {
    if (selected.length >= PORTFOLIO_LIMIT || selectedWeight / Math.max(eligibleWeight, 1) >= PORTFOLIO_COVERAGE) break;
    selected.push(bucket);
    selectedWeight += bucket.weight;
  }
  const selectedKeys = new Set(selected.map((bucket) => marketSignatureKey(bucket.signature)));
  const tailRows = sorted.filter((bucket) => !selectedKeys.has(marketSignatureKey(bucket.signature))).flatMap((bucket) => bucket.rows);
  return {
    eligibleCount: eligible.length,
    weightedTotal: round(eligibleWeight, 4),
    coveredShare: eligibleWeight > 0 ? selectedWeight / eligibleWeight : 0,
    groups: [
      ...selected.map((bucket) => buildMarketArchetype(bucket.rows, eligible.length, eligibleWeight, bucket.signature, "archetype")),
      ...(tailRows.length ? [buildMarketArchetype(tailRows, eligible.length, eligibleWeight, null, "tail")] : []),
    ],
  };
}
function buildMarketTargets(rows: readonly WeightedMarketRow[]): CandidateCrmMarketCapsuleAnalytics["personal"]["targets"] {
  const floors = new Map<string, number[]>();
  for (const { row } of rows) {
    const signature = marketSignature(row);
    const currency = nullableText(row.cur)?.toUpperCase();
    if (!signature || !currency || typeof row.floor !== "number" || row.floor <= 0) continue;
    const key = `${marketSignatureKey(signature)}:${currency}`;
    const values = floors.get(key) ?? [];
    values.push(row.floor);
    floors.set(key, values);
  }
  const medians = new Map([...floors.entries()].flatMap(([key, values]) => values.length >= CANDIDATE_CRM_MARKET_THRESHOLDS.minPercentileN
    ? [[key, percentile(values, 0.5)!] as const] : []));
  return rows.flatMap(({ row }) => {
    const signature = marketSignature(row);
    if (!signature || !marketFactsRecognized(row) || !marketFitRecognized(row)
      || row.route !== "ROUTE_GOOD" && row.route !== "ROUTE_MEH"
      || marketCapsuleChecks(row).some((check) => check.verdict === "FAIL")) return [];
    const bonuses: CandidateCrmMarketCapsuleAnalytics["personal"]["targets"][number]["bonuses"] = [];
    let score = 0;
    if (row.trust === "OPEN") { score += 2; bonuses.push("OPEN"); }
    if (row.format === "REMOTE") { score += 2; bonuses.push("REMOTE"); }
    else if (row.format === "CHOICE") { score += 1; bonuses.push("CHOICE"); }
    const currency = nullableText(row.cur)?.toUpperCase() ?? null;
    const median = currency ? medians.get(`${marketSignatureKey(signature)}:${currency}`) : undefined;
    if (signature.floorBucket === "STATED" && typeof row.floor === "number" && median !== undefined && row.floor >= median) {
      score += 2;
      bonuses.push("STRONG_FLOOR");
    }
    if (row.route === "ROUTE_GOOD") { score += 1; bonuses.push("GOOD_ROUTE"); }
    if (marketCapsuleChecks(row).some((check) => check.slug === "leverage" && check.verdict === "PASS")) { score += 1; bonuses.push("LEVERAGE"); }
    return [{
      lookupKey: hashId(`${String(row.account_space_hash)}\0${String(row.vacancy_id)}`),
      score,
      bonuses,
      signature,
      archetypeName: candidateCrmMarketArchetypeName(signature),
      floor: typeof row.floor === "number" ? row.floor : null,
      currency,
      format: String(row.format) as CandidateCrmMarketCapsuleAnalytics["personal"]["targets"][number]["format"],
      vacancyTitle: null,
      employerName: null,
      vacancyUrl: null,
      evaluatedAt: String(row.evaluated_at),
    }];
  }).sort((left, right) => right.score - left.score || right.evaluatedAt.localeCompare(left.evaluatedAt) || left.lookupKey.localeCompare(right.lookupKey))
    .slice(0, 10)
    .map(({ evaluatedAt: _evaluatedAt, ...target }) => target);
}
function percentile(values: readonly number[], fraction: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower]!;
  return Math.round(sorted[lower]! + (sorted[upper]! - sorted[lower]!) * (position - lower));
}
function relativeChange(current: number, previous: number): number | null { return previous > 0 ? (current - previous) / previous : current === 0 ? 0 : null; }
function round(value: number, precision: number): number { const factor = 10 ** precision; return Math.round(value * factor) / factor; }
function milliseconds(value: string | null): number { const parsed = Date.parse(value ?? ""); return Number.isFinite(parsed) ? parsed : 0; }
function localDateKeyProjector(timeZone: string): (value: string) => string {
  let formatter: Intl.DateTimeFormat;
  try { formatter = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }); }
  catch { throw new Error("candidate_crm_situation_timezone_invalid"); }
  return (value) => {
    const parts = formatter.formatToParts(new Date(value));
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
    return `${part("year")}-${part("month")}-${part("day")}`;
  };
}
function localDatePartsProjector(timeZone: string): (value: string) => { hour: number; weekday: number } {
  let formatter: Intl.DateTimeFormat;
  try { formatter = new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", hourCycle: "h23", weekday: "short" }); }
  catch { throw new Error("candidate_crm_situation_timezone_invalid"); }
  return (value) => {
    const parts = formatter.formatToParts(new Date(value));
    const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0);
    const weekdayName = parts.find((part) => part.type === "weekday")?.value ?? "Sun";
    return { hour: Math.max(0, Math.min(23, hour)), weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(weekdayName) };
  };
}
