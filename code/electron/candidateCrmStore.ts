import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { access, copyFile, mkdir, mkdtemp, open, readFile, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { brotliCompressSync, brotliDecompressSync, constants as zlibConstants } from "node:zlib";
import { safeStorage } from "electron";
import type { CandidateCrmActivityCursor, CandidateCrmAutopilotRunEvent, CandidateCrmCompany, CandidateCrmCompanyActivityPage, CandidateCrmConversationDetail, CandidateCrmConversationMessage, CandidateCrmOpportunity, CandidateCrmSnapshot, CandidateCrmSourceOutcome } from "../src/domain/candidate-crm/CandidateCrmSnapshot";
import { candidateCrmProjectionValidUntil, projectCandidateCrm, projectCandidateCrmActivityEvents, type CandidateCrmSourceEntity, type CandidateCrmVacancyEvaluationRollup } from "../src/domain/candidate-crm/projectCandidateCrm";
import { writeFileAtomic } from "./atomicFile";
import {
  type FitContractConfirmation,
  type FitContractRevision,
  validFitContractDraft,
} from "../src/domain/fit-contract/FitContract";

export const CANDIDATE_CRM_ENTITY_TYPES = ["profile", "resume", "negotiation", "resume_view", "resume_metric_snapshot", "chat_summary", "conversation", "message", "vacancy_detail", "employer_detail", "company_intelligence", "vacancy_evaluation", "fit_contract", "crm_summary", "autopilot_settings", "questionnaire", "candidate_memory", "conversation_autopilot", "opportunity_autopilot", "opportunity_stage_evidence", "chat_reply", "action_receipt", "hh_subject_binding", "account_space_deletion", "sync_checkpoint"] as const;
export type CandidateCrmEntityType = (typeof CANDIDATE_CRM_ENTITY_TYPES)[number];

export type CandidateCrmEntityInput = {
  entityKey: string;
  entityType: CandidateCrmEntityType;
  accountSpaceId: string;
  observedAt: string;
  payload: Record<string, unknown>;
};

export type CandidateCrmRunSummary = {
  event: "candidate_crm_collection_completed";
  runId: string;
  startedAt: string;
  finishedAt: string;
  lookbackDays: number;
  collectionKind: "activity" | "full";
  accountCount: number;
  observedEntities: number;
  changedEntities: number;
  status: "completed" | "partial" | "skipped" | "failed";
  errors: string[];
  sourceOutcomes?: CandidateCrmSourceOutcome[];
};

export type CandidateCrmRunProgress = {
  event: "candidate_crm_collection_progress";
  runId: string;
  startedAt: string;
  updatedAt: string;
  lookbackDays: number;
  collectionKind: "activity" | "full";
  accountIndex: number;
  accountCount: number;
  stage: "starting" | "profile" | "resumes" | "resume_history" | "negotiations" | "chat_index" | "chat_history" | "enrichment" | "committing";
  completedUnits: number;
  totalUnits: number;
  observedEntities: number;
  errorCount: number;
  detail?: string | null;
  currentItem?: string | null;
  discoveredChats?: number;
  visitedChats?: number;
  messagesRead?: number;
};

export type StoredEntity = CandidateCrmEntityInput & {
  payloadHash: string;
  firstObservedAt: string;
  lastObservedAt: string;
};

type CandidateCrmState = {
  schemaVersion: 1;
  updatedAt: string;
  providerDataUpdatedAt: string;
  lastCollectionAt: string | null;
  lastCollectionStatus: CandidateCrmRunSummary["status"] | null;
  lastCollectionErrors: string[];
  lastSourceOutcomes: CandidateCrmSourceOutcome[];
  entities: Record<string, StoredEntity>;
};

type CandidateCrmMetadata = Omit<CandidateCrmState, "entities"> & {
  analyticsRevision: number;
  snapshotRevision: number;
};

export type CandidateCrmTimelineCursor = { eventAt: string; entityKey: string };
export type CandidateCrmTimelineQuery = {
  entityType: CandidateCrmEntityType;
  accountSpaceIds?: ReadonlySet<string>;
  from?: string;
  to?: string;
  after?: CandidateCrmTimelineCursor;
  limit?: number;
  direction?: "asc" | "desc";
};
export type CandidateCrmTimelinePage = { entities: StoredEntity[]; nextCursor: CandidateCrmTimelineCursor | null };
export type CandidateCrmEvaluationCompanyPage = {
  companies: CandidateCrmVacancyEvaluationRollup["companies"];
  profiles: StoredEntity[];
  total: number;
  nextCursor: CandidateCrmTimelineCursor | null;
};

type EncryptedEntityRow = {
  key_hash: Uint8Array;
  entity_type: string;
  account_space_hash: Uint8Array;
  observed_at: number;
  event_at: number;
  vacancy_hash: Uint8Array | null;
  employer_hash: Uint8Array | null;
  chat_hash: Uint8Array | null;
  subject_hash: Uint8Array | null;
  fingerprint_hash: Uint8Array | null;
  company_hash: Uint8Array | null;
  payload: Uint8Array;
};
type EvaluationCompanyGroup = {
  accountHash: Buffer;
  companyHash: Buffer;
  eventAt: number;
  keyHash: Buffer;
};
type DecodedEntityRow = { entity: StoredEntity; eventAt: number };
type SqlInput = null | number | bigint | string | NodeJS.ArrayBufferView;
type EntitySelectQuery = {
  entityTypes?: readonly CandidateCrmEntityType[];
  accountSpaceIds?: ReadonlySet<string>;
  from?: number;
  to?: number;
  after?: { eventAt: number; keyHash: Buffer };
  limit?: number;
  orderByEvent?: boolean;
  direction?: "asc" | "desc";
  includeGlobalAccount?: boolean;
  unordered?: boolean;
};
type SnapshotCacheEntry = {
  sourceRevision: number;
  validUntil: number;
  snapshot: CandidateCrmSnapshot;
};

export type PendingAccountSpaceDeletion = { spaceId: string; requestedAt: string };

const MAX_LEGACY_ENTITIES = 100_000;
const MAX_ENTITY_KEY = 512;
const MAX_PAYLOAD_BYTES = 1_500_000;
const MAX_DECRYPTED_DATABASE_PAYLOAD = 2_000_000;
const MAX_TIMELINE_PAGE = 5_000;
const COMPRESS_MIN_BYTES = 1_024;
// v10 reserves append-only temporal entity names. Their payloads stay additive,
// so older rows need no rewrite and legacy payloads remain readable as-is.
const DATABASE_SCHEMA_VERSION = 10;
const ROLLUP_REBUILD_CHANGE_THRESHOLD = 1_000;
const LEGACY_CLEANUP_SETTING = "legacy_cleanup_pending_v1";
const MAX_CONVERSATION_MESSAGES = 500;
const MAX_AI_CONTEXT_MESSAGES = 60;
const MAX_MESSAGE_TEXT = 20_000;
const MAX_AUTOPILOT_EVENTS = 200;
const AUTOPILOT_EVENT_TAIL_BYTES = 4_194_304;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/u;
const ANALYTICS_ENTITY_TYPES = new Set<CandidateCrmEntityType>([
  "negotiation",
  "conversation",
  "message",
  "resume_view",
  "opportunity_stage_evidence",
  "hh_subject_binding",
]);

export class CandidateCrmStore {
  readonly #directory: string;
  readonly #statePath: string;
  readonly #stateBackupPath: string;
  readonly #observationsPath: string;
  readonly #runsPath: string;
  readonly #progressPath: string;
  readonly #autopilotEventsPath: string;
  readonly #databasePath: string;
  #writeQueue: Promise<void> = Promise.resolve();
  #metadataCache: CandidateCrmMetadata | null = null;
  #readyLoad: Promise<void> | null = null;
  #database: DatabaseSync | null = null;
  #databaseLoad: Promise<DatabaseSync> | null = null;
  #dataKey: Buffer | null = null;
  #snapshotCache = new Map<string, SnapshotCacheEntry>();
  #companyActivityCache: { sourceRevision: number; companyId: string; events: CandidateCrmCompanyActivityPage["events"] } | null = null;

  constructor(directory: string) {
    this.#directory = directory;
    this.#statePath = join(directory, "latest.v1.enc");
    this.#stateBackupPath = join(directory, "latest.v1.enc.bak");
    this.#observationsPath = join(directory, "observations.v1.ndjson.enc");
    this.#runsPath = join(directory, "runs.v1.ndjson");
    this.#progressPath = join(directory, "current-run.v1.json");
    this.#autopilotEventsPath = join(directory, "autopilot-events.v1.ndjson");
    this.#databasePath = join(directory, "candidate-crm.v2.sqlite3");
  }

  async readEntities(entityType?: CandidateCrmEntityType, accountSpaceIds?: ReadonlySet<string>): Promise<StoredEntity[]> {
    await this.#writeQueue;
    const { database, key } = await this.#readyDatabase();
    return this.#selectEntities(database, key, { entityTypes: entityType ? [entityType] : undefined, accountSpaceIds });
  }

  async readLatestFitContract(): Promise<FitContractRevision | null> {
    const history = await this.readFitContractHistory(1);
    return history[0] ?? null;
  }

  async readFitContractHistory(limit = 100): Promise<FitContractRevision[]> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000) throw new Error("fit_contract_history_limit_invalid");
    await this.#writeQueue;
    const { database, key } = await this.#readyDatabase();
    return this.#selectEntities(database, key, {
      entityTypes: ["fit_contract"],
      limit,
      orderByEvent: true,
      direction: "desc",
      includeGlobalAccount: true,
    }).map((entity) => parseFitContractRevision(entity.payload));
  }

  async confirmFitContract(input: FitContractConfirmation): Promise<FitContractRevision> {
    const confirmation = parseFitContractConfirmation(input);
    let confirmed: FitContractRevision | null = null;
    const pending = this.#writeQueue.then(async () => {
      const { database, key, metadata } = await this.#readyDatabase();
      const confirmedAt = new Date().toISOString();
      const nextMetadata = { ...metadata, updatedAt: confirmedAt, snapshotRevision: metadata.snapshotRevision + 1 };
      transaction(database, () => {
        const rows = database.prepare("SELECT * FROM entities WHERE entity_type='fit_contract'")
          .all() as EncryptedEntityRow[];
        const currentMax = this.#decodeRows(database, key, rows)
          .reduce((maximum, row) => Math.max(maximum, parseFitContractRevision(row.entity.payload).contractRev), 0);
        confirmed = { ...confirmation, contractRev: currentMax + 1, confirmedAt };
        const entity = parseEntity({
          entityKey: `global:fit_contract:global:${confirmed.contractRev}`,
          entityType: "fit_contract",
          accountSpaceId: "global",
          observedAt: confirmedAt,
          payload: confirmed as unknown as Record<string, unknown>,
        });
        const stored: StoredEntity = {
          ...entity,
          payloadHash: hashPayload(entity.payload),
          firstObservedAt: confirmedAt,
          lastObservedAt: confirmedAt,
        };
        this.#insertStoredEntities(database, key, [stored], "entities");
        this.#writeMetadataRow(database, key, nextMetadata);
      });
      this.#metadataCache = nextMetadata;
    });
    this.#writeQueue = pending.then(() => undefined, () => undefined);
    await pending;
    if (!confirmed) throw new Error("fit_contract_confirm_failed");
    return structuredClone(confirmed);
  }

  async readAnalyticsRevision(): Promise<number> {
    await this.#writeQueue;
    return (await this.#readyDatabase()).metadata.analyticsRevision;
  }

  async readCollectionMetadata(): Promise<{ lastCollectionAt: string | null; sourceOutcomes: CandidateCrmSourceOutcome[] }> {
    await this.#writeQueue;
    const metadata = (await this.#readyDatabase()).metadata;
    return { lastCollectionAt: metadata.lastCollectionAt, sourceOutcomes: structuredClone(metadata.lastSourceOutcomes) };
  }

  async *exportEntityPages(pageSize = 500): AsyncGenerator<StoredEntity[]> {
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > MAX_TIMELINE_PAGE) throw new Error("candidate_crm_timeline_limit_invalid");
    await this.#writeQueue;
    const { key } = await this.#readyDatabase();
    const reader = new DatabaseSync(this.#databasePath, { readOnly: true, defensive: true, timeout: 5_000 });
    try {
      // A separate WAL reader gives the whole archive one stable point in time
      // without blocking the CRM writer. While a very large manual export is
      // open, SQLite may retain newer WAL frames until this transaction ends;
      // hence pages stay small and the transaction is closed in finally even if
      // JSON serialization or the destination disk fails halfway through.
      reader.exec("PRAGMA query_only=ON; PRAGMA busy_timeout=5000; BEGIN");
      for (const entityType of CANDIDATE_CRM_ENTITY_TYPES) {
        const rows = reader.prepare(`SELECT * FROM entities WHERE entity_type=?
          ORDER BY account_space_hash,event_at,key_hash`).iterate(entityType);
        let page: EncryptedEntityRow[] = [];
        for (const raw of rows) {
          page.push(raw as unknown as EncryptedEntityRow);
          if (page.length < pageSize) continue;
          yield this.#decodeRows(reader, key, page).map((row) => row.entity);
          page = [];
        }
        if (page.length) yield this.#decodeRows(reader, key, page).map((row) => row.entity);
      }
    } finally {
      try { reader.exec("ROLLBACK"); } catch {}
      reader.close();
    }
  }

  async readEntity(entityKey: string): Promise<StoredEntity | null> {
    const parsedKey = text(entityKey, MAX_ENTITY_KEY);
    await this.#writeQueue;
    const { database, key } = await this.#readyDatabase();
    return this.#readStoredEntity(database, key, parsedKey);
  }

  async readVacancyEvaluationsForCandidates(
    accountSpaceId: string,
    hhSubjectKey: string,
    vacancyIds: readonly string[],
    vacancyFingerprints: readonly string[],
  ): Promise<StoredEntity[]> {
    const spaceId = text(accountSpaceId, 128);
    const subjectKey = text(hhSubjectKey, 128);
    const ids = [...new Set(vacancyIds.map((value) => text(value, 128)))];
    const fingerprints = [...new Set(vacancyFingerprints.map((value) => boundedIndexValue(value, 4_096)))];
    if (!ids.length && !fingerprints.length) return [];
    await this.#writeQueue;
    const { database, key } = await this.#readyDatabase();
    const accountHash = blindHash(key, spaceId);
    const subjectHash = blindHash(key, subjectKey);
    const rows = new Map<string, EncryptedEntityRow>();
    const collect = (column: "vacancy_hash" | "fingerprint_hash", values: readonly string[]) => {
      for (let offset = 0; offset < values.length; offset += 500) {
        const chunk = values.slice(offset, offset + 500);
        const found = database.prepare(`SELECT * FROM entities WHERE entity_type='vacancy_evaluation'
          AND account_space_hash=? AND subject_hash=? AND ${column} IN (${chunk.map(() => "?").join(",")})`)
          .all(accountHash, subjectHash, ...chunk.map((value) => blindHash(key, value))) as EncryptedEntityRow[];
        for (const row of found) rows.set(Buffer.from(row.key_hash).toString("hex"), row);
      }
    };
    collect("vacancy_hash", ids);
    collect("fingerprint_hash", fingerprints);
    return this.#decodeRows(database, key, [...rows.values()]).map((row) => row.entity);
  }

  async readTimelinePage(query: CandidateCrmTimelineQuery): Promise<CandidateCrmTimelinePage> {
    if (!CANDIDATE_CRM_ENTITY_TYPES.includes(query.entityType)) throw new Error("candidate_crm_invalid_entity");
    const limit = query.limit === undefined ? 500 : Number(query.limit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_TIMELINE_PAGE) throw new Error("candidate_crm_timeline_limit_invalid");
    const from = query.from === undefined ? undefined : Date.parse(timestamp(query.from));
    const to = query.to === undefined ? undefined : Date.parse(timestamp(query.to));
    if (from !== undefined && to !== undefined && from >= to) throw new Error("candidate_crm_timeline_range_invalid");
    await this.#writeQueue;
    const { database, key } = await this.#readyDatabase();
    const after = query.after ? { eventAt: Date.parse(timestamp(query.after.eventAt)), keyHash: hashEntityKey(key, text(query.after.entityKey, MAX_ENTITY_KEY)) } : undefined;
    const selectPage = (accountSpaceIds: ReadonlySet<string> | undefined) => this.#selectEntityRows(database, key, {
      entityTypes: [query.entityType], accountSpaceIds, from, to, after, limit: limit + 1, orderByEvent: true, direction: query.direction,
      // Timeline entity types are always owned by a concrete HH account. Adding
      // the synthetic global scope turns an index range into a merge + temp sort.
      includeGlobalAccount: false,
    });
    const spaces = query.accountSpaceIds ? [...query.accountSpaceIds] : [];
    let rows = spaces.length > 1
      ? spaces.flatMap((spaceId) => selectPage(new Set([spaceId])))
      : selectPage(query.accountSpaceIds);
    if (spaces.length > 1) {
      // SQLite otherwise sorts every matching row for IN(account...). Each
      // account range is already index-ordered; this tiny k-way equivalent only
      // merges at most (page size + 1) rows per configured account.
      const direction = query.direction === "desc" ? -1 : 1;
      const hashes = new Map<string, Buffer>();
      const rowHash = (row: DecodedEntityRow) => {
        const cached = hashes.get(row.entity.entityKey);
        if (cached) return cached;
        const value = hashEntityKey(key, row.entity.entityKey);
        hashes.set(row.entity.entityKey, value);
        return value;
      };
      rows = rows.sort((left, right) => direction * (left.eventAt - right.eventAt || Buffer.compare(rowHash(left), rowHash(right)))).slice(0, limit + 1);
    }
    const pageRows = rows.slice(0, limit);
    const entities = pageRows.map((row) => row.entity);
    const last = pageRows.at(-1);
    return {
      entities,
      nextCursor: rows.length > limit && last ? { eventAt: new Date(last.eventAt).toISOString(), entityKey: last.entity.entityKey } : null,
    };
  }

  async readVacancyEvaluationCompanyPage(
    query: { after?: CandidateCrmTimelineCursor; limit?: number },
    accountSpaceIds?: ReadonlySet<string>,
  ): Promise<CandidateCrmEvaluationCompanyPage> {
    const limit = query.limit === undefined ? 250 : Number(query.limit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 250) throw new Error("candidate_crm_timeline_limit_invalid");
    await this.#writeQueue;
    const { database, key } = await this.#readyDatabase();
    let after: { eventAt: number; accountHash: Buffer; companyHash: Buffer } | undefined;
    if (query.after) {
      const eventAt = Date.parse(timestamp(query.after.eventAt));
      const row = database.prepare("SELECT * FROM entities WHERE key_hash=?").get(hashEntityKey(key, text(query.after.entityKey, MAX_ENTITY_KEY))) as EncryptedEntityRow | undefined;
      if (!row || row.entity_type !== "vacancy_evaluation" || !row.company_hash || Number(row.event_at) !== eventAt) throw new Error("candidate_crm_timeline_cursor_invalid");
      const entity = this.#decodeRows(database, key, [row])[0]!.entity;
      if (!inAccountScope(entity, accountSpaceIds)) throw new Error("candidate_crm_timeline_cursor_invalid");
      after = { eventAt, accountHash: Buffer.from(row.account_space_hash), companyHash: Buffer.from(row.company_hash) };
    }
    return this.#readVacancyEvaluationCompanies(database, key, accountSpaceIds, after, limit);
  }

  async readSnapshot(now = new Date().toISOString(), accountSpaceIds?: ReadonlySet<string>): Promise<CandidateCrmSnapshot> {
    await this.#writeQueue;
    const { database, key, metadata } = await this.#readyDatabase();
    const generatedAt = timestamp(now);
    const scopeKey = accountSpaceIds ? [...accountSpaceIds].sort().join("\0") : "*";
    const cached = this.#snapshotCache.get(scopeKey);
    if (cached?.sourceRevision === metadata.snapshotRevision && Date.parse(generatedAt) < cached.validUntil) {
      return { ...structuredClone(cached.snapshot), generatedAt };
    }
    const entities = this.#selectEntities(database, key, {
      // Current resume rows carry the latest metrics. Historical daily snapshots
      // remain encrypted for trend queries, but must not all be decrypted every
      // time the workspace opens.
      entityTypes: ["profile", "resume", "negotiation", "resume_view", "chat_summary", "conversation", "message", "conversation_autopilot", "opportunity_autopilot", "questionnaire"],
      accountSpaceIds,
    });
    const evaluations = this.#readVacancyEvaluationProjection(database, key, accountSpaceIds);
    const companyProfiles = this.#readCompanyProfiles(database, key, [...entities, ...evaluations.rollup.companies.map((company) => company.sample)]);
    const crm = projectCandidateCrm(
      [...entities, ...companyProfiles, ...evaluations.latest].filter(isCandidateCrmSourceEntity),
      metadata.providerDataUpdatedAt,
      generatedAt,
      {
        completeness: collectionCompleteness(metadata),
        errors: metadata.lastCollectionErrors,
        lastCollectionAt: metadata.lastCollectionAt,
        sourceOutcomes: metadata.lastSourceOutcomes.filter((outcome) => !accountSpaceIds || accountSpaceIds.has(outcome.accountSpaceId)),
      },
      evaluations.rollup,
      { includeActivityEvents: false },
    );
    const snapshot: CandidateCrmSnapshot = {
      ...crm,
      totals: { ...crm.totals, companies: Math.max(crm.totals.companies, evaluations.companyTotal) },
      vacancyEvaluationNextCursor: evaluations.nextCursor
        ? { evaluatedAt: evaluations.nextCursor.eventAt, evaluationId: evaluations.nextCursor.entityKey }
        : null,
      companyEvaluationTotal: evaluations.companyTotal,
      companyEvaluationNextCursor: evaluations.companyNextCursor
        ? { evaluatedAt: evaluations.companyNextCursor.eventAt, evaluationId: evaluations.companyNextCursor.entityKey }
        : null,
    };
    this.#snapshotCache.clear();
    this.#snapshotCache.set(scopeKey, {
      sourceRevision: metadata.snapshotRevision,
      validUntil: candidateCrmProjectionValidUntil(entities.filter(isCandidateCrmSourceEntity), metadata.providerDataUpdatedAt, generatedAt),
      snapshot: structuredClone(snapshot),
    });
    return snapshot;
  }

  async readCompanyActivityPage(
    company: Pick<CandidateCrmCompany, "companyId" | "accountSpaceId" | "employerId" | "employerName">,
    opportunities: readonly CandidateCrmOpportunity[],
    after?: CandidateCrmActivityCursor,
    requestedLimit = 200,
  ): Promise<CandidateCrmCompanyActivityPage> {
    const accountSpaceId = text(company.accountSpaceId, 128);
    const companyId = text(company.companyId, MAX_ENTITY_KEY);
    const employerId = company.employerId ? text(company.employerId, 512) : null;
    const employerName = optionalText(company.employerName);
    const limit = Number(requestedLimit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new Error("candidate_crm_activity_limit_invalid");
    const scopedOpportunities = opportunities.filter((opportunity) => opportunity.accountSpaceId === accountSpaceId);
    await this.#writeQueue;
    const { database, key, metadata } = await this.#readyDatabase();
    let events = this.#companyActivityCache?.sourceRevision === metadata.snapshotRevision
      && this.#companyActivityCache.companyId === companyId
      ? this.#companyActivityCache.events
      : null;
    if (!events) {
      const accountHash = blindHash(key, accountSpaceId);
      const rows = new Map<string, EncryptedEntityRow>();
      const addRows = (items: EncryptedEntityRow[]) => {
        for (const row of items) rows.set(Buffer.from(row.key_hash).toString("hex"), row);
      };
      if (employerId) {
        addRows(database.prepare(`SELECT * FROM entities WHERE account_space_hash=? AND employer_hash=?
          AND entity_type IN ('negotiation','message','resume_view')`).all(accountHash, blindHash(key, employerId)) as EncryptedEntityRow[]);
      } else {
        addRows(database.prepare("SELECT * FROM entities WHERE account_space_hash=? AND entity_type='resume_view'")
          .all(accountHash) as EncryptedEntityRow[]);
      }
      const readChat = database.prepare(`SELECT * FROM entities WHERE account_space_hash=? AND chat_hash=?
        AND entity_type IN ('negotiation','message')`);
      const readVacancy = database.prepare(`SELECT * FROM entities WHERE account_space_hash=? AND vacancy_hash=?
        AND entity_type IN ('negotiation','message')`);
      for (const chatId of new Set(scopedOpportunities.flatMap((opportunity) => opportunity.chatId ? [opportunity.chatId] : []))) {
        addRows(readChat.all(accountHash, blindHash(key, chatId)) as EncryptedEntityRow[]);
      }
      for (const vacancyId of new Set(scopedOpportunities.flatMap((opportunity) => opportunity.vacancyId ? [opportunity.vacancyId] : []))) {
        addRows(readVacancy.all(accountHash, blindHash(key, vacancyId)) as EncryptedEntityRow[]);
      }
      const selectedName = normalizeCompanyIndex(employerName ?? "");
      const entities = this.#decodeRows(database, key, [...rows.values()]).map((row) => row.entity).filter((entity) => {
        if (entity.entityType !== "resume_view") return true;
        const view = record(entity.payload.view);
        const viewEmployerId = optionalText(view.employerId);
        if (employerId && viewEmployerId) return employerId === viewEmployerId;
        return Boolean(selectedName && normalizeCompanyIndex(optionalText(view.employerName) ?? "") === selectedName);
      });
      events = projectCandidateCrmActivityEvents(entities.filter(isCandidateCrmSourceEntity), scopedOpportunities)
        .map((event) => ({ ...event, companyId }));
      this.#companyActivityCache = { sourceRevision: metadata.snapshotRevision, companyId, events };
    }
    let offset = 0;
    if (after) {
      const occurredAt = timestamp(after.occurredAt);
      const eventId = text(after.eventId, MAX_ENTITY_KEY);
      const index = events.findIndex((event) => event.eventId === eventId && event.occurredAt === occurredAt);
      if (index < 0) throw new Error("candidate_crm_activity_cursor_invalid");
      offset = index + 1;
    }
    const page = events.slice(offset, offset + limit);
    const last = page.at(-1);
    return {
      events: structuredClone(page),
      total: events.length,
      nextCursor: offset + page.length < events.length && last ? { occurredAt: last.occurredAt, eventId: last.eventId } : null,
    };
  }

  async readConversationDetail(conversationId: string, accountSpaceIds?: ReadonlySet<string>): Promise<CandidateCrmConversationDetail> {
    if (!conversationId || conversationId.length > MAX_ENTITY_KEY || CONTROL_CHARACTER_PATTERN.test(conversationId)) throw new Error("candidate_crm_invalid_conversation_id");
    await this.#writeQueue;
    const { database, key, metadata } = await this.#readyDatabase();
    const sourceConversation = this.#readStoredEntity(database, key, conversationId);
    if (!sourceConversation || sourceConversation.entityType !== "conversation" || !inAccountScope(sourceConversation, accountSpaceIds)) throw new Error("candidate_crm_conversation_not_found");
    const chatId = optionalText(sourceConversation.payload.chatId);
    if (!chatId) throw new Error("candidate_crm_conversation_not_found");
    const accountHash = blindHash(key, sourceConversation.accountSpaceId);
    const chatHash = blindHash(key, chatId);
    const vacancyId = optionalText(sourceConversation.payload.vacancyId);
    const clauses = ["account_space_hash=?", "((chat_hash=? AND entity_type IN ('conversation','negotiation','chat_summary','questionnaire','conversation_autopilot'))"];
    const values: SqlInput[] = [accountHash, chatHash];
    if (vacancyId) { clauses[1] += " OR (vacancy_hash=? AND entity_type IN ('negotiation','opportunity_autopilot'))"; values.push(blindHash(key, vacancyId)); }
    clauses[1] += ")";
    const related = this.#decodeRows(database, key, database.prepare(`SELECT * FROM entities WHERE ${clauses.join(" AND ")} ORDER BY observed_at,key_hash`).all(...values) as EncryptedEntityRow[]).map((row) => row.entity);
    const messageRows = database.prepare("SELECT * FROM entities WHERE entity_type='message' AND account_space_hash=? AND chat_hash=? ORDER BY event_at DESC,key_hash DESC LIMIT ?").all(accountHash, chatHash, MAX_CONVERSATION_MESSAGES) as EncryptedEntityRow[];
    const messages = this.#decodeRows(database, key, messageRows).reverse().map((row) => row.entity);
    const totalMessages = Number((database.prepare("SELECT COUNT(*) AS count FROM entities WHERE entity_type='message' AND account_space_hash=? AND chat_hash=?").get(accountHash, chatHash) as { count?: unknown } | undefined)?.count ?? 0);
    const scopedEntities = [...related, ...messages];
    const snapshot = projectCandidateCrm(scopedEntities.filter(isCandidateCrmSourceEntity), metadata.updatedAt);
    const conversation = snapshot.conversations.find((candidate) => candidate.conversationId === conversationId);
    if (!conversation) throw new Error("candidate_crm_conversation_not_found");
    const opportunity = snapshot.opportunities.find((candidate) => candidate.opportunityId === conversation.opportunityId);
    if (!opportunity) throw new Error("candidate_crm_conversation_not_found");
    const summary = scopedEntities.find((entity) => entity.entityType === "chat_summary" && entity.accountSpaceId === opportunity.accountSpaceId && entity.payload.chatId === conversation.chatId);
    const projectedMessages = messages.map(projectConversationMessage);
    const source = sourceConversation.payload;
    return {
      schemaVersion: 1,
      conversationId,
      opportunityId: opportunity.opportunityId,
      accountSpaceId: opportunity.accountSpaceId,
      chatId: conversation.chatId,
      title: optionalText(summary?.payload.title),
      subtitle: optionalText(summary?.payload.subtitle) ?? opportunity.employerName,
      sourceUrl: `https://hh.ru/chat/${encodeURIComponent(conversation.chatId)}`,
      totalMessages,
      truncated: totalMessages > projectedMessages.length,
      historyComplete: source.historyComplete === true,
      resourcesTruncated: source.resourcesTruncated === true,
      state: {
        conversationType: optionalText(source.conversationType) ?? "unknown",
        applicantState: optionalText(source.applicantState),
        initialTopicType: optionalText(source.initialTopicType),
        currentTopicType: optionalText(source.currentTopicType),
        topicSource: optionalText(source.topicSource),
        availableTransitions: boundedTextArray(source.availableTransitions),
        videoInterviewState: optionalText(source.videoInterviewState),
        applicantQuestionState: optionalText(source.applicantQuestionState),
        unreadCount: boundedNonnegativeInteger(summary?.payload.unreadCount ?? source.unreadCount),
        pinned: nullableBoolean(source.pinned),
        notificationEnabled: nullableBoolean(source.notificationEnabled),
        writeAllowed: nullableBoolean(source.writeAllowed),
        writeDisabledReasons: boundedTextArray(source.writeDisabledReasons),
        enabledOperations: boundedTextArray(source.enabledOperations),
        ownerViolatesRules: nullableBoolean(source.ownerViolatesRules),
        ownerEmployerId: optionalText(source.ownerEmployerId),
        ownerEmployerState: optionalText(source.ownerEmployerState),
        lastViewedByOpponentMessageId: optionalText(source.lastViewedByOpponentMessageId),
        lastViewedByCurrentUserMessageId: optionalText(source.lastViewedByCurrentUserMessageId),
        onlineUntilTime: optionalTimestamp(source.onlineUntilTime),
        lastActivityTime: optionalTimestamp(source.lastActivityTime),
        callAvailable: nullableBoolean(source.callAvailable),
        responseReminderAllowed: nullableBoolean(source.responseReminderAllowed),
        sendFileAllowed: nullableBoolean(source.sendFileAllowed),
        hasAutomationParticipant: source.hasAutomationParticipant === true,
      },
      participants: boundedConversationParticipants(source.participants),
      missingResources: boundedResourceIds(source.missingResources),
      resumeHashById: boundedStringMap(source.resumeHashById),
      resourceSnapshots: boundedStructuredResources(source.resourceSnapshots),
      negotiationTopics: boundedNegotiationTopics(source.negotiationTopics),
      messages: projectedMessages,
    };
  }

  async readCompanyResearchEntities(accountSpaceId: string, employerId: string, chatIds: readonly string[]): Promise<StoredEntity[]> {
    const spaceId = text(accountSpaceId, 128);
    const companyId = text(employerId, 128);
    const chats = [...new Set(chatIds.map((chatId) => text(chatId, 128)))];
    await this.#writeQueue;
    const { database, key } = await this.#readyDatabase();
    const accountHash = blindHash(key, spaceId);
    const evaluationRows = database.prepare(`SELECT * FROM entities WHERE entity_type='vacancy_evaluation'
      AND account_space_hash=? AND company_hash=? ORDER BY event_at DESC,key_hash DESC LIMIT 100`)
      .all(accountHash, blindHash(key, `id:${companyId}`)) as EncryptedEntityRow[];
    const messageRows: EncryptedEntityRow[] = [];
    for (let offset = 0; offset < chats.length; offset += 500) {
      const chunk = chats.slice(offset, offset + 500);
      messageRows.push(...database.prepare(`SELECT * FROM entities WHERE entity_type='message' AND account_space_hash=?
        AND chat_hash IN (${chunk.map(() => "?").join(",")}) ORDER BY event_at DESC,key_hash DESC LIMIT 100`)
        .all(accountHash, ...chunk.map((chatId) => blindHash(key, chatId))) as EncryptedEntityRow[]);
    }
    messageRows.sort((left, right) => Number(right.event_at) - Number(left.event_at) || Buffer.compare(Buffer.from(right.key_hash), Buffer.from(left.key_hash)));
    const control = this.#readStoredEntity(database, key, `${spaceId}:company_intelligence:${companyId}`);
    return [
      ...this.#decodeRows(database, key, evaluationRows).map((row) => row.entity),
      ...this.#decodeRows(database, key, messageRows.slice(0, 100)).map((row) => row.entity),
      ...(control ? [control] : []),
    ];
  }

  async readAiContextEntities(accountSpaceId: string, chatId: string, evidenceEntityKeys: readonly string[] = []): Promise<StoredEntity[]> {
    const spaceId = text(accountSpaceId, 128);
    const currentChatId = text(chatId, 128);
    const evidenceKeys = [...new Set(evidenceEntityKeys.slice(0, 200).map((entityKey) => text(entityKey, MAX_ENTITY_KEY)))];
    await this.#writeQueue;
    const { database, key } = await this.#readyDatabase();
    const accountHash = blindHash(key, spaceId);
    const chatHash = blindHash(key, currentChatId);
    const relatedRows = database.prepare(`SELECT * FROM entities WHERE account_space_hash=? AND chat_hash=?
      AND entity_type IN ('conversation','negotiation','chat_summary','questionnaire') ORDER BY event_at,key_hash`)
      .all(accountHash, chatHash) as EncryptedEntityRow[];
    const messageRows = database.prepare(`SELECT * FROM entities WHERE account_space_hash=? AND chat_hash=? AND entity_type='message'
      ORDER BY event_at DESC,key_hash DESC LIMIT ?`).all(accountHash, chatHash, MAX_AI_CONTEXT_MESSAGES) as EncryptedEntityRow[];
    const related = this.#decodeRows(database, key, [...relatedRows, ...messageRows]).map((row) => row.entity);
    const vacancyId = related.flatMap((entity) => {
      const value = optionalText(entity.payload.vacancyId);
      return value ? [value] : [];
    })[0];
    const vacancyRows = vacancyId ? database.prepare(`SELECT * FROM entities WHERE account_space_hash=? AND vacancy_hash=?
      AND entity_type IN ('negotiation','vacancy_detail','vacancy_evaluation') ORDER BY event_at DESC,key_hash DESC`)
      .all(accountHash, blindHash(key, vacancyId)) as EncryptedEntityRow[] : [];
    const vacancyEntities = this.#decodeRows(database, key, vacancyRows).map((row) => row.entity);
    const employerId = [...related, ...vacancyEntities].flatMap((entity) => {
      const snapshot = record(entity.payload.vacancySnapshot);
      const value = optionalText(entity.payload.employerId) ?? optionalText(snapshot.employerId);
      return value ? [value] : [];
    })[0];
    const employerRows = employerId ? database.prepare(`SELECT * FROM entities WHERE account_space_hash=? AND employer_hash=?
      AND entity_type='employer_detail' ORDER BY event_at DESC,key_hash DESC LIMIT 1`)
      .all(accountHash, blindHash(key, employerId)) as EncryptedEntityRow[] : [];
    const candidate = this.#selectEntities(database, key, {
      entityTypes: ["profile", "resume", "candidate_memory"],
      accountSpaceIds: new Set([spaceId]),
    });
    const evidence = [...this.#readStoredEntities(database, key, evidenceKeys).values()]
      .filter((entity) => entity.accountSpaceId === "global" || entity.accountSpaceId === spaceId);
    return [...new Map([...candidate, ...related, ...vacancyEntities, ...this.#decodeRows(database, key, employerRows).map((row) => row.entity), ...evidence]
      .map((entity) => [entity.entityKey, entity])).values()];
  }

  async readConversationWorkset(accountSpaceId: string, chatId: string): Promise<StoredEntity[]> {
    const spaceId = text(accountSpaceId, 128);
    const currentChatId = text(chatId, 128);
    await this.#writeQueue;
    const { database, key } = await this.#readyDatabase();
    const accountHash = blindHash(key, spaceId);
    const chatHash = blindHash(key, currentChatId);
    // This is intentionally unbounded inside one conversation. Reply safety
    // checks must see an old bound source and every later turn; truncating here
    // would be faster but could approve work against a superseded instruction.
    const chatRows = database.prepare(`SELECT * FROM entities WHERE account_space_hash=? AND chat_hash=?
      AND entity_type IN ('conversation','negotiation','message','chat_summary','questionnaire','chat_reply','conversation_autopilot')
      ORDER BY event_at,key_hash`).all(accountHash, chatHash) as EncryptedEntityRow[];
    const chatEntities = this.#decodeRows(database, key, chatRows).map((row) => row.entity);
    const vacancyIds = [...new Set(chatEntities.flatMap((entity) => {
      const vacancyId = optionalText(entity.payload.vacancyId);
      return vacancyId ? [vacancyId] : [];
    }))];
    const vacancyRows: EncryptedEntityRow[] = [];
    for (const vacancyId of vacancyIds) {
      vacancyRows.push(...database.prepare(`SELECT * FROM entities WHERE account_space_hash=? AND vacancy_hash=?
        AND entity_type IN ('negotiation','opportunity_autopilot') ORDER BY event_at,key_hash`)
        .all(accountHash, blindHash(key, vacancyId)) as EncryptedEntityRow[]);
    }
    return [...new Map([...chatEntities, ...this.#decodeRows(database, key, vacancyRows).map((row) => row.entity)]
      .map((entity) => [entity.entityKey, entity])).values()];
  }

  async bindHhSubject(accountSpaceId: string, hhSubjectKey: string): Promise<"initialized" | "unchanged" | "changed"> {
    const spaceId = text(accountSpaceId, 128);
    if (!/^hh_subject_v2_[a-f0-9]{64}$/u.test(hhSubjectKey)) throw new Error("candidate_crm_hh_subject_invalid");
    let disposition: "initialized" | "unchanged" | "changed" = "unchanged";
    const pending = this.#writeQueue.then(async () => {
      const { database, key, metadata } = await this.#readyDatabase();
      const bindingKey = `${spaceId}:hh_subject_binding:current`;
      const previous = this.#readStoredEntity(database, key, bindingKey);
      const previousKey = previous?.entityType === "hh_subject_binding" && typeof previous.payload.hhSubjectKey === "string" ? previous.payload.hhSubjectKey : null;
      if (previousKey === hhSubjectKey) return;
      const legacyPrefixMatches = Boolean(previousKey && /^hh_subject_v2_[a-f0-9]{24}$/u.test(previousKey) && hhSubjectKey.startsWith(previousKey));
      if (previousKey && !legacyPrefixMatches) {
        disposition = "changed";
        return;
      }
      disposition = legacyPrefixMatches ? "unchanged" : "initialized";
      const now = new Date().toISOString();
      const binding = parseEntity({ entityKey: bindingKey, entityType: "hh_subject_binding", accountSpaceId: spaceId, observedAt: now, payload: { hhSubjectKey, updatedAt: now } });
      const nextMetadata = {
        ...metadata,
        updatedAt: now,
        analyticsRevision: metadata.analyticsRevision + 1,
        snapshotRevision: metadata.snapshotRevision + 1,
      };
      transaction(database, () => {
        this.#upsertParsedEntities(database, key, [binding]);
        this.#writeMetadataRow(database, key, nextMetadata);
      });
      this.#metadataCache = nextMetadata;
    });
    this.#writeQueue = pending.then(() => undefined, () => undefined);
    await pending;
    return disposition;
  }

  async readBoundHhSubject(accountSpaceId: string): Promise<string | null> {
    const spaceId = text(accountSpaceId, 128);
    const entity = await this.readEntity(`${spaceId}:hh_subject_binding:current`);
    const value = entity?.payload.hhSubjectKey;
    return typeof value === "string" && /^hh_subject_v2_[a-f0-9]{64}$/u.test(value) ? value : null;
  }

  async beginAccountSpaceDeletion(accountSpaceId: string, requestedAt = new Date().toISOString()): Promise<void> {
    const spaceId = accountSpaceDeletionSpaceId(accountSpaceId);
    const at = timestamp(requestedAt);
    await this.upsertEntities([{
      entityKey: accountSpaceDeletionKey(spaceId),
      entityType: "account_space_deletion",
      accountSpaceId: "global",
      observedAt: at,
      payload: { spaceId, requestedAt: at },
    }]);
  }

  async readPendingAccountSpaceDeletions(): Promise<PendingAccountSpaceDeletion[]> {
    return (await this.readEntities("account_space_deletion"))
      .map((entity) => ({
        spaceId: accountSpaceDeletionSpaceId(entity.payload.spaceId),
        requestedAt: timestamp(entity.payload.requestedAt),
      }))
      .sort((left, right) => Date.parse(left.requestedAt) - Date.parse(right.requestedAt) || left.spaceId.localeCompare(right.spaceId));
  }

  async completeAccountSpaceDeletion(accountSpaceId: string): Promise<void> {
    const spaceId = accountSpaceDeletionSpaceId(accountSpaceId);
    const key = accountSpaceDeletionKey(spaceId);
    const pending = this.#writeQueue.then(async () => {
      const { database, key: encryptionKey, metadata } = await this.#readyDatabase();
      const now = new Date().toISOString();
      const nextMetadata = { ...metadata, updatedAt: now };
      let changed = false;
      transaction(database, () => {
        const result = database.prepare("DELETE FROM entities WHERE key_hash=?").run(hashEntityKey(encryptionKey, key));
        if (!result.changes) return;
        changed = true;
        this.#writeMetadataRow(database, encryptionKey, nextMetadata);
      });
      if (changed) this.#metadataCache = nextMetadata;
    });
    this.#writeQueue = pending.then(() => undefined, () => undefined);
    await pending;
  }

  async deleteAccountSpace(accountSpaceId: string): Promise<void> {
    const spaceId = text(accountSpaceId, 128);
    const pending = this.#writeQueue.then(async () => {
      const { database, key, metadata } = await this.#readyDatabase();
      const globalSummaries = this.#selectEntities(database, key, { entityTypes: ["crm_summary"] })
        .filter((entity) => entity.accountSpaceId === "global" && entity.payload.analysisKind !== "candidate_crm_market_session_archive");
      await this.#removeLegacyJournals();
      await this.#ensureAutopilotEventsMigrated(database);
      const retainedEvents = (await this.#readDatabaseAutopilotEvents(database))
        .filter((event) => event.accountSpaceId !== spaceId && event.providerSpaceId !== spaceId)
        .slice(0, MAX_AUTOPILOT_EVENTS);
      const accountHash = blindHash(key, spaceId);
      const hadAnalyticsEntities = Boolean(database.prepare(`SELECT 1 AS present FROM entities
        WHERE account_space_hash=? AND entity_type IN (${[...ANALYTICS_ENTITY_TYPES].map(() => "?").join(",")}) LIMIT 1`)
        .get(accountHash, ...ANALYTICS_ENTITY_TYPES));
      const nextMetadata = {
        ...metadata,
        updatedAt: new Date().toISOString(),
        lastSourceOutcomes: metadata.lastSourceOutcomes.filter((outcome) => outcome.accountSpaceId !== spaceId),
        analyticsRevision: metadata.analyticsRevision + (hadAnalyticsEntities ? 1 : 0),
        snapshotRevision: metadata.snapshotRevision + 1,
      };
      transaction(database, () => {
        database.prepare("DELETE FROM entities WHERE account_space_hash=?").run(accountHash);
        database.prepare("DELETE FROM evaluation_company_rollup WHERE account_space_hash=?").run(accountHash);
        const remove = database.prepare("DELETE FROM entities WHERE key_hash=?");
        for (const entity of globalSummaries) remove.run(hashEntityKey(key, entity.entityKey));
        this.#writeMetadataRow(database, key, nextMetadata);
      });
      await this.#replaceDatabaseAutopilotEvents(database, retainedEvents);
      this.#metadataCache = nextMetadata;
    });
    this.#writeQueue = pending.then(() => undefined, () => undefined);
    await pending;
  }

  async readProgress(): Promise<CandidateCrmRunProgress | null> {
    try {
      return parseProgress(JSON.parse(await readFile(this.#progressPath, "utf8")) as unknown);
    } catch (error) {
      if (isMissingFile(error)) return null;
      throw new Error("candidate_crm_progress_unreadable");
    }
  }

  async commitRun(entities: CandidateCrmEntityInput[], summary: Omit<CandidateCrmRunSummary, "changedEntities">): Promise<CandidateCrmRunSummary> {
    const unique = new Map(entities.map((entity) => [entity.entityKey, parseEntity(entity)]));
    const pending = this.#writeQueue.then(async () => {
      const { database, key, metadata } = await this.#readyDatabase();
      let changedEntities = 0;
      let removedEntities = 0;
      const accountSpaceIds = new Set([...unique.values()].map((entity) => entity.accountSpaceId));
      const providerDataUpdatedAt = summary.status === "completed" ? summary.finishedAt : metadata.providerDataUpdatedAt;
      const result: CandidateCrmRunSummary = { ...summary, changedEntities: 0 };
      const nextMetadataBase: CandidateCrmMetadata = {
        schemaVersion: 1,
        updatedAt: summary.finishedAt,
        providerDataUpdatedAt,
        lastCollectionAt: summary.finishedAt,
        lastCollectionStatus: summary.status,
        lastCollectionErrors: boundedRunErrors(result),
        lastSourceOutcomes: mergeSourceOutcomes(metadata.lastSourceOutcomes, parseSourceOutcomes(summary.sourceOutcomes)),
        analyticsRevision: metadata.analyticsRevision,
        snapshotRevision: metadata.snapshotRevision + 1,
      };
      let nextMetadata = nextMetadataBase;
      transaction(database, () => {
        const upsert = this.#upsertParsedEntities(database, key, [...unique.values()]);
        changedEntities = upsert.changed;
        removedEntities += this.#reconcileResumeHistorySnapshots(database, key, [...unique.values()]);
        removedEntities += this.#reconcileNegotiationAliases(database, key, [...unique.values()]);
        removedEntities = summary.status === "completed"
          ? removedEntities + this.#pruneDatabase(
            database,
            key,
            accountSpaceIds,
            Date.parse(summary.startedAt) - summary.lookbackDays * 86_400_000,
            Date.parse(summary.startedAt) - 730 * 86_400_000,
          )
          : removedEntities;
        result.changedEntities = changedEntities + removedEntities;
        nextMetadata = {
          ...nextMetadataBase,
          analyticsRevision: metadata.analyticsRevision + (upsert.analyticsChanged || removedEntities > 0 ? 1 : 0),
        };
        this.#writeMetadataRow(database, key, nextMetadata);
      });
      this.#metadataCache = nextMetadata;
      await unlink(this.#progressPath).catch((error: unknown) => { if (!isMissingFile(error)) throw error; });
      return result;
    });
    this.#writeQueue = pending.then(() => undefined, () => undefined);
    return pending;
  }

  async upsertEntities(entities: readonly CandidateCrmEntityInput[]): Promise<void> {
    if (!entities.length) return;
    const unique = new Map(entities.map((entity) => [entity.entityKey, parseEntity(entity)]));
    const pending = this.#writeQueue.then(async () => {
      const { database, key, metadata } = await this.#readyDatabase();
      const nextMetadataBase = { ...metadata, updatedAt: new Date().toISOString() };
      let nextMetadata = nextMetadataBase;
      let stateChanged = false;
      transaction(database, () => {
        const result = this.#upsertParsedEntities(database, key, [...unique.values()]);
        stateChanged = result.stateChanged;
        nextMetadata = {
          ...nextMetadataBase,
          analyticsRevision: metadata.analyticsRevision + (result.analyticsChanged ? 1 : 0),
          snapshotRevision: metadata.snapshotRevision + (result.stateChanged ? 1 : 0),
        };
        if (stateChanged) this.#writeMetadataRow(database, key, nextMetadata);
      });
      if (stateChanged) this.#metadataCache = nextMetadata;
    });
    this.#writeQueue = pending.then(() => undefined, () => undefined);
    await pending;
  }

  async writeProgress(progress: CandidateCrmRunProgress): Promise<void> {
    const snapshot = JSON.stringify(progress);
    const pending = this.#writeQueue.then(async () => {
      await writeFileAtomic(this.#progressPath, `${snapshot}\n`);
    });
    this.#writeQueue = pending.catch(() => undefined);
    await pending;
  }

  async appendAutopilotEvent(event: CandidateCrmAutopilotRunEvent): Promise<void> {
    const parsed = parseAutopilotEvent(event);
    const pending = this.#writeQueue.then(async () => {
      const { database, key } = await this.#readyDatabase();
      await this.#ensureAutopilotEventsMigrated(database);
      const payload = encryptDatabasePayload(key, parsed);
      transaction(database, () => {
        database.prepare("INSERT INTO autopilot_events(payload) VALUES(?)").run(payload);
        database.prepare("DELETE FROM autopilot_events WHERE id NOT IN (SELECT id FROM autopilot_events ORDER BY id DESC LIMIT ?)").run(MAX_AUTOPILOT_EVENTS);
      });
    });
    this.#writeQueue = pending.catch(() => undefined);
    await pending;
  }

  async readAutopilotEvents(accountSpaceIds?: ReadonlySet<string>): Promise<CandidateCrmAutopilotRunEvent[]> {
    await this.#writeQueue;
    const { database } = await this.#readyDatabase();
    await this.#ensureAutopilotEventsMigrated(database);
    return (await this.#readDatabaseAutopilotEvents(database))
      .filter((event) => !accountSpaceIds || accountSpaceIds.has(event.accountSpaceId));
  }

  async flush(): Promise<void> {
    await this.#writeQueue;
  }

  close(): void {
    try { this.#database?.exec("PRAGMA optimize"); } catch {}
    this.#database?.close();
    this.#database = null;
    this.#databaseLoad = null;
    this.#metadataCache = null;
    this.#readyLoad = null;
    this.#dataKey = null;
  }

  async #readyDatabase(): Promise<{ database: DatabaseSync; key: Buffer; metadata: CandidateCrmMetadata }> {
    await this.#ensureReady();
    if (!this.#database || !this.#dataKey || !this.#metadataCache) throw new Error("candidate_crm_store_unreadable");
    return { database: this.#database, key: this.#dataKey, metadata: this.#metadataCache };
  }

  async #ensureReady(): Promise<void> {
    if (this.#metadataCache) return;
    if (this.#readyLoad) return this.#readyLoad;
    const load = this.#initializeDatabase();
    this.#readyLoad = load;
    try {
      await load;
    } finally {
      if (this.#readyLoad === load) this.#readyLoad = null;
    }
  }

  async #initializeDatabase(): Promise<void> {
    const database = await this.#openDatabase();
    await this.#removeLegacyJournals();
    const metadata = database.prepare("SELECT payload FROM metadata WHERE id=1").get() as { payload?: unknown } | undefined;
    if (metadata?.payload) {
      const key = await this.#dataEncryptionKey(database, false);
      this.#ensureEntitySchema(database, key);
      this.#metadataCache = parseMetadata(decryptDatabasePayload(key, metadata.payload));
      database.exec("PRAGMA optimize=0x10002");
      await this.#removeVerifiedLegacyState(database);
      return;
    }
    const legacy = await this.#loadLegacyState();
    const legacyFingerprint = legacy.persisted ? await this.#legacyStateFingerprint() : null;
    const key = await this.#dataEncryptionKey(database, true);
    this.#ensureEntitySchema(database, key);
    const nextMetadata = metadataFromState(legacy.state);
    transaction(database, () => {
      this.#upsertStoredEntities(database, key, Object.values(legacy.state.entities));
      this.#rebuildEvaluationCompanyRollup(database);
      this.#writeMetadataRow(database, key, nextMetadata);
      if (legacyFingerprint) {
        database.prepare("INSERT OR REPLACE INTO settings(name,payload) VALUES(?,?)").run(
          LEGACY_CLEANUP_SETTING,
          Buffer.from(JSON.stringify({ ...legacyFingerprint, entityCount: Object.keys(legacy.state.entities).length }), "utf8"),
        );
      }
    });
    this.#metadataCache = nextMetadata;
    database.exec("PRAGMA optimize=0x10002");
  }

  async #legacyStateFingerprint(): Promise<{ primary: string | null; backup: string | null }> {
    const [primary, backup] = await Promise.all([this.#statePath, this.#stateBackupPath].map(fileSha256));
    return { primary, backup };
  }

  async #removeVerifiedLegacyState(database: DatabaseSync): Promise<void> {
    const row = database.prepare("SELECT payload FROM settings WHERE name=?").get(LEGACY_CLEANUP_SETTING) as { payload?: unknown } | undefined;
    if (!row?.payload) return;
    const marker = parseLegacyCleanupMarker(row.payload);
    if (!marker) return;
    const quickCheck = database.prepare("PRAGMA quick_check").all() as Record<string, unknown>[];
    if (!quickCheck.length || quickCheck.some((result) => !Object.values(result).includes("ok"))) return;
    const entityCount = Number((database.prepare("SELECT COUNT(*) AS count FROM entities").get() as { count?: unknown } | undefined)?.count ?? -1);
    if (entityCount < marker.entityCount) return;
    database.exec("PRAGMA wal_checkpoint(FULL)");

    const current = await this.#legacyStateFingerprint();
    // A missing file is already cleaned up. Any changed or newly appeared file may
    // contain writes from an older application build and must never be deleted.
    if ((current.primary !== null && current.primary !== marker.primary)
      || (current.backup !== null && current.backup !== marker.backup)) return;
    try {
      await unlink(this.#statePath).catch((error: unknown) => { if (!isMissingFile(error)) throw error; });
      await unlink(this.#stateBackupPath).catch((error: unknown) => { if (!isMissingFile(error)) throw error; });
    } catch {
      return;
    }
    database.prepare("DELETE FROM settings WHERE name=?").run(LEGACY_CLEANUP_SETTING);
  }

  async #loadLegacyState(): Promise<{ state: CandidateCrmState; persisted: boolean }> {
    let primaryMissing = false;
    try {
      const primary = await readEncryptedState(this.#statePath);
      if (primary) return { state: primary, persisted: true };
      primaryMissing = true;
    } catch {
      // Fall through to the independently durable recovery copy.
    }
    let backupMissing = false;
    try {
      const backup = await readEncryptedState(this.#stateBackupPath);
      if (backup) return { state: backup, persisted: true };
      backupMissing = true;
    } catch {
      // Both copies must be unreadable before failing closed.
    }
    if (primaryMissing && backupMissing) return { state: emptyState(), persisted: false };
    throw new Error("candidate_crm_store_unreadable");
  }

  async #removeLegacyJournals(): Promise<void> {
    await Promise.all([this.#observationsPath, this.#runsPath].map((path) => unlink(path).catch((error: unknown) => {
      if (!isMissingFile(error)) throw error;
    })));
  }

  async #openDatabase(): Promise<DatabaseSync> {
    if (this.#database) return this.#database;
    if (this.#databaseLoad) return this.#databaseLoad;
    const load = (async () => {
      await mkdir(this.#directory, { recursive: true });
      let database: DatabaseSync | undefined;
      try {
        const exists = await access(this.#databasePath).then(() => true, () => false);
        if (exists) {
          const version = await probeDatabaseSchemaVersionWithoutMutating(this.#databasePath);
          if (version > DATABASE_SCHEMA_VERSION) throw new Error("candidate_crm_store_schema_newer_than_runtime");
        }
        database = new DatabaseSync(this.#databasePath, { defensive: true, enableForeignKeyConstraints: true, timeout: 5_000 });
        database.exec(`
          PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
          CREATE TABLE IF NOT EXISTS settings(name TEXT PRIMARY KEY,payload BLOB NOT NULL) STRICT;
          CREATE TABLE IF NOT EXISTS metadata(id INTEGER PRIMARY KEY CHECK(id=1),payload BLOB NOT NULL) STRICT;
          CREATE TABLE IF NOT EXISTS entities(
            key_hash BLOB PRIMARY KEY NOT NULL CHECK(length(key_hash)=32),
            entity_type TEXT NOT NULL,
            account_space_hash BLOB NOT NULL CHECK(length(account_space_hash)=32),
            observed_at INTEGER NOT NULL,
            event_at INTEGER NOT NULL,
            vacancy_hash BLOB CHECK(vacancy_hash IS NULL OR length(vacancy_hash)=32),
            employer_hash BLOB CHECK(employer_hash IS NULL OR length(employer_hash)=32),
            chat_hash BLOB CHECK(chat_hash IS NULL OR length(chat_hash)=32),
            subject_hash BLOB CHECK(subject_hash IS NULL OR length(subject_hash)=32),
            fingerprint_hash BLOB CHECK(fingerprint_hash IS NULL OR length(fingerprint_hash)=32),
            company_hash BLOB CHECK(company_hash IS NULL OR length(company_hash)=32),
            payload BLOB NOT NULL
          ) STRICT;
          CREATE TABLE IF NOT EXISTS autopilot_events(id INTEGER PRIMARY KEY AUTOINCREMENT,payload BLOB NOT NULL) STRICT;
        `);
      } catch (error) {
        database?.close();
        if (error instanceof Error && error.message === "candidate_crm_store_schema_newer_than_runtime") throw error;
        throw new Error("candidate_crm_store_unreadable", { cause: error });
      }
      if (!database) throw new Error("candidate_crm_store_unreadable");
      this.#database = database;
      return database;
    })();
    this.#databaseLoad = load;
    try {
      return await load;
    } finally {
      if (this.#databaseLoad === load) this.#databaseLoad = null;
    }
  }

  #ensureEntitySchema(database: DatabaseSync, key: Buffer): void {
    const version = Number((database.prepare("PRAGMA user_version").get() as { user_version?: unknown } | undefined)?.user_version ?? 0);
    if (version > DATABASE_SCHEMA_VERSION) throw new Error("candidate_crm_store_schema_newer_than_runtime");
    const columns = database.prepare("PRAGMA table_info(entities)").all() as Array<{ name?: unknown }>;
    if (!columns.some((column) => column.name === "entity_type")) {
      const legacyRows = database.prepare("SELECT key_hash,payload FROM entities").all() as Array<{ key_hash?: unknown; payload?: unknown }>;
      const entities = legacyRows.map((row) => {
        const entity = parseStoredEntity(decryptDatabasePayload(key, row.payload));
        if (legacyHashEntityKey(entity.entityKey) !== row.key_hash) throw new Error("candidate_crm_store_unreadable");
        return entity;
      });
      transaction(database, () => {
        database.exec(`CREATE TABLE entities_next(
          key_hash BLOB PRIMARY KEY NOT NULL CHECK(length(key_hash)=32), entity_type TEXT NOT NULL,
          account_space_hash BLOB NOT NULL CHECK(length(account_space_hash)=32), observed_at INTEGER NOT NULL, event_at INTEGER NOT NULL,
          vacancy_hash BLOB CHECK(vacancy_hash IS NULL OR length(vacancy_hash)=32),
          employer_hash BLOB CHECK(employer_hash IS NULL OR length(employer_hash)=32),
          chat_hash BLOB CHECK(chat_hash IS NULL OR length(chat_hash)=32),
          subject_hash BLOB CHECK(subject_hash IS NULL OR length(subject_hash)=32),
          fingerprint_hash BLOB CHECK(fingerprint_hash IS NULL OR length(fingerprint_hash)=32),
          company_hash BLOB CHECK(company_hash IS NULL OR length(company_hash)=32), payload BLOB NOT NULL
        ) STRICT`);
        this.#insertStoredEntities(database, key, entities, "entities_next");
        database.exec("DROP TABLE entities; ALTER TABLE entities_next RENAME TO entities");
      });
    }
    const currentColumns = database.prepare("PRAGMA table_info(entities)").all() as Array<{ name?: unknown }>;
    if (!currentColumns.some((column) => column.name === "subject_hash")) {
      transaction(database, () => {
        database.exec("ALTER TABLE entities ADD COLUMN subject_hash BLOB CHECK(subject_hash IS NULL OR length(subject_hash)=32)");
        const update = database.prepare("UPDATE entities SET subject_hash=? WHERE key_hash=?");
        const rows = database.prepare("SELECT key_hash,payload FROM entities WHERE entity_type='vacancy_evaluation'").all() as Array<{ key_hash?: unknown; payload?: unknown }>;
        for (const row of rows) {
          const entity = parseStoredEntity(decryptDatabasePayload(key, row.payload));
          const expectedKey = hashEntityKey(key, entity.entityKey);
          if (!buffersEqual(row.key_hash, expectedKey)) throw new Error("candidate_crm_store_unreadable");
          const hhSubjectKey = optionalText(entity.payload.hhSubjectKey);
          update.run(hhSubjectKey ? blindHash(key, hhSubjectKey) : null, expectedKey);
        }
      });
    }
    if (!currentColumns.some((column) => column.name === "fingerprint_hash")) {
      transaction(database, () => {
        database.exec("ALTER TABLE entities ADD COLUMN fingerprint_hash BLOB CHECK(fingerprint_hash IS NULL OR length(fingerprint_hash)=32)");
        const update = database.prepare("UPDATE entities SET fingerprint_hash=? WHERE key_hash=?");
        const rows = database.prepare("SELECT key_hash,payload FROM entities WHERE entity_type='vacancy_evaluation'").all() as Array<{ key_hash?: unknown; payload?: unknown }>;
        for (const row of rows) {
          const entity = parseStoredEntity(decryptDatabasePayload(key, row.payload));
          const expectedKey = hashEntityKey(key, entity.entityKey);
          if (!buffersEqual(row.key_hash, expectedKey)) throw new Error("candidate_crm_store_unreadable");
          const fingerprint = optionalText(entity.payload.vacancyFingerprint);
          update.run(fingerprint ? blindHash(key, fingerprint) : null, expectedKey);
        }
      });
    }
    if (!currentColumns.some((column) => column.name === "company_hash")) {
      transaction(database, () => {
        database.exec("ALTER TABLE entities ADD COLUMN company_hash BLOB CHECK(company_hash IS NULL OR length(company_hash)=32)");
        const update = database.prepare("UPDATE entities SET company_hash=? WHERE key_hash=?");
        const rows = database.prepare("SELECT key_hash,payload FROM entities WHERE entity_type='vacancy_evaluation'").all() as Array<{ key_hash?: unknown; payload?: unknown }>;
        const hashCache = new Map<string, Buffer>();
        for (const row of rows) {
          const entity = parseStoredEntity(decryptDatabasePayload(key, row.payload));
          const indexes = entityIndexes(key, entity, hashCache);
          if (!buffersEqual(row.key_hash, indexes.keyHash)) throw new Error("candidate_crm_store_unreadable");
          update.run(indexes.companyHash, indexes.keyHash);
        }
      });
    }
    const entityTableSql = String((database.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='entities'").get() as { sql?: unknown } | undefined)?.sql ?? "");
    if (/WITHOUT\s+ROWID/iu.test(entityTableSql)) {
      // WITHOUT ROWID looked attractive because the key is already a compact BLOB.
      // Measurements showed the opposite for our ~1 KiB encrypted rows: SQLite's
      // index-page local-payload limit pushed nearly every entity onto an overflow
      // page. A normal rowid table plus its small key index is several times denser.
      transaction(database, () => {
        database.exec(`CREATE TABLE entities_rowid(
          key_hash BLOB PRIMARY KEY NOT NULL CHECK(length(key_hash)=32), entity_type TEXT NOT NULL,
          account_space_hash BLOB NOT NULL CHECK(length(account_space_hash)=32), observed_at INTEGER NOT NULL, event_at INTEGER NOT NULL,
          vacancy_hash BLOB CHECK(vacancy_hash IS NULL OR length(vacancy_hash)=32),
          employer_hash BLOB CHECK(employer_hash IS NULL OR length(employer_hash)=32),
          chat_hash BLOB CHECK(chat_hash IS NULL OR length(chat_hash)=32),
          subject_hash BLOB CHECK(subject_hash IS NULL OR length(subject_hash)=32),
          fingerprint_hash BLOB CHECK(fingerprint_hash IS NULL OR length(fingerprint_hash)=32),
          company_hash BLOB CHECK(company_hash IS NULL OR length(company_hash)=32), payload BLOB NOT NULL
        ) STRICT;
        INSERT INTO entities_rowid
          (key_hash,entity_type,account_space_hash,observed_at,event_at,vacancy_hash,employer_hash,chat_hash,subject_hash,fingerprint_hash,company_hash,payload)
          SELECT key_hash,entity_type,account_space_hash,observed_at,event_at,vacancy_hash,employer_hash,chat_hash,subject_hash,fingerprint_hash,company_hash,payload FROM entities;
        DROP TABLE entities;
        ALTER TABLE entities_rowid RENAME TO entities;`);
      });
    }
    if (version < 7) database.exec(`
      DROP INDEX IF EXISTS entities_type_space_event_idx;
      DROP INDEX IF EXISTS entities_chat_event_idx;
      DROP INDEX IF EXISTS entities_vacancy_event_idx;
      DROP INDEX IF EXISTS entities_evaluation_company_idx;
    `);
    // The v9 rollup backfill uses this index, so create it before rebuilding a
    // potentially large pre-v9 store rather than after the migration scan.
    database.exec(`CREATE INDEX IF NOT EXISTS entities_evaluation_company_idx
      ON entities(entity_type,account_space_hash,company_hash,event_at,key_hash)
      WHERE entity_type='vacancy_evaluation' AND company_hash IS NOT NULL`);
    database.exec(`CREATE TABLE IF NOT EXISTS evaluation_company_rollup(
      account_space_hash BLOB NOT NULL CHECK(length(account_space_hash)=32),
      company_hash BLOB NOT NULL CHECK(length(company_hash)=32),
      evaluation_count INTEGER NOT NULL CHECK(evaluation_count>0),
      last_event_at INTEGER NOT NULL,
      sample_key_hash BLOB NOT NULL CHECK(length(sample_key_hash)=32),
      PRIMARY KEY(account_space_hash,company_hash)
    ) STRICT, WITHOUT ROWID`);
    if (version < 9) this.#rebuildEvaluationCompanyRollup(database);
    database.exec(`
      CREATE INDEX IF NOT EXISTS entities_type_space_event_idx ON entities(entity_type,account_space_hash,event_at,key_hash);
      CREATE INDEX IF NOT EXISTS entities_chat_event_idx ON entities(entity_type,account_space_hash,chat_hash,event_at,key_hash) WHERE chat_hash IS NOT NULL;
      CREATE INDEX IF NOT EXISTS entities_vacancy_event_idx ON entities(entity_type,account_space_hash,vacancy_hash,event_at,key_hash) WHERE vacancy_hash IS NOT NULL;
      CREATE INDEX IF NOT EXISTS entities_activity_employer_idx ON entities(account_space_hash,employer_hash,entity_type,event_at,key_hash)
        WHERE entity_type IN ('negotiation','message','resume_view') AND employer_hash IS NOT NULL;
      CREATE INDEX IF NOT EXISTS entities_fingerprint_idx ON entities(entity_type,account_space_hash,subject_hash,fingerprint_hash) WHERE fingerprint_hash IS NOT NULL;
      CREATE INDEX IF NOT EXISTS entities_evaluation_company_idx ON entities(entity_type,account_space_hash,company_hash,event_at,key_hash)
        WHERE entity_type='vacancy_evaluation' AND company_hash IS NOT NULL;
      CREATE INDEX IF NOT EXISTS entities_company_profile_idx ON entities(entity_type,account_space_hash,employer_hash)
        WHERE entity_type IN ('employer_detail','company_intelligence') AND employer_hash IS NOT NULL;
      CREATE INDEX IF NOT EXISTS evaluation_company_rollup_recent_idx
        ON evaluation_company_rollup(last_event_at DESC,account_space_hash DESC,company_hash DESC);
      DROP INDEX IF EXISTS entities_employer_event_idx;
      DROP INDEX IF EXISTS entities_subject_event_idx;
      PRAGMA user_version=${DATABASE_SCHEMA_VERSION};
    `);
  }

  #upsertParsedEntities(database: DatabaseSync, key: Buffer, entities: readonly CandidateCrmEntityInput[]): { changed: number; stateChanged: boolean; analyticsChanged: boolean } {
    const stored: StoredEntity[] = [];
    const previousByKey = this.#readStoredEntities(database, key, entities.map((entity) => entity.entityKey));
    const evaluationChanges: Array<{ previous: EvaluationCompanyGroup | null; next: EvaluationCompanyGroup | null }> = [];
    const companyGroup = (entity: CandidateCrmEntityInput | undefined): EvaluationCompanyGroup | null => {
      if (entity?.entityType !== "vacancy_evaluation") return null;
      const indexes = entityIndexes(key, entity);
      if (!indexes.companyHash) return null;
      return {
        accountHash: indexes.accountSpaceHash,
        companyHash: indexes.companyHash,
        eventAt: indexes.eventAt,
        keyHash: indexes.keyHash,
      };
    };
    let changed = 0;
    let stateChanged = false;
    let analyticsChanged = false;
    for (const entity of entities) {
      const previous = previousByKey.get(entity.entityKey);
      const payloadHash = hashPayload(entity.payload);
      const next: StoredEntity = { ...entity, payloadHash, firstObservedAt: previous?.firstObservedAt ?? entity.observedAt, lastObservedAt: entity.observedAt };
      if (previous?.payloadHash !== payloadHash) changed += 1;
      if (!previous || previous.payloadHash !== payloadHash || previous.observedAt !== entity.observedAt || previous.lastObservedAt !== entity.observedAt) {
        stored.push(next);
        if (previous?.entityType === "vacancy_evaluation" || next.entityType === "vacancy_evaluation") {
          evaluationChanges.push({ previous: companyGroup(previous), next: companyGroup(next) });
        }
        stateChanged = true;
        if (ANALYTICS_ENTITY_TYPES.has(next.entityType) || (previous && ANALYTICS_ENTITY_TYPES.has(previous.entityType))) analyticsChanged = true;
      }
    }
    this.#upsertStoredEntities(database, key, stored);
    this.#applyEvaluationCompanyChanges(database, evaluationChanges);
    return { changed, stateChanged, analyticsChanged };
  }

  #applyEvaluationCompanyChanges(
    database: DatabaseSync,
    changes: readonly { previous: EvaluationCompanyGroup | null; next: EvaluationCompanyGroup | null }[],
  ): void {
    if (!changes.length) return;
    // Initial imports can touch hundreds of thousands of groups. One indexed
    // rebuild is then dramatically cheaper than issuing one aggregate query per
    // company; ordinary collection batches stay on the small targeted path. Do
    // not rebuild a million-row history merely because a later run added a few
    // thousand rows: rebuilding wins only when this batch is a material share.
    if (changes.length > ROLLUP_REBUILD_CHANGE_THRESHOLD) {
      const evaluationTotal = Number((database.prepare("SELECT COUNT(*) AS count FROM entities WHERE entity_type='vacancy_evaluation'").get() as { count?: unknown } | undefined)?.count ?? 0);
      if (changes.length * 4 >= evaluationTotal) {
        this.#rebuildEvaluationCompanyRollup(database);
        return;
      }
    }
    const increment = database.prepare(`INSERT INTO evaluation_company_rollup
      (account_space_hash,company_hash,evaluation_count,last_event_at,sample_key_hash) VALUES(?,?,1,?,?)
      ON CONFLICT(account_space_hash,company_hash) DO UPDATE SET
        evaluation_count=evaluation_company_rollup.evaluation_count+1,
        last_event_at=CASE WHEN excluded.last_event_at>evaluation_company_rollup.last_event_at
          OR (excluded.last_event_at=evaluation_company_rollup.last_event_at AND excluded.sample_key_hash>evaluation_company_rollup.sample_key_hash)
          THEN excluded.last_event_at ELSE evaluation_company_rollup.last_event_at END,
        sample_key_hash=CASE WHEN excluded.last_event_at>evaluation_company_rollup.last_event_at
          OR (excluded.last_event_at=evaluation_company_rollup.last_event_at AND excluded.sample_key_hash>evaluation_company_rollup.sample_key_hash)
          THEN excluded.sample_key_hash ELSE evaluation_company_rollup.sample_key_hash END`);
    // Счётчик защищён CHECK(evaluation_count>0), поэтому последнюю оценку компании
    // нельзя сначала «уменьшить до нуля», а потом убрать пустую строку: до удаления
    // дело не дойдёт, вычитание упадёт само. Сначала удаляем строку, которая иначе
    // обнулилась бы, и только затем уменьшаем те, где оценки ещё остаются.
    const removeLastEvaluation = database.prepare(`DELETE FROM evaluation_company_rollup
      WHERE account_space_hash=? AND company_hash=? AND evaluation_count<=1`);
    const decrement = database.prepare(`UPDATE evaluation_company_rollup SET evaluation_count=evaluation_count-1
      WHERE account_space_hash=? AND company_hash=? AND evaluation_count>1`);
    const readNewest = database.prepare(`SELECT key_hash,event_at FROM entities
      WHERE entity_type='vacancy_evaluation' AND account_space_hash=? AND company_hash=?
      ORDER BY event_at DESC,key_hash DESC LIMIT 1`);
    const updateNewest = database.prepare(`UPDATE evaluation_company_rollup SET last_event_at=?,sample_key_hash=?
      WHERE account_space_hash=? AND company_hash=?`);
    const refreshNewest = (group: EvaluationCompanyGroup) => {
      const newest = readNewest.get(group.accountHash, group.companyHash) as { key_hash?: unknown; event_at?: unknown } | undefined;
      if (newest?.key_hash) updateNewest.run(Number(newest.event_at), newest.key_hash as Uint8Array, group.accountHash, group.companyHash);
    };
    for (const change of changes) {
      const previous = change.previous;
      const next = change.next;
      if (previous && next && buffersEqual(previous.accountHash, next.accountHash) && buffersEqual(previous.companyHash, next.companyHash)) {
        // Count is unchanged, but recordedAt may have moved in either direction.
        // The company index makes this a single top-row seek, not a history scan.
        if (next) refreshNewest(next);
        continue;
      }
      if (previous) {
        removeLastEvaluation.run(previous.accountHash, previous.companyHash);
        decrement.run(previous.accountHash, previous.companyHash);
        refreshNewest(previous);
      }
      if (next) increment.run(next.accountHash, next.companyHash, next.eventAt, next.keyHash);
    }
  }

  #rebuildEvaluationCompanyRollup(database: DatabaseSync): void {
    database.exec(`DELETE FROM evaluation_company_rollup;
      WITH grouped AS (
        SELECT account_space_hash,company_hash,COUNT(*) AS evaluation_count,MAX(event_at) AS last_event_at
        FROM entities WHERE entity_type='vacancy_evaluation' AND company_hash IS NOT NULL
        GROUP BY account_space_hash,company_hash
      ) INSERT INTO evaluation_company_rollup(account_space_hash,company_hash,evaluation_count,last_event_at,sample_key_hash)
      SELECT grouped.account_space_hash,grouped.company_hash,grouped.evaluation_count,grouped.last_event_at,
        (SELECT key_hash FROM entities AS sample WHERE sample.entity_type='vacancy_evaluation'
          AND sample.account_space_hash=grouped.account_space_hash AND sample.company_hash=grouped.company_hash
          AND sample.event_at=grouped.last_event_at ORDER BY sample.key_hash DESC LIMIT 1)
      FROM grouped;`);
  }

  #upsertStoredEntities(database: DatabaseSync, key: Buffer, entities: readonly StoredEntity[]): void {
    if (!entities.length) return;
    const statement = database.prepare(`INSERT INTO entities
      (key_hash,entity_type,account_space_hash,observed_at,event_at,vacancy_hash,employer_hash,chat_hash,subject_hash,fingerprint_hash,company_hash,payload)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(key_hash) DO UPDATE SET
      entity_type=excluded.entity_type,account_space_hash=excluded.account_space_hash,observed_at=excluded.observed_at,event_at=excluded.event_at,
      vacancy_hash=excluded.vacancy_hash,employer_hash=excluded.employer_hash,chat_hash=excluded.chat_hash,subject_hash=excluded.subject_hash,
      fingerprint_hash=excluded.fingerprint_hash,company_hash=excluded.company_hash,payload=excluded.payload`);
    const hashCache = new Map<string, Buffer>();
    for (const entity of entities) this.#runEntityInsert(statement, key, entity, hashCache);
  }

  #insertStoredEntities(database: DatabaseSync, key: Buffer, entities: readonly StoredEntity[], table: string): void {
    const statement = database.prepare(`INSERT INTO ${table}
      (key_hash,entity_type,account_space_hash,observed_at,event_at,vacancy_hash,employer_hash,chat_hash,subject_hash,fingerprint_hash,company_hash,payload) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`);
    const hashCache = new Map<string, Buffer>();
    for (const entity of entities) this.#runEntityInsert(statement, key, entity, hashCache);
  }

  #runEntityInsert(statement: ReturnType<DatabaseSync["prepare"]>, key: Buffer, entity: StoredEntity, hashCache: Map<string, Buffer>): void {
    const indexes = entityIndexes(key, entity, hashCache);
    statement.run(indexes.keyHash, entity.entityType, indexes.accountSpaceHash, Date.parse(entity.observedAt), indexes.eventAt,
      indexes.vacancyHash, indexes.employerHash, indexes.chatHash, indexes.subjectHash, indexes.fingerprintHash, indexes.companyHash, encryptDatabasePayload(key, entity));
  }

  #readVacancyEvaluationProjection(
    database: DatabaseSync,
    key: Buffer,
    accountSpaceIds?: ReadonlySet<string>,
  ): { latest: StoredEntity[]; rollup: CandidateCrmVacancyEvaluationRollup; nextCursor: CandidateCrmTimelineCursor | null; companyTotal: number; companyNextCursor: CandidateCrmTimelineCursor | null } {
    const clauses = ["entity_type='vacancy_evaluation'"];
    const values: SqlInput[] = [];
    if (accountSpaceIds) {
      const spaces = [...new Set([...accountSpaceIds].map((space) => text(space, 128)))];
      clauses.push(spaces.length ? `account_space_hash IN (${spaces.map(() => "?").join(",")})` : "0=1");
      values.push(...spaces.map((space) => blindHash(key, space)));
    }
    const where = clauses.join(" AND ");
    const total = Number((database.prepare(`SELECT COUNT(*) AS count FROM entities WHERE ${where}`).get(...values) as { count?: unknown } | undefined)?.count ?? 0);
    const latestRows = database.prepare(`SELECT * FROM entities WHERE ${where} ORDER BY event_at DESC,key_hash DESC LIMIT 250`)
      .all(...values) as EncryptedEntityRow[];
    const latest = this.#decodeRows(database, key, latestRows).map((row) => row.entity);
    const lastLatest = latest.at(-1);
    const lastLatestRow = latestRows.at(-1);
    const nextCursor = total > latest.length && lastLatest && lastLatestRow
      ? { eventAt: new Date(Number(lastLatestRow.event_at)).toISOString(), entityKey: lastLatest.entityKey }
      : null;
    const companyPage = this.#readVacancyEvaluationCompanies(database, key, accountSpaceIds, undefined, 250);
    return {
      latest,
      rollup: { total, companies: companyPage.companies },
      nextCursor,
      companyTotal: companyPage.total,
      companyNextCursor: companyPage.nextCursor,
    };
  }

  #readVacancyEvaluationCompanies(
    database: DatabaseSync,
    key: Buffer,
    accountSpaceIds: ReadonlySet<string> | undefined,
    after: { eventAt: number; accountHash: Buffer; companyHash: Buffer } | undefined,
    limit: number,
  ): CandidateCrmEvaluationCompanyPage {
    const clauses: string[] = [];
    const values: SqlInput[] = [];
    if (accountSpaceIds) {
      const spaces = [...new Set([...accountSpaceIds].map((space) => text(space, 128)))];
      clauses.push(spaces.length ? `rollup.account_space_hash IN (${spaces.map(() => "?").join(",")})` : "0=1");
      values.push(...spaces.map((space) => blindHash(key, space)));
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const total = Number((database.prepare(`SELECT COUNT(*) AS count FROM evaluation_company_rollup AS rollup ${where}`)
      .get(...values) as { count?: unknown } | undefined)?.count ?? 0);
    const cursor = after ? `${clauses.length ? " AND" : "WHERE"} (rollup.last_event_at<? OR (rollup.last_event_at=? AND
      (rollup.account_space_hash<? OR (rollup.account_space_hash=? AND rollup.company_hash<?))))` : "";
    const afterValues: SqlInput[] = after
      ? [after.eventAt, after.eventAt, after.accountHash, after.accountHash, after.companyHash]
      : [];
    // This table contains one derived row per company, maintained in the same
    // write transaction as its evaluations. The recent index turns startup and
    // "load more" into O(page) reads instead of regrouping the whole lifetime.
    const fetched = database.prepare(`SELECT entity.*,rollup.evaluation_count AS group_count
      FROM evaluation_company_rollup AS rollup INDEXED BY evaluation_company_rollup_recent_idx
      JOIN entities AS entity ON entity.key_hash=rollup.sample_key_hash
      ${where}${cursor}
      ORDER BY rollup.last_event_at DESC,rollup.account_space_hash DESC,rollup.company_hash DESC LIMIT ?`)
      .all(...values, ...afterValues, limit + 1) as Array<EncryptedEntityRow & { group_count: number }>;
    const pageRows = fetched.slice(0, limit);
    const decoded = this.#decodeRows(database, key, pageRows);
    const companies = decoded.map(({ entity, eventAt }, index): CandidateCrmVacancyEvaluationRollup["companies"][number] => {
      if (entity.entityType !== "vacancy_evaluation") throw new Error("candidate_crm_store_unreadable");
      return { sample: { ...entity, entityType: "vacancy_evaluation" }, count: Number(pageRows[index]!.group_count), lastEvaluatedAt: new Date(eventAt).toISOString() };
    });
    const last = companies.at(-1);
    return {
      companies,
      profiles: this.#readCompanyProfiles(database, key, companies.map((company) => company.sample)),
      total,
      nextCursor: fetched.length > limit && last ? { eventAt: last.lastEvaluatedAt, entityKey: last.sample.entityKey } : null,
    };
  }

  #readCompanyProfiles(database: DatabaseSync, key: Buffer, sources: readonly CandidateCrmEntityInput[]): StoredEntity[] {
    const idsBySpace = new Map<string, Set<string>>();
    for (const source of sources) {
      const snapshot = record(source.payload.vacancySnapshot);
      const view = record(source.payload.view);
      const employerId = optionalText(source.payload.employerId) ?? optionalText(snapshot.employerId) ?? optionalText(view.employerId);
      if (!employerId) continue;
      const ids = idsBySpace.get(source.accountSpaceId) ?? new Set<string>();
      ids.add(employerId);
      idsBySpace.set(source.accountSpaceId, ids);
    }
    const rows = new Map<string, EncryptedEntityRow>();
    for (const [spaceId, ids] of idsBySpace) {
      const values = [...ids];
      for (let offset = 0; offset < values.length; offset += 500) {
        const chunk = values.slice(offset, offset + 500);
        const found = database.prepare(`SELECT * FROM entities WHERE entity_type IN ('employer_detail','company_intelligence')
          AND account_space_hash=? AND employer_hash IN (${chunk.map(() => "?").join(",")})`)
          .all(blindHash(key, spaceId), ...chunk.map((id) => blindHash(key, id))) as EncryptedEntityRow[];
        for (const row of found) rows.set(Buffer.from(row.key_hash).toString("hex"), row);
      }
    }
    return this.#decodeRows(database, key, [...rows.values()]).map((row) => row.entity);
  }

  #readStoredEntity(database: DatabaseSync, key: Buffer, entityKey: string): StoredEntity | null {
    const row = database.prepare("SELECT * FROM entities WHERE key_hash=?").get(hashEntityKey(key, entityKey)) as EncryptedEntityRow | undefined;
    if (!row) return null;
    return this.#decodeRows(database, key, [row])[0]!.entity;
  }

  #readStoredEntities(database: DatabaseSync, key: Buffer, entityKeys: readonly string[]): Map<string, StoredEntity> {
    const result = new Map<string, StoredEntity>();
    // SQLite builds one indexed lookup per IN value. Chunking stays below host-parameter limits and avoids preparing one statement per entity.
    for (let offset = 0; offset < entityKeys.length; offset += 500) {
      const keys = entityKeys.slice(offset, offset + 500);
      const rows = database.prepare(`SELECT * FROM entities WHERE key_hash IN (${keys.map(() => "?").join(",")})`)
        .all(...keys.map((entityKey) => hashEntityKey(key, entityKey))) as EncryptedEntityRow[];
      for (const { entity } of this.#decodeRows(database, key, rows)) result.set(entity.entityKey, entity);
    }
    return result;
  }

  #selectEntities(database: DatabaseSync, key: Buffer, query: EntitySelectQuery): StoredEntity[] {
    return this.#selectEntityRows(database, key, query).map((row) => row.entity);
  }

  #selectEntityRows(database: DatabaseSync, key: Buffer, query: EntitySelectQuery): DecodedEntityRow[] {
    const clauses: string[] = [];
    const values: SqlInput[] = [];
    if (query.entityTypes?.length) {
      clauses.push(`entity_type IN (${query.entityTypes.map(() => "?").join(",")})`);
      values.push(...query.entityTypes);
    }
    if (query.accountSpaceIds) {
      const spaces = [...new Set([...(query.includeGlobalAccount === false ? [] : ["global"]), ...query.accountSpaceIds].map((space) => text(space, 128)))];
      clauses.push(`account_space_hash IN (${spaces.map(() => "?").join(",")})`);
      values.push(...spaces.map((space) => blindHash(key, space)));
    }
    if (query.from !== undefined) { clauses.push("event_at>=?"); values.push(query.from); }
    if (query.to !== undefined) { clauses.push("event_at<?"); values.push(query.to); }
    if (query.after) {
      const comparator = query.direction === "desc" ? "<" : ">";
      clauses.push(`(event_at${comparator}? OR (event_at=? AND key_hash${comparator}?))`);
      values.push(query.after.eventAt, query.after.eventAt, query.after.keyHash);
    }
    const direction = query.direction === "desc" ? " DESC" : "";
    const primaryOrderColumn = query.orderByEvent ? "event_at" : "observed_at";
    const order = query.unordered ? "" : ` ORDER BY ${primaryOrderColumn}${direction},key_hash${direction}`;
    const limit = query.limit === undefined ? "" : " LIMIT ?";
    if (query.limit !== undefined) values.push(query.limit);
    const rows = database.prepare(`SELECT * FROM entities${clauses.length ? ` WHERE ${clauses.join(" AND ")}` : ""}${order}${limit}`).all(...values) as EncryptedEntityRow[];
    return this.#decodeRows(database, key, rows);
  }

  #decodeRows(_database: DatabaseSync, key: Buffer, rows: readonly EncryptedEntityRow[]): DecodedEntityRow[] {
    const hashCache = new Map<string, Buffer>();
    return rows.map((row) => {
      const entity = parseStoredEntity(decryptDatabasePayload(key, row.payload));
      const indexes = entityIndexes(key, entity, hashCache);
      if (!buffersEqual(row.key_hash, indexes.keyHash) || row.entity_type !== entity.entityType
        || !buffersEqual(row.account_space_hash, indexes.accountSpaceHash) || Number(row.observed_at) !== Date.parse(entity.observedAt)
        || Number(row.event_at) !== indexes.eventAt || !buffersEqual(row.vacancy_hash, indexes.vacancyHash)
        || !buffersEqual(row.employer_hash, indexes.employerHash) || !buffersEqual(row.chat_hash, indexes.chatHash)
        || !buffersEqual(row.subject_hash, indexes.subjectHash)
        || !buffersEqual(row.fingerprint_hash, indexes.fingerprintHash)
        || !buffersEqual(row.company_hash, indexes.companyHash)) throw new Error("candidate_crm_store_unreadable");
      return { entity, eventAt: indexes.eventAt };
    });
  }

  #pruneDatabase(database: DatabaseSync, key: Buffer, accountSpaceIds: Set<string>, cutoffMs: number, metricCutoffMs: number): number {
    if (!accountSpaceIds.size) return 0;
    const relevant = this.#selectEntities(database, key, {
      entityTypes: ["message", "resume_view", "resume_metric_snapshot", "questionnaire", "chat_reply", "conversation", "chat_summary"], accountSpaceIds, unordered: true,
    });
    const entities = Object.fromEntries(relevant.map((entity) => [entity.entityKey, entity]));
    const before = new Set(Object.keys(entities));
    pruneRollingWindow(entities, accountSpaceIds, cutoffMs);
    for (const [entityKey, entity] of Object.entries(entities)) {
      if (entity.entityType !== "resume_metric_snapshot") continue;
      const capturedAt = milliseconds(entity.payload.capturedAt) || Date.parse(entity.observedAt);
      if (capturedAt < metricCutoffMs) delete entities[entityKey];
    }
    const remove = database.prepare("DELETE FROM entities WHERE key_hash=?");
    let removed = 0;
    for (const entityKey of before) if (!entities[entityKey]) { removed += Number(remove.run(hashEntityKey(key, entityKey)).changes); }
    return removed;
  }

  #reconcileNegotiationAliases(database: DatabaseSync, key: Buffer, entities: readonly CandidateCrmEntityInput[]): number {
    const remove = database.prepare(`DELETE FROM entities WHERE entity_type='negotiation'
      AND account_space_hash=? AND vacancy_hash=? AND key_hash<>?`);
    let removed = 0;
    for (const entity of entities) {
      if (entity.entityType !== "negotiation") continue;
      if (entity.payload.sourceCompleteness === "partial") continue;
      const vacancyId = optionalText(entity.payload.vacancyId);
      if (!vacancyId) continue;
      removed += Number(remove.run(
        blindHash(key, entity.accountSpaceId),
        blindHash(key, vacancyId),
        hashEntityKey(key, entity.entityKey),
      ).changes);
    }
    return removed;
  }

  #reconcileResumeHistorySnapshots(database: DatabaseSync, key: Buffer, entities: readonly CandidateCrmEntityInput[]): number {
    const markers = new Set(entities.flatMap((entity) => {
      const resumeHash = optionalText(entity.payload.resumeHash);
      return entity.entityType === "resume_metric_snapshot"
        && entity.payload.historySnapshotComplete === true
        && entity.payload.sourceSurface === "resume_history"
        && (entity.payload.sourceCompleteness === "complete" || entity.payload.sourceCompleteness === "empty_confirmed")
        && resumeHash
        ? [`${entity.accountSpaceId}:${resumeHash}`]
        : [];
    }));
    if (!markers.size) return 0;
    const currentKeys = new Set(entities.flatMap((entity) => {
      const resumeHash = optionalText(entity.payload.resumeHash);
      return entity.entityType === "resume_view" && entity.payload.retracted !== true && resumeHash && markers.has(`${entity.accountSpaceId}:${resumeHash}`)
        ? [entity.entityKey]
        : [];
    }));
    const remove = database.prepare("DELETE FROM entities WHERE key_hash=?");
    let removed = 0;
    for (const accountSpaceId of new Set([...markers].map((marker) => marker.slice(0, marker.lastIndexOf(":"))))) {
      const rows = database.prepare("SELECT * FROM entities WHERE entity_type='resume_view' AND account_space_hash=?")
        .all(blindHash(key, accountSpaceId)) as EncryptedEntityRow[];
      for (const decoded of this.#decodeRows(database, key, rows)) {
        const resumeHash = optionalText(decoded.entity.payload.resumeHash);
        if (!resumeHash || !markers.has(`${accountSpaceId}:${resumeHash}`) || currentKeys.has(decoded.entity.entityKey)) continue;
        removed += Number(remove.run(hashEntityKey(key, decoded.entity.entityKey)).changes);
      }
    }
    return removed;
  }

  #writeMetadataRow(database: DatabaseSync, key: Buffer, metadata: CandidateCrmMetadata): void {
    database.prepare("INSERT INTO metadata(id,payload) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload")
      .run(encryptDatabasePayload(key, metadata));
  }

  async #dataEncryptionKey(database: DatabaseSync, create: boolean): Promise<Buffer> {
    if (this.#dataKey) return this.#dataKey;
    const row = database.prepare("SELECT payload FROM settings WHERE name='data_key'").get() as { payload?: unknown } | undefined;
    if (row?.payload) {
      if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error("candidate_crm_storage_unavailable");
      const decrypted = await safeStorage.decryptStringAsync(Buffer.from(row.payload as Uint8Array));
      const key = Buffer.from(decrypted.result, "base64");
      if (key.length !== 32) throw new Error("candidate_crm_store_unreadable");
      this.#dataKey = key;
      return key;
    }
    if (!create) throw new Error("candidate_crm_store_unreadable");
    if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error("candidate_crm_storage_unavailable");
    const key = randomBytes(32);
    const sealed = await safeStorage.encryptStringAsync(key.toString("base64"));
    database.prepare("INSERT INTO settings(name,payload) VALUES('data_key',?)").run(sealed);
    this.#dataKey = key;
    return key;
  }

  async #ensureAutopilotEventsMigrated(database: DatabaseSync): Promise<void> {
    if (database.prepare("SELECT 1 AS present FROM settings WHERE name='autopilot_events_migrated'").get()) {
      await unlink(this.#autopilotEventsPath).catch(() => undefined);
      return;
    }
    const events = await readAutopilotEventsFile(this.#autopilotEventsPath);
    const key = events.length ? await this.#dataEncryptionKey(database, true) : null;
    transaction(database, () => {
      if (key) {
        const insert = database.prepare("INSERT INTO autopilot_events(payload) VALUES(?)");
        for (const event of [...events].reverse()) insert.run(encryptDatabasePayload(key, event));
      }
      database.prepare("INSERT INTO settings(name,payload) VALUES('autopilot_events_migrated',?)").run(Buffer.from("1"));
    });
    // The transaction is durable before the plaintext diagnostic tail is removed.
    // On a failed unlink the next read retries without duplicating imported events.
    await unlink(this.#autopilotEventsPath).catch(() => undefined);
  }

  async #readDatabaseAutopilotEvents(database: DatabaseSync): Promise<CandidateCrmAutopilotRunEvent[]> {
    const rows = database.prepare("SELECT payload FROM autopilot_events ORDER BY id DESC LIMIT ?").all(MAX_AUTOPILOT_EVENTS) as { payload?: unknown }[];
    if (!rows.length) return [];
    const key = await this.#dataEncryptionKey(database, false);
    return rows.map((row) => parseAutopilotEvent(decryptDatabasePayload(key, row.payload)));
  }

  async #replaceDatabaseAutopilotEvents(database: DatabaseSync, events: readonly CandidateCrmAutopilotRunEvent[]): Promise<void> {
    const key = events.length ? await this.#dataEncryptionKey(database, true) : null;
    transaction(database, () => {
      database.exec("DELETE FROM autopilot_events");
      if (!key) return;
      const insert = database.prepare("INSERT INTO autopilot_events(payload) VALUES(?)");
      for (const event of [...events].reverse()) insert.run(encryptDatabasePayload(key, event));
    });
  }
}

async function probeDatabaseSchemaVersionWithoutMutating(path: string): Promise<number> {
  const hasWal = await access(`${path}-wal`).then(() => true, () => false);
  let probeDirectory: string | null = null;
  let probePath = path;
  if (hasWal) {
    probeDirectory = await mkdtemp(join(tmpdir(), "nn-candidate-crm-schema-probe-"));
    probePath = join(probeDirectory, "probe.sqlite3");
    await copyFile(path, probePath);
    await copyFile(`${path}-wal`, `${probePath}-wal`);
    if (await access(`${path}-shm`).then(() => true, () => false)) await copyFile(`${path}-shm`, `${probePath}-shm`);
  }
  const reader = new DatabaseSync(probePath, { readOnly: true, defensive: true, timeout: 5_000 });
  try {
    return Number((reader.prepare("PRAGMA user_version").get() as { user_version?: unknown } | undefined)?.user_version ?? 0);
  } finally {
    reader.close();
    if (probeDirectory) await rm(probeDirectory, { recursive: true, force: true });
  }
}

function transaction(database: DatabaseSync, operation: () => void): void {
  database.exec("BEGIN IMMEDIATE");
  try {
    operation();
    database.exec("COMMIT");
  } catch (error) {
    try { database.exec("ROLLBACK"); } catch {}
    throw error;
  }
}

function encryptDatabasePayload(key: Buffer, value: unknown): Buffer {
  const raw = Buffer.from(JSON.stringify(value), "utf8");
  let version = 1;
  let plaintext = raw;
  if (raw.length >= COMPRESS_MIN_BYTES) {
    const compressed = brotliCompressSync(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4, [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.length } });
    if (compressed.length < raw.length) { version = 2; plaintext = compressed; }
  }
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([Buffer.from([version]), nonce, cipher.getAuthTag(), ciphertext]);
}

function decryptDatabasePayload(key: Buffer, value: unknown): unknown {
  const payload = Buffer.from(value as Uint8Array);
  if (payload.length < 30 || (payload[0] !== 1 && payload[0] !== 2)) throw new Error("candidate_crm_store_unreadable");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, payload.subarray(1, 13));
    decipher.setAuthTag(payload.subarray(13, 29));
    const decrypted = Buffer.concat([decipher.update(payload.subarray(29)), decipher.final()]);
    const json = payload[0] === 2 ? brotliDecompressSync(decrypted, { maxOutputLength: MAX_DECRYPTED_DATABASE_PAYLOAD }) : decrypted;
    if (json.length > MAX_DECRYPTED_DATABASE_PAYLOAD) throw new Error("candidate_crm_store_unreadable");
    return JSON.parse(json.toString("utf8")) as unknown;
  } catch (error) {
    throw new Error("candidate_crm_store_unreadable", { cause: error });
  }
}

function legacyHashEntityKey(entityKey: string): string {
  return createHash("sha256").update(entityKey).digest("hex");
}

function blindHash(key: Buffer, value: string): Buffer {
  return createHmac("sha256", key).update(value).digest();
}

function hashEntityKey(key: Buffer, entityKey: string): Buffer {
  return blindHash(key, `entity:${entityKey}`);
}

function entityIndexes(key: Buffer, entity: CandidateCrmEntityInput, hashCache?: Map<string, Buffer>): {
  keyHash: Buffer; accountSpaceHash: Buffer; eventAt: number;
  vacancyHash: Buffer | null; employerHash: Buffer | null; chatHash: Buffer | null; subjectHash: Buffer | null;
  fingerprintHash: Buffer | null; companyHash: Buffer | null;
} {
  const payload = entity.payload;
  const snapshot = record(payload.vacancySnapshot);
  const view = record(payload.view);
  const eventAt = [payload.occurredAt, payload.createdAt, payload.date, payload.recordedAt, payload.activityAt, payload.lastMessageAt, payload.updatedAt, entity.observedAt]
    .find((value) => typeof value === "string" && Number.isFinite(Date.parse(value))) as string | undefined;
  const vacancyId = optionalText(payload.vacancyId) ?? optionalText(snapshot.vacancyId);
  const employerId = optionalText(payload.employerId) ?? optionalText(snapshot.employerId) ?? optionalText(view.employerId);
  const employerName = optionalText(payload.employerName) ?? optionalText(snapshot.company) ?? optionalText(view.employerName);
  const chatId = optionalText(payload.chatId);
  const hhSubjectKey = optionalText(payload.hhSubjectKey);
  const vacancyFingerprint = optionalText(payload.vacancyFingerprint);
  const indexedHash = (value: string) => {
    const cached = hashCache?.get(value);
    if (cached) return cached;
    const hashed = blindHash(key, value);
    hashCache?.set(value, hashed);
    return hashed;
  };
  return {
    keyHash: hashEntityKey(key, entity.entityKey),
    accountSpaceHash: indexedHash(entity.accountSpaceId),
    eventAt: Date.parse(eventAt ?? entity.observedAt),
    vacancyHash: vacancyId ? indexedHash(vacancyId) : null,
    employerHash: employerId ? indexedHash(employerId) : null,
    chatHash: chatId ? indexedHash(chatId) : null,
    subjectHash: hhSubjectKey ? indexedHash(hhSubjectKey) : null,
    fingerprintHash: vacancyFingerprint ? indexedHash(vacancyFingerprint) : null,
    companyHash: entity.entityType === "vacancy_evaluation" && (employerId || employerName)
      ? indexedHash(employerId ? `id:${employerId}` : `name:${normalizeCompanyIndex(employerName!)}`)
      : null,
  };
}

function normalizeCompanyIndex(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase("ru-RU").replace(/\s+/gu, " ").trim();
}

function buffersEqual(left: unknown, right: Buffer | null): boolean {
  if (left === null || left === undefined) return right === null;
  return right !== null && Buffer.from(left as Uint8Array).equals(right);
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

async function readEncryptedState(path: string): Promise<CandidateCrmState | null> {
  let encoded: string;
  try {
    encoded = await readFile(path, "utf8");
  } catch (error) {
    if (isMissingFile(error)) return null;
    throw error;
  }
  if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error("candidate_crm_storage_unavailable");
  const decrypted = await safeStorage.decryptStringAsync(Buffer.from(encoded.trim(), "base64"));
  return parseState(JSON.parse(decrypted.result) as unknown);
}

async function fileSha256(path: string): Promise<string | null> {
  try {
    return createHash("sha256").update(await readFile(path)).digest("hex");
  } catch (error) {
    if (isMissingFile(error)) return null;
    throw error;
  }
}

function parseLegacyCleanupMarker(value: unknown): { primary: string | null; backup: string | null; entityCount: number } | null {
  try {
    const parsed = JSON.parse(Buffer.from(value as Uint8Array).toString("utf8")) as Record<string, unknown>;
    const validHash = (hash: unknown): hash is string | null => hash === null || (typeof hash === "string" && /^[a-f0-9]{64}$/u.test(hash));
    if (!validHash(parsed.primary) || !validHash(parsed.backup)
      || !Number.isSafeInteger(parsed.entityCount) || Number(parsed.entityCount) < 0) return null;
    return { primary: parsed.primary, backup: parsed.backup, entityCount: Number(parsed.entityCount) };
  } catch {
    return null;
  }
}

async function readAutopilotEventsFile(path: string): Promise<CandidateCrmAutopilotRunEvent[]> {
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  try {
    handle = await open(path, "r");
    const { size } = await handle.stat();
    const length = Math.min(size, AUTOPILOT_EVENT_TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    const lines = buffer.toString("utf8").split(/\r?\n/u);
    if (size > length) lines.shift();
    const events: CandidateCrmAutopilotRunEvent[] = [];
    for (let index = lines.length - 1; index >= 0 && events.length < MAX_AUTOPILOT_EVENTS; index -= 1) {
      const line = lines[index]?.trim();
      if (!line) continue;
      try { events.push(parseAutopilotEvent(JSON.parse(line) as unknown)); } catch { /* Damaged diagnostics never break CRM. */ }
    }
    return events;
  } catch (error) {
    if (isMissingFile(error)) return [];
    throw error;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

function parseState(value: unknown): CandidateCrmState {
  const state = object(value);
  if (state.schemaVersion !== 1) throw new Error("candidate_crm_invalid_state");
  const entitiesRecord = object(state.entities);
  const entries = Object.entries(entitiesRecord);
  if (entries.length > MAX_LEGACY_ENTITIES) throw new Error("candidate_crm_invalid_state");
  const entities = Object.fromEntries(entries.map(([key, entity]) => {
    const parsed = parseStoredEntity(entity);
    if (key !== parsed.entityKey) throw new Error("candidate_crm_invalid_state");
    return [key, parsed];
  }));
  const updatedAt = timestamp(state.updatedAt);
  const providerDataUpdatedAt = state.providerDataUpdatedAt === undefined ? updatedAt : timestamp(state.providerDataUpdatedAt);
  return {
    schemaVersion: 1,
    updatedAt,
    providerDataUpdatedAt,
    lastCollectionAt: state.lastCollectionAt === null || state.lastCollectionAt === undefined ? (Date.parse(providerDataUpdatedAt) > 0 ? providerDataUpdatedAt : null) : timestamp(state.lastCollectionAt),
    lastCollectionStatus: runStatus(state.lastCollectionStatus),
    lastCollectionErrors: stringArray(state.lastCollectionErrors, 20, 500),
    lastSourceOutcomes: parseSourceOutcomes(state.lastSourceOutcomes),
    entities,
  };
}

function parseMetadata(value: unknown): CandidateCrmMetadata {
  const state = object(value);
  if (state.schemaVersion !== 1) throw new Error("candidate_crm_invalid_state");
  const updatedAt = timestamp(state.updatedAt);
  const providerDataUpdatedAt = state.providerDataUpdatedAt === undefined ? updatedAt : timestamp(state.providerDataUpdatedAt);
  return {
    schemaVersion: 1,
    updatedAt,
    providerDataUpdatedAt,
    lastCollectionAt: state.lastCollectionAt === null || state.lastCollectionAt === undefined ? (Date.parse(providerDataUpdatedAt) > 0 ? providerDataUpdatedAt : null) : timestamp(state.lastCollectionAt),
    lastCollectionStatus: runStatus(state.lastCollectionStatus),
    lastCollectionErrors: stringArray(state.lastCollectionErrors, 20, 500),
    lastSourceOutcomes: parseSourceOutcomes(state.lastSourceOutcomes),
    analyticsRevision: metadataRevision(state.analyticsRevision),
    snapshotRevision: metadataRevision(state.snapshotRevision),
  };
}

function metadataRevision(value: unknown): number {
  if (value === undefined) return 0;
  if (!Number.isSafeInteger(value) || Number(value) < 0) throw new Error("candidate_crm_invalid_state");
  return Number(value);
}

function metadataFromState(state: CandidateCrmState): CandidateCrmMetadata {
  return {
    schemaVersion: state.schemaVersion,
    updatedAt: state.updatedAt,
    providerDataUpdatedAt: state.providerDataUpdatedAt,
    lastCollectionAt: state.lastCollectionAt,
    lastCollectionStatus: state.lastCollectionStatus,
    lastCollectionErrors: state.lastCollectionErrors,
    lastSourceOutcomes: state.lastSourceOutcomes,
    analyticsRevision: 0,
    snapshotRevision: 0,
  };
}

function parseStoredEntity(value: unknown): StoredEntity {
  const entity = object(value);
  const parsed = parseEntity(entity as CandidateCrmEntityInput);
  const payloadHash = text(entity.payloadHash, 64);
  if (!/^[a-f0-9]{64}$/u.test(payloadHash)) throw new Error("candidate_crm_invalid_state");
  return { ...parsed, payloadHash, firstObservedAt: timestamp(entity.firstObservedAt), lastObservedAt: timestamp(entity.lastObservedAt) };
}

function parseFitContractConfirmation(value: unknown): FitContractConfirmation {
  const input = object(value);
  const checks = Array.isArray(input.checks) ? input.checks.map((candidate) => {
    const check = object(candidate);
    return {
      slug: text(check.slug, 80) as FitContractConfirmation["checks"][number]["slug"],
      kind: text(check.kind, 4) as FitContractConfirmation["checks"][number]["kind"],
      label: text(check.label, 40),
      criterion: text(check.criterion, 500),
    };
  }) : [];
  const rawParams = object(input.params);
  const params = Object.fromEntries(Object.entries(rawParams).map(([name, entry]) => [name, text(entry, 200)]));
  const notes = stringArray(input.notes, 6, 500);
  const draft = { checks, params, notes };
  if (!validFitContractDraft(draft)) throw new Error("fit_contract_invalid");
  const candidateProfileId = text(input.candidateProfileId, 512);
  const profileSha256 = text(input.profileSha256, 71);
  const source = input.source;
  const compilerPromptHash = input.compilerPromptHash === null ? null : text(input.compilerPromptHash, 71);
  const bindingEvidence = Array.isArray(input.bindingEvidence) ? input.bindingEvidence.map((candidate) => {
    const evidence = object(candidate);
    const attemptNumber = Number(evidence.attemptNumber);
    const assistantAnswerIndex = Number(evidence.assistantAnswerIndex);
    const preSubmitAssistantCount = Number(evidence.preSubmitAssistantCount);
    const answerSourceMode = evidence.answerSourceMode;
    if (!Number.isSafeInteger(attemptNumber) || attemptNumber < 1 || attemptNumber > 3
      || !Number.isSafeInteger(assistantAnswerIndex) || assistantAnswerIndex < 1
      || !Number.isSafeInteger(preSubmitAssistantCount) || preSubmitAssistantCount < 0
      || (answerSourceMode !== "assistant_main_final" && answerSourceMode !== "fixture_bound_answer")) {
      throw new Error("fit_contract_binding_invalid");
    }
    return {
      attemptNumber,
      deepSeekSpaceId: text(evidence.deepSeekSpaceId, 128),
      promptHash: hashText(evidence.promptHash),
      submittedPromptHash: hashText(evidence.submittedPromptHash),
      answerHash: hashText(evidence.answerHash),
      assistantAnswerIndex,
      preSubmitAssistantCount,
      answerSourceMode: answerSourceMode as "assistant_main_final" | "fixture_bound_answer",
    };
  }) : [];
  if (!/^candidate_profile_v1_[a-f0-9]{32}$/u.test(candidateProfileId)
    || !/^sha256:[a-f0-9]{64}$/u.test(profileSha256)
    || (source !== "compiled" && source !== "compiled_edited" && source !== "manual")
    || (compilerPromptHash !== null && !/^(?:sha256:)?[a-f0-9]{64}$/u.test(compilerPromptHash))
    || bindingEvidence.length > 3) throw new Error("fit_contract_invalid");
  return {
    ...draft,
    candidateProfileId,
    profileSha256: profileSha256 as `sha256:${string}`,
    source,
    compilerPromptHash,
    bindingEvidence,
  };
}

function parseFitContractRevision(value: unknown): FitContractRevision {
  const input = object(value);
  const confirmation = parseFitContractConfirmation(input);
  const contractRev = Number(input.contractRev);
  if (!Number.isSafeInteger(contractRev) || contractRev < 1) throw new Error("fit_contract_invalid");
  return { ...confirmation, contractRev, confirmedAt: timestamp(input.confirmedAt) };
}

function hashText(value: unknown): string {
  const parsed = text(value, 71);
  if (!/^(?:sha256:)?[a-f0-9]{64}$/u.test(parsed)) throw new Error("fit_contract_binding_invalid");
  return parsed;
}

function parseEntity(value: CandidateCrmEntityInput): CandidateCrmEntityInput {
  const entity = object(value);
  const entityKey = text(entity.entityKey, MAX_ENTITY_KEY);
  const entityType = entity.entityType;
  if (!CANDIDATE_CRM_ENTITY_TYPES.includes(entityType as CandidateCrmEntityType)) throw new Error("candidate_crm_invalid_entity");
  const payload = object(entity.payload);
  if (Buffer.byteLength(JSON.stringify(payload), "utf8") > MAX_PAYLOAD_BYTES) throw new Error("candidate_crm_payload_limit");
  return {
    entityKey,
    entityType: entityType as CandidateCrmEntityType,
    accountSpaceId: text(entity.accountSpaceId, 128),
    observedAt: timestamp(entity.observedAt),
    payload,
  };
}

function parseProgress(value: unknown): CandidateCrmRunProgress {
  const progress = object(value);
  const stage = progress.stage;
  const collectionKind = progress.collectionKind;
  if (progress.event !== "candidate_crm_collection_progress"
    || (collectionKind !== "activity" && collectionKind !== "full")
    || !["starting", "profile", "resumes", "resume_history", "negotiations", "chat_index", "chat_history", "enrichment", "committing"].includes(String(stage))) throw new Error("candidate_crm_progress_invalid");
  const integer = (candidate: unknown) => Number.isSafeInteger(candidate) && Number(candidate) >= 0 ? Number(candidate) : (() => { throw new Error("candidate_crm_progress_invalid"); })();
  return {
    event: "candidate_crm_collection_progress",
    runId: text(progress.runId, 128),
    startedAt: timestamp(progress.startedAt),
    updatedAt: timestamp(progress.updatedAt),
    lookbackDays: integer(progress.lookbackDays),
    collectionKind,
    accountIndex: integer(progress.accountIndex),
    accountCount: integer(progress.accountCount),
    stage: stage as CandidateCrmRunProgress["stage"],
    completedUnits: integer(progress.completedUnits),
    totalUnits: integer(progress.totalUnits),
    observedEntities: integer(progress.observedEntities),
    errorCount: integer(progress.errorCount),
    detail: progress.detail === null || progress.detail === undefined ? null : text(progress.detail, 80),
    currentItem: progress.currentItem === null || progress.currentItem === undefined ? null : text(progress.currentItem, 500),
    discoveredChats: progress.discoveredChats === undefined ? 0 : integer(progress.discoveredChats),
    visitedChats: progress.visitedChats === undefined ? 0 : integer(progress.visitedChats),
    messagesRead: progress.messagesRead === undefined ? 0 : integer(progress.messagesRead),
  };
}

function emptyState(): CandidateCrmState {
  return { schemaVersion: 1, updatedAt: new Date(0).toISOString(), providerDataUpdatedAt: new Date(0).toISOString(), lastCollectionAt: null, lastCollectionStatus: null, lastCollectionErrors: [], lastSourceOutcomes: [], entities: {} };
}

function collectionCompleteness(state: CandidateCrmMetadata): CandidateCrmSnapshot["sourceCompleteness"] {
  if (state.lastCollectionStatus === "completed") return "complete";
  if (state.lastCollectionStatus === "partial") return "partial";
  if (state.lastCollectionStatus === "failed" || state.lastCollectionStatus === "skipped") return "failed";
  return Date.parse(state.providerDataUpdatedAt) > 0 ? "complete" : "empty";
}

function boundedRunErrors(summary: CandidateCrmRunSummary): string[] {
  const errors = summary.errors.length ? summary.errors : summary.status === "skipped" ? ["candidate_crm_collection_skipped"] : summary.status === "failed" ? ["candidate_crm_collection_failed"] : [];
  return [...new Set(errors.map((value) => value.slice(0, 500)))].slice(0, 20);
}

function parseSourceOutcomes(value: unknown): CandidateCrmSourceOutcome[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 500) throw new Error("candidate_crm_invalid_state");
  const surfaces = new Set<CandidateCrmSourceOutcome["surface"]>(["profile", "resumes", "resume_history", "negotiations", "chat_index", "chat", "employer", "employer_vacancies"]);
  const statuses = new Set<CandidateCrmSourceOutcome["status"]>(["complete", "empty_confirmed", "partial", "failed"]);
  const failureKinds = new Set<NonNullable<CandidateCrmSourceOutcome["failureKind"]>>(["login_required", "captcha", "unavailable", "network", "parse_failed"]);
  return value.map((candidate) => {
    const outcome = object(candidate);
    const surface = text(outcome.surface, 64) as CandidateCrmSourceOutcome["surface"];
    const status = text(outcome.status, 64) as CandidateCrmSourceOutcome["status"];
    if (!surfaces.has(surface) || !statuses.has(status)) throw new Error("candidate_crm_invalid_state");
    const observedAt = outcome.observedAt === null ? null : timestamp(outcome.observedAt);
    const failureKind = outcome.failureKind === undefined || outcome.failureKind === null
      ? null
      : failureKinds.has(outcome.failureKind as NonNullable<CandidateCrmSourceOutcome["failureKind"]>)
        ? outcome.failureKind as NonNullable<CandidateCrmSourceOutcome["failureKind"]>
        : (() => { throw new Error("candidate_crm_invalid_state"); })();
    const count = (item: unknown): number => Number.isSafeInteger(item) && Number(item) >= 0 ? Number(item) : (() => { throw new Error("candidate_crm_invalid_state"); })();
    return {
      accountSpaceId: text(outcome.accountSpaceId, 128),
      surface,
      status,
      failureKind,
      attemptedAt: timestamp(outcome.attemptedAt),
      observedAt,
      attempts: count(outcome.attempts),
      observedRows: count(outcome.observedRows),
      durableEntities: count(outcome.durableEntities),
      diagnostics: stringArray(outcome.diagnostics, 50, 500),
      providerTotal: outcome.providerTotal === null || outcome.providerTotal === undefined ? null : count(outcome.providerTotal),
      providerPageCount: outcome.providerPageCount === null || outcome.providerPageCount === undefined ? null : count(outcome.providerPageCount),
      facets: Array.isArray(outcome.facets) ? outcome.facets.slice(0, 100).map((candidate) => {
        const facet = object(candidate);
        const facetCount = facet.count === null || facet.count === undefined ? null : count(facet.count);
        return { key: text(facet.key, 160), label: text(facet.label, 500), count: facetCount, selected: facet.selected === true };
      }) : [],
    };
  });
}

function mergeSourceOutcomes(
  previous: readonly CandidateCrmSourceOutcome[],
  current: readonly CandidateCrmSourceOutcome[],
): CandidateCrmSourceOutcome[] {
  const merged = new Map(previous.map((outcome) => [`${outcome.accountSpaceId}:${outcome.surface}`, outcome]));
  for (const outcome of current) merged.set(`${outcome.accountSpaceId}:${outcome.surface}`, outcome);
  return [...merged.values()]
    .sort((left, right) => left.accountSpaceId.localeCompare(right.accountSpaceId) || left.surface.localeCompare(right.surface))
    .slice(0, 500);
}

function runStatus(value: unknown): CandidateCrmRunSummary["status"] | null {
  return value === "completed" || value === "partial" || value === "skipped" || value === "failed" ? value : null;
}

function inAccountScope(entity: Pick<CandidateCrmEntityInput, "accountSpaceId">, accountSpaceIds?: ReadonlySet<string>): boolean {
  return !accountSpaceIds || entity.accountSpaceId === "global" || accountSpaceIds.has(entity.accountSpaceId);
}

function accountSpaceDeletionSpaceId(value: unknown): string {
  const spaceId = text(value, 128);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(spaceId)) throw new Error("candidate_crm_invalid_account_space_deletion");
  return spaceId.toLowerCase();
}

function accountSpaceDeletionKey(spaceId: string): string {
  return `global:account_space_deletion:${spaceId}`;
}

function parseAutopilotEvent(value: unknown): CandidateCrmAutopilotRunEvent {
  const input = object(value);
  const allowed = new Set<CandidateCrmAutopilotRunEvent["event"]>(["queued", "started", "phase_changed", "control_applied", "retry_scheduled", "needs_help", "mutation_scheduled", "mutation_confirmed", "mutation_uncertain", "completed", "dismissed"]);
  allowed.add("operation_finished");
  allowed.add("operation_failed");
  if (!allowed.has(input.event as CandidateCrmAutopilotRunEvent["event"])) throw new Error("candidate_crm_autopilot_event_invalid");
  const provider = input.provider === "hh" || input.provider === "deepseek" || input.provider === "google_forms" ? input.provider : null;
  return {
    eventId: text(input.eventId, 128),
    runId: text(input.runId, 128),
    workItemId: text(input.workItemId, 128),
    occurredAt: timestamp(input.occurredAt),
    event: input.event as CandidateCrmAutopilotRunEvent["event"],
    phase: text(input.phase, 80),
    attempt: Number.isSafeInteger(input.attempt) && Number(input.attempt) >= 0 ? Number(input.attempt) : 0,
    errorCode: nullableText(input.errorCode, 160),
    nextAttemptAt: nullableTimestamp(input.nextAttemptAt),
    accountSpaceId: text(input.accountSpaceId, 128),
    provider,
    providerSpaceId: nullableText(input.providerSpaceId, 128),
    webContentsId: nullableNonnegativeInteger(input.webContentsId),
    operationId: nullableText(input.operationId, 160),
    commandId: nullableText(input.commandId, 160),
    operationStartedAt: nullableTimestamp(input.operationStartedAt),
    operationFinishedAt: nullableTimestamp(input.operationFinishedAt),
    controlEpoch: nullableNonnegativeInteger(input.controlEpoch),
    conversationRevision: nullableNonnegativeInteger(input.conversationRevision),
    opportunityRevision: nullableNonnegativeInteger(input.opportunityRevision),
    evidenceRefs: [...new Set((Array.isArray(input.evidenceRefs) ? input.evidenceRefs : []).map((item) => text(item, 512)))].slice(0, 100),
  };
}

function nullableText(value: unknown, max: number): string | null {
  return value === null || value === undefined ? null : text(value, max);
}

function nullableTimestamp(value: unknown): string | null {
  return value === null || value === undefined ? null : timestamp(value);
}

function nullableNonnegativeInteger(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isSafeInteger(value) || Number(value) < 0) throw new Error("candidate_crm_autopilot_event_invalid");
  return Number(value);
}

function hashPayload(payload: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function projectConversationMessage(entity: StoredEntity): CandidateCrmConversationMessage {
  const actor = entity.payload.actorKind;
  if (actor !== "candidate" && actor !== "recruiter" && actor !== "automation" && actor !== "system") throw new Error("candidate_crm_invalid_message_actor");
  return {
    messageId: optionalText(entity.payload.messageId) ?? entity.entityKey,
    actor,
    actorName: optionalText(entity.payload.actorName),
    actorId: optionalText(entity.payload.actorId),
    createdAt: timestamp(entity.payload.createdAt),
    messageType: optionalText(entity.payload.messageType) ?? "UNKNOWN",
    text: (optionalText(entity.payload.text) ?? "").slice(0, MAX_MESSAGE_TEXT),
    automationKind: optionalText(entity.payload.automationKind),
    workflowState: optionalText(entity.payload.workflowState),
    workflowTransitionId: optionalText(entity.payload.workflowTransitionId),
    workflowTopicId: optionalText(entity.payload.workflowTopicId),
    declinedByApplicant: nullableBoolean(entity.payload.declinedByApplicant),
    canEdit: nullableBoolean(entity.payload.canEdit),
    canDelete: nullableBoolean(entity.payload.canDelete),
    onlyVisibleForMyType: nullableBoolean(entity.payload.onlyVisibleForMyType),
    hasContent: nullableBoolean(entity.payload.hasContent),
    hidden: nullableBoolean(entity.payload.hidden),
    shouldCheckLinks: nullableBoolean(entity.payload.shouldCheckLinks),
    resourceIds: boundedResourceIds(entity.payload.resourceIds),
    structuredResources: boundedStructuredResources(entity.payload.structuredResources),
  };
}

function boundedConversationParticipants(value: unknown): CandidateCrmConversationDetail["participants"] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 100).flatMap((candidate) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return [];
    const item = candidate as Record<string, unknown>;
    const participantId = optionalText(item.participantId)?.slice(0, 512);
    if (!participantId) return [];
    return [{
      participantId,
      name: boundedOptionalText(item.name, 1_000),
      type: boundedOptionalText(item.type, 160),
      isCurrentUser: item.isCurrentUser === true,
      isBot: item.isBot === true,
      externalId: boundedOptionalText(item.externalId, 512),
      key: boundedOptionalText(item.key, 512),
      employerManagerId: boundedOptionalText(item.employerManagerId, 512),
      entityId: boundedOptionalText(item.entityId, 512),
      roleName: boundedOptionalText(item.roleName, 512),
      roleDisplay: boundedOptionalText(item.roleDisplay, 512),
      lastActivityTime: optionalTimestamp(item.lastActivityTime),
      onlineUntilTime: optionalTimestamp(item.onlineUntilTime),
    }];
  });
}

function boundedNegotiationTopics(value: unknown): CandidateCrmConversationDetail["negotiationTopics"] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 1_000).flatMap((candidate) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return [];
    const item = candidate as Record<string, unknown>;
    const negotiationTopicId = boundedOptionalText(item.negotiationTopicId, 512);
    if (!negotiationTopicId) return [];
    return [{
      negotiationTopicId,
      vacancyId: boundedOptionalText(item.vacancyId, 512),
      resumeId: boundedOptionalText(item.resumeId, 512),
      initialTopicType: boundedOptionalText(item.initialTopicType, 160),
      currentTopicType: boundedOptionalText(item.currentTopicType, 160),
      initialApplicantState: boundedOptionalText(item.initialApplicantState, 160),
      currentApplicantState: boundedOptionalText(item.currentApplicantState, 160),
    }];
  });
}

function boundedStructuredResources(value: unknown): CandidateCrmConversationMessage["structuredResources"] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 1_000).flatMap((candidate) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return [];
    const item = candidate as Record<string, unknown>;
    const kind = boundedOptionalText(item.kind, 128);
    const resourceId = boundedOptionalText(item.resourceId, 512);
    if (!kind || !resourceId) return [];
    const rawAttributes = item.attributes && typeof item.attributes === "object" && !Array.isArray(item.attributes)
      ? item.attributes as Record<string, unknown>
      : {};
    const attributeEntries: Array<[string, string | number | boolean | null]> = [];
    for (const [key, raw] of Object.entries(rawAttributes).slice(0, 100)) {
      if (raw === null || typeof raw === "boolean" || typeof raw === "number") attributeEntries.push([key.slice(0, 128), raw]);
      else if (typeof raw === "string") attributeEntries.push([key.slice(0, 128), raw.slice(0, 4_000)]);
    }
    const attributes = Object.fromEntries(attributeEntries);
    return [{ kind, resourceId, attributes, truncated: item.truncated === true }];
  });
}

function boundedStringMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).slice(0, 1_000).flatMap(([key, raw]) => {
    const item = boundedOptionalText(raw, 512);
    return item ? [[key.slice(0, 512), item]] : [];
  }));
}

function boundedTextArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, 1_000).map((item) => item.slice(0, 1_000)) : [];
}

function boundedOptionalText(value: unknown, maximum: number): string | null {
  return typeof value === "string" ? value.slice(0, maximum) : null;
}

function nullableBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function boundedNonnegativeInteger(value: unknown): number {
  return Number.isSafeInteger(value) && Number(value) >= 0 ? Math.min(Number(value), 1_000_000) : 0;
}

function optionalTimestamp(value: unknown): string | null {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) return null;
  return new Date(Date.parse(value)).toISOString();
}

function boundedResourceIds(value: unknown): Record<string, string[]> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).slice(0, 100).flatMap(([key, ids]) => Array.isArray(ids)
    ? [[key.slice(0, 128), ids.filter((id): id is string => typeof id === "string").slice(0, 100).map((id) => id.slice(0, 512))]]
    : []));
}

function optionalText(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function milliseconds(value: unknown): number {
  const result = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(result) ? result : 0;
}

function pruneRollingWindow(entities: Record<string, StoredEntity>, accountSpaceIds: Set<string>, cutoffMs: number): number {
  let removed = 0;
  // Messages and resume views are immutable historical evidence. The rolling
  // cutoff limits active projections and task retention, never the raw facts.
  for (const [key, entity] of Object.entries(entities)) {
    if (!accountSpaceIds.has(entity.accountSpaceId) || (entity.entityType !== "questionnaire" && entity.entityType !== "chat_reply")) continue;
    const status = entity.payload.status;
    const terminal = entity.entityType === "questionnaire"
      ? status === "submitted" || status === "disabled" || status === "dismissed_stale" || status === "dismissed_by_user"
      : status === "sent" || status === "satisfied" || status === "not_needed" || status === "superseded" || status === "disabled" || status === "dismissed_stale" || status === "dismissed_by_user";
    if (!terminal || milliseconds(entity.payload.updatedAt) >= cutoffMs) continue;
    delete entities[key];
    removed += 1;
  }
  for (const [key, entity] of Object.entries(entities)) {
    if (!accountSpaceIds.has(entity.accountSpaceId) || entity.entityType !== "conversation") continue;
    const chatId = entity.payload.chatId;
    if (typeof chatId === "string" && entities[`${entity.accountSpaceId}:chat_summary:${chatId}`]) continue;
    delete entities[key];
    removed += 1;
  }
  return removed;
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("candidate_crm_invalid_state");
  return value as Record<string, unknown>;
}

function text(value: unknown, maxLength: number): string {
  if (typeof value !== "string" || !value || value.length > maxLength || CONTROL_CHARACTER_PATTERN.test(value)) throw new Error("candidate_crm_invalid_state");
  return value;
}

function boundedIndexValue(value: unknown, maxLength: number): string {
  // Internal similarity fingerprints deliberately contain a NUL separator, so the
  // stricter user-facing text validator is inappropriate here. The value is HMACed
  // before SQL and never interpolated into the statement.
  if (typeof value !== "string" || !value || value.length > maxLength) throw new Error("candidate_crm_invalid_state");
  return value;
}

function stringArray(value: unknown, maxItems: number, maxLength: number): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxItems) throw new Error("candidate_crm_invalid_state");
  return value.map((item) => text(item, maxLength));
}

function timestamp(value: unknown): string {
  if (typeof value !== "string") throw new Error("candidate_crm_invalid_state");
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString() !== value) throw new Error("candidate_crm_invalid_state");
  return value;
}

function isMissingFile(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "ENOENT");
}

function isCandidateCrmSourceEntity(entity: StoredEntity): entity is StoredEntity & CandidateCrmSourceEntity {
  return entity.entityType === "profile" || entity.entityType === "resume" || entity.entityType === "resume_metric_snapshot" || entity.entityType === "negotiation" || entity.entityType === "resume_view" || entity.entityType === "chat_summary" || entity.entityType === "conversation" || entity.entityType === "message" || entity.entityType === "conversation_autopilot" || entity.entityType === "opportunity_autopilot" || entity.entityType === "questionnaire" || entity.entityType === "vacancy_evaluation" || entity.entityType === "employer_detail" || entity.entityType === "company_intelligence";
}
