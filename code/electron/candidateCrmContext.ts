import { createHash, randomUUID } from "node:crypto";
import type { HhCandidateCrmObservation } from "../src/adapters/hh/candidate-crm/HhCandidateCrmObservation";
import type { HhVacancyObservation } from "../src/adapters/hh/vacancy/HhVacancyObservation";
import { HH_COMMAND_IDS } from "../src/adapters/hh/contracts/hhCommandIds";
import type { HhCollectCandidateCrmCommand, HhScrapeVacancyCommand } from "../src/adapters/hh/contracts/hhCommands";
import { DEFAULT_DEEPSEEK_SETTINGS } from "../src/domain/settings/DeepSeekSettings";
import type { CandidateCrmCandidateEvidence } from "../src/domain/candidate-crm/classifyCandidateCrmAutopilotRisk";
import type { BridgeJobEnvelope } from "../src/runtime/contracts/BridgeJobEnvelope";
import type { RuntimeSessionStore } from "../src/runtime/storage/RuntimeSessionStore";
import type { BrowserHost } from "./browserHost";
import { CandidateCrmStore, type CandidateCrmEntityInput } from "./candidateCrmStore";
import { confirmedCandidateFactsFromEntities } from "./candidateCrmRuntimeIntegration";

type ContextIdentity = { accountSpaceId: string; chatId: string; taskId: string; controlEpoch: number; sourceMessageId?: string; evidenceRefs?: readonly string[] };
type EntityLike = { entityKey: string; entityType: string; accountSpaceId: string; observedAt: string; payload: Record<string, unknown> };
const CONTEXT_TTL_MS = 24 * 60 * 60_000;
const MAX_CONTEXT_BYTES = 256 * 1024;
const MAX_CONTEXT_MESSAGES = 60;
const CONTEXT_SECTION_BYTES = {
  candidate: 64 * 1024,
  candidateEvidence: 24 * 1024,
  vacancy: 44 * 1024,
  company: 24 * 1024,
  conversation: 8 * 1024,
  messages: 64 * 1024,
  questionnaires: 6 * 1024,
  priorAutoApply: 8 * 1024,
  deepSeekSettings: 2 * 1024,
} as const;

export async function buildCandidateCrmAiContext(browser: BrowserHost, store: CandidateCrmStore, identity: ContextIdentity, runtimeStore?: RuntimeSessionStore, assertLease?: () => Promise<void>) {
  const requestedEvidence = identity.sourceMessageId
    ? [`${identity.accountSpaceId}:message:${identity.chatId}:${identity.sourceMessageId}`, ...(identity.evidenceRefs ?? [])]
    : identity.evidenceRefs;
  const initial = await readContextEntities(browser, store, identity.accountSpaceId, identity.chatId, requestedEvidence);
  const conversation = initial.conversations.find((entity) => entity.accountSpaceId === identity.accountSpaceId && entity.payload.chatId === identity.chatId);
  const vacancyId = optionalText(conversation?.payload.vacancyId);
  const negotiationTopicId = optionalText(conversation?.payload.negotiationTopicId);
  const negotiation = initial.negotiations.find((entity) => entity.accountSpaceId === identity.accountSpaceId && (entity.payload.negotiationTopicId === negotiationTopicId || entity.payload.vacancyId === vacancyId));
  const negotiationEmployerId = optionalText(negotiation?.payload.employerId);
  const evaluation = initial.vacancyEvaluations.find((entity) => entity.accountSpaceId === identity.accountSpaceId && entity.payload.vacancyId === vacancyId);
  const rememberedVacancy = objectOrNull(evaluation?.payload.vacancySnapshot);

  // One HH Account Space has one page-agent execution lane. Read these serially so
  // the richer context cannot make its own employer request lose to the vacancy request.
  const vacancy = vacancyId ? await ensureVacancy(browser, store, identity, vacancyId, negotiation?.payload, initial.vacancyDetails, assertLease) ?? rememberedVacancy : null;
  const employerId = negotiationEmployerId ?? optionalText(vacancy?.employerId);
  const company = employerId ? await ensureEmployer(browser, store, identity, employerId, initial.employerDetails, assertLease) : null;
  const { runtimeProfile, deepSeekSettings } = await readRuntimeCandidateContext(runtimeStore);
  const messages = selectContextMessages(initial.messages
    .filter((entity) => entity.accountSpaceId === identity.accountSpaceId && entity.payload.chatId === identity.chatId)
    .sort(byCreatedAt), identity)
    .map((entity) => ({
      messageId: entity.payload.messageId,
      actor: entity.payload.actorKind,
      actorName: aiActorName(entity.payload.actorKind),
      automationKind: entity.payload.automationKind,
      createdAt: entity.payload.createdAt,
      text: optionalText(entity.payload.text)?.slice(0, 4_000) ?? "",
      resourceKinds: aiResourceKinds(entity.payload.resourceIds, entity.payload.structuredResources),
    }));
  const candidate = candidateKnowledge(initial, runtimeProfile);
  const candidateEvidence = buildCandidateEvidence(candidate);
  const vacancyContext = vacancy ?? negotiation?.payload ?? null;
  const companyContext = company ?? (employerId || negotiation?.payload.employerName ? { employerId, name: optionalText(negotiation?.payload.employerName), descriptionText: null, detailsText: null, siteUrl: null } : null);
  const questionnaireContext = initial.questionnaires.filter((entity) => entity.payload.chatId === identity.chatId).slice(0, 20).map((entity) => ({ formTitle: entity.payload.formTitle, status: entity.payload.status, submittedAt: entity.payload.submittedAt }));
  const priorAutoApply = evaluation ? {
      route: evaluation.payload.route,
      fitCapsule: evaluation.payload.fitCapsule,
      selectedResumeId: evaluation.payload.selectedResumeId,
      terminalKind: evaluation.payload.terminalKind,
      coverLetterText: optionalText(evaluation.payload.coverLetterText)?.slice(0, 20_000).trim() || null,
    } : null;
  const context = {
    candidate: fitJsonValue(candidate, CONTEXT_SECTION_BYTES.candidate),
    candidateEvidence,
    candidateContextRevision: stableContextRevision(candidate),
    vacancy: fitJsonValue(vacancyContext, CONTEXT_SECTION_BYTES.vacancy),
    company: fitJsonValue(companyContext, CONTEXT_SECTION_BYTES.company),
    conversation: fitJsonValue(conversation ? conversationForAi(conversation.payload) : null, CONTEXT_SECTION_BYTES.conversation),
    messages: fitJsonValue(messages, CONTEXT_SECTION_BYTES.messages),
    questionnaires: fitJsonValue(questionnaireContext, CONTEXT_SECTION_BYTES.questionnaires),
    priorAutoApply: fitJsonValue(priorAutoApply, CONTEXT_SECTION_BYTES.priorAutoApply),
    deepSeekSettings: fitJsonValue(deepSeekSettings, CONTEXT_SECTION_BYTES.deepSeekSettings),
  };
  if (Buffer.byteLength(JSON.stringify(context), "utf8") > MAX_CONTEXT_BYTES) throw new Error("candidate_crm_context_too_large");
  return context;
}

function aiActorName(value: unknown): string {
  if (value === "candidate") return "Кандидат";
  if (value === "recruiter") return "Рекрутер";
  if (value === "automation") return "Автоматический участник";
  return "Системное сообщение";
}

function aiResourceKinds(resourceIds: unknown, structuredResources: unknown): string[] {
  const kinds = new Set<string>();
  if (resourceIds && typeof resourceIds === "object" && !Array.isArray(resourceIds)) {
    for (const key of Object.keys(resourceIds as Record<string, unknown>)) if (/^[A-Za-z0-9_-]{1,64}$/u.test(key)) kinds.add(key.toLocaleLowerCase("en-US"));
  }
  if (Array.isArray(structuredResources)) for (const resource of structuredResources) {
    if (!resource || typeof resource !== "object" || Array.isArray(resource)) continue;
    const kind = optionalText((resource as Record<string, unknown>).kind);
    if (kind && /^[A-Za-z0-9_-]{1,64}$/u.test(kind)) kinds.add(kind.toLocaleLowerCase("en-US"));
  }
  return [...kinds].slice(0, 20);
}

function conversationForAi(payload: Record<string, unknown>): Record<string, unknown> {
  const keys = ["chatId", "vacancyId", "resumeId", "negotiationTopicId", "conversationType", "applicantState", "initialTopicType", "currentTopicType", "topicSource", "videoInterviewState", "applicantQuestionState", "hasAutomationParticipant"] as const;
  return Object.fromEntries(keys.flatMap((key) => payload[key] === undefined ? [] : [[key, payload[key]]]));
}

export async function readCandidateCrmCandidateContextRevision(
  browser: BrowserHost,
  store: CandidateCrmStore,
  accountSpaceId: string,
  runtimeStore?: RuntimeSessionStore,
): Promise<`sha256:${string}`> {
  const [initial, runtime] = await Promise.all([
    readContextEntities(browser, store, accountSpaceId),
    readRuntimeCandidateContext(runtimeStore),
  ]);
  return stableContextRevision(candidateKnowledge(initial, runtime.runtimeProfile));
}

function selectContextMessages(messages: readonly EntityLike[], identity: ContextIdentity): EntityLike[] {
  const selected = new Map<string, EntityLike>();
  const source = identity.sourceMessageId ? messages.find((message) => message.payload.messageId === identity.sourceMessageId) : undefined;
  if (source) selected.set(source.entityKey, source);
  const evidence = new Set(identity.evidenceRefs ?? []);
  for (const message of messages) {
    if (selected.size >= MAX_CONTEXT_MESSAGES) break;
    if (evidence.has(message.entityKey)) selected.set(message.entityKey, message);
  }
  for (let index = messages.length - 1; index >= 0 && selected.size < MAX_CONTEXT_MESSAGES; index -= 1) {
    const message = messages[index]!;
    selected.set(message.entityKey, message);
  }
  return [...selected.values()].sort(byCreatedAt);
}

function newestCandidateProfile(runtimeProfile: unknown, savedProfile: unknown): unknown {
  return savedProfile ?? runtimeProfile;
}

function candidateKnowledge(initial: Awaited<ReturnType<typeof readContextEntities>>, runtimeProfile: unknown) {
  return {
    configuredProfile: newestCandidateProfile(runtimeProfile, initial.savedProfile),
    hhProfiles: initial.profiles.map((entity) => entity.payload).slice(0, 5),
    hhResumes: initial.resumes.map((entity) => entity.payload).slice(0, 20),
    confirmedQuestionnaireAnswers: confirmedCandidateFactsFromEntities(initial.memories as CandidateCrmEntityInput[]),
  };
}

function buildCandidateEvidence(candidate: ReturnType<typeof candidateKnowledge>): CandidateCrmCandidateEvidence[] {
  const result: CandidateCrmCandidateEvidence[] = [];
  const seen = new Set<string>();
  const add = (evidenceId: string, text: string): void => {
    const normalized = text.replace(/\s+/gu, " ").trim().slice(0, 4_000);
    if (!normalized || seen.has(normalized)) return;
    const item = { evidenceId, text: normalized };
    if (jsonBytes([...result, item]) > CONTEXT_SECTION_BYTES.candidateEvidence) return;
    seen.add(normalized);
    result.push(item);
  };
  const visit = (value: unknown, path: string, depth: number): void => {
    if (result.length >= 160 || depth > 6 || value === null || value === undefined) return;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      const text = `${path}: ${String(value)}`;
      add(`candidate_evidence_${createHash("sha256").update(`${path}\0${String(value)}`).digest("hex").slice(0, 24)}`, text);
      return;
    }
    if (Array.isArray(value)) {
      value.slice(0, 100).forEach((item, index) => visit(item, `${path}[${index}]`, depth + 1));
      return;
    }
    if (typeof value === "object") {
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        if (["updatedAt", "observedAt", "createdAt", "confirmedAt", "sourceTaskId"].includes(key)) continue;
        visit(item, `${path}.${key}`, depth + 1);
      }
    }
  };

  visit(candidate.configuredProfile, "configuredProfile", 0);
  for (const fact of candidate.confirmedQuestionnaireAnswers) add(fact.factId, `${fact.question}: ${fact.answer}`);
  visit(candidate.hhProfiles, "hhProfiles", 0);
  visit(candidate.hhResumes, "hhResumes", 0);
  return result;
}

async function readRuntimeCandidateContext(runtimeStore?: RuntimeSessionStore) {
  if (!runtimeStore) return { runtimeProfile: null as unknown, deepSeekSettings: DEFAULT_DEEPSEEK_SETTINGS };
  const activeSessionId = await runtimeStore.readActiveSessionId();
  const runtime = activeSessionId ? await runtimeStore.readSession(activeSessionId) : undefined;
  return {
    runtimeProfile: runtime?.sessionSnapshot?.candidateProfile ?? null,
    deepSeekSettings: runtime?.sessionSnapshot?.deepSeekSettings ?? DEFAULT_DEEPSEEK_SETTINGS,
  };
}

async function readContextEntities(
  browser: BrowserHost,
  store: CandidateCrmStore,
  accountSpaceId: string,
  chatId?: string,
  evidenceEntityKeys: readonly string[] = [],
) {
  // Production stores have indexed, bounded reads. A few focused tests use a
  // deliberately tiny structural fake, so keep the broad-read fallback only
  // for those fakes instead of forcing test scaffolding to emulate SQLite.
  const optimizedStore = store as CandidateCrmStore & {
    readAiContextEntities?: (spaceId: string, currentChatId: string, evidenceKeys?: readonly string[]) => Promise<EntityLike[]>;
  };
  const readEntities = chatId && typeof optimizedStore.readAiContextEntities === "function"
    ? optimizedStore.readAiContextEntities(accountSpaceId, chatId, evidenceEntityKeys)
    : chatId
      ? store.readEntities(undefined, new Set([accountSpaceId]))
      : Promise.all(
        (["profile", "resume", "candidate_memory"] as const).map((entityType) => store.readEntities(entityType, new Set([accountSpaceId]))),
      ).then((groups) => groups.flat());
  const [allEntities, savedProfile] = await Promise.all([
    readEntities,
    browser.readSavedCandidateProfile().catch(() => null),
  ]);
  const scoped = (allEntities as EntityLike[]).filter((entity) => entity.accountSpaceId === "global" || entity.accountSpaceId === accountSpaceId);
  const entities = (entityType: string) => scoped.filter((entity) => entity.entityType === entityType);
  return {
    profiles: entities("profile"),
    resumes: entities("resume"),
    conversations: entities("conversation"),
    negotiations: entities("negotiation"),
    messages: entities("message"),
    memories: entities("candidate_memory"),
    questionnaires: entities("questionnaire"),
    vacancyDetails: entities("vacancy_detail"),
    vacancyEvaluations: entities("vacancy_evaluation"),
    employerDetails: entities("employer_detail"),
    savedProfile,
  };
}

async function ensureVacancy(browser: BrowserHost, store: CandidateCrmStore, identity: ContextIdentity, vacancyId: string, negotiation: Record<string, unknown> | undefined, cached: EntityLike[], assertLease?: () => Promise<void>): Promise<Record<string, unknown> | null> {
  const spaceId = identity.accountSpaceId;
  const existing = cached.find((entity) => entity.accountSpaceId === spaceId && entity.payload.vacancyId === vacancyId);
  if (existing && fresh(existing.observedAt)) return existing.payload;
  const operationId = `candidate_crm_context_vacancy_${Date.now()}_${randomUUID().slice(0, 8)}`;
  const command: HhScrapeVacancyCommand = {
    commandId: HH_COMMAND_IDS.scrapeVacancy,
    operationId,
    sessionId: "candidate_crm_autopilot",
    correlationId: identity.taskId,
    controlEpoch: identity.controlEpoch,
    vacancy: {
      vacancyId,
      sourceId: "candidate_crm_context",
      sourceAttributionKey: `candidate_crm:${spaceId}:${vacancyId}`,
      url: `https://hh.ru/vacancy/${vacancyId}`,
      title: optionalText(negotiation?.vacancyTitle) ?? undefined,
      company: optionalText(negotiation?.employerName) ?? undefined,
    },
  };
  try {
    const result = await runContextCommand(browser, identity, command.vacancy.url, command, 90_000, assertLease);
    const observation = adapterObservation(result) as HhVacancyObservation;
    if (!observation?.vacancy || observation.vacancy.vacancyId !== vacancyId || !observation.vacancy.descriptionText.trim()) throw new Error("candidate_crm_vacancy_context_unavailable");
    await store.upsertEntities([contextEntity(spaceId, "vacancy_detail", vacancyId, observation.vacancy)]);
    return observation.vacancy as unknown as Record<string, unknown>;
  } catch (error) {
    if (isExecutionInterruption(error)) throw error;
    return existing?.payload ?? null;
  }
}

async function ensureEmployer(browser: BrowserHost, store: CandidateCrmStore, identity: ContextIdentity, employerId: string, cached: EntityLike[], assertLease?: () => Promise<void>): Promise<Record<string, unknown> | null> {
  const spaceId = identity.accountSpaceId;
  const existing = cached.find((entity) => entity.accountSpaceId === spaceId && entity.payload.employerId === employerId);
  if (existing && fresh(existing.observedAt)) return existing.payload;
  const operationId = `candidate_crm_context_employer_${Date.now()}_${randomUUID().slice(0, 8)}`;
  const command: HhCollectCandidateCrmCommand = { commandId: HH_COMMAND_IDS.collectCandidateCrm, operationId, sessionId: "candidate_crm_autopilot", correlationId: identity.taskId, controlEpoch: identity.controlEpoch, surface: "employer", cutoffAt: new Date(0).toISOString(), employerId };
  try {
    const result = await runContextCommand(browser, identity, `https://hh.ru/employer/${employerId}?tab=DESCRIPTION`, command, 90_000, assertLease);
    const observation = adapterObservation(result) as HhCandidateCrmObservation;
    if (observation.surface !== "employer" || observation.employerId !== employerId || ![observation.name, observation.descriptionText, observation.detailsText, observation.siteUrl].some((value) => typeof value === "string" && value.trim())) throw new Error("candidate_crm_employer_context_unavailable");
    const payload = observation as unknown as Record<string, unknown>;
    await store.upsertEntities([contextEntity(spaceId, "employer_detail", employerId, payload)]);
    return payload;
  } catch (error) {
    if (isExecutionInterruption(error)) throw error;
    return existing?.payload ?? null;
  }
}

async function runContextCommand(browser: BrowserHost, identity: ContextIdentity, targetUrl: string, command: HhScrapeVacancyCommand | HhCollectCandidateCrmCommand, timeoutMs: number, assertLease?: () => Promise<void>) {
  const envelope: BridgeJobEnvelope<typeof command> = { bridgeJobId: `hh_electron_${command.operationId}`, sessionId: command.sessionId, correlationId: command.correlationId, commandId: command.commandId, tabId: 0, executionWorld: "isolated", frameMetadata: { tabId: 0, executionWorld: "isolated" }, timeoutMs, controlEpoch: identity.controlEpoch, cancellation: { cancellationKey: identity.taskId }, attempt: 1, diagnostics: { target: "hh", purpose: "candidate_crm_rich_context" }, payload: command, createdAt: new Date().toISOString() };
  await assertLease?.();
  const result = await browser.runVisibleBridge("hh", targetUrl, envelope, identity.accountSpaceId, "hh", "candidate-crm-hh");
  await assertLease?.();
  if (result.status === "cancelled") throw new Error("page_agent_pause_session");
  if (result.status !== "succeeded") throw new Error("candidate_crm_context_page_agent_failed");
  return result;
}

function isExecutionInterruption(error: unknown): boolean {
  const code = error instanceof Error ? error.message : "";
  return code === "browser_execution_busy" || /^page_agent_(?:pause_session|restart_session|disposed)$/u.test(code);
}

function adapterObservation(result: { adapterCommandResult?: unknown }): unknown {
  const adapter = result.adapterCommandResult as { kind?: unknown; observation?: unknown } | undefined;
  if (adapter?.kind !== "success") throw new Error("candidate_crm_context_page_agent_failed");
  return adapter.observation;
}

function contextEntity(spaceId: string, entityType: "vacancy_detail" | "employer_detail", id: string, payload: Record<string, unknown>): CandidateCrmEntityInput {
  const observedAt = new Date().toISOString();
  return { entityKey: `${spaceId}:${entityType}:${id}`, entityType, accountSpaceId: spaceId, observedAt, payload };
}

function fresh(observedAt: string): boolean { return Date.now() - Date.parse(observedAt) < CONTEXT_TTL_MS; }
function byCreatedAt(left: EntityLike, right: EntityLike): number { return Date.parse(String(left.payload.createdAt ?? left.observedAt)) - Date.parse(String(right.payload.createdAt ?? right.observedAt)); }
function optionalText(value: unknown): string | null { return typeof value === "string" && value.length <= 100_000 ? value : null; }
function objectOrNull(value: unknown): Record<string, unknown> | null { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null; }

function fitJsonValue<T>(value: T, maxBytes: number): T {
  if (jsonBytes(value) <= maxBytes) return value;
  if (typeof value === "string") return truncateJsonString(value, maxBytes) as T;
  if (Array.isArray(value)) {
    const result: unknown[] = [];
    for (let index = 0; index < value.length; index += 1) {
      const remainingItems = value.length - index;
      const remainingBytes = maxBytes - jsonBytes(result) - 1;
      if (remainingBytes <= 4) break;
      const item = fitJsonValue(value[index], Math.max(4, Math.floor(remainingBytes / remainingItems)));
      const candidate = [...result, item];
      if (jsonBytes(candidate) > maxBytes) break;
      result.push(item);
    }
    return result as T;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    const result: Record<string, unknown> = {};
    for (let index = 0; index < entries.length; index += 1) {
      const [key, itemValue] = entries[index]!;
      const remainingItems = entries.length - index;
      const remainingBytes = maxBytes - jsonBytes(result) - Buffer.byteLength(JSON.stringify(key), "utf8") - 2;
      if (remainingBytes <= 4) break;
      const item = fitJsonValue(itemValue, Math.max(4, Math.floor(remainingBytes / remainingItems)));
      const candidate = { ...result, [key]: item };
      if (jsonBytes(candidate) > maxBytes) break;
      result[key] = item;
    }
    return result as T;
  }
  return value;
}

function truncateJsonString(value: string, maxBytes: number): string {
  let low = 0;
  let high = value.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const candidate = safePrefix(value, middle);
    if (jsonBytes(candidate) <= maxBytes) low = middle;
    else high = middle - 1;
  }
  return safePrefix(value, low);
}

function safePrefix(value: string, length: number): string {
  const end = length > 0 && /[\uD800-\uDBFF]/u.test(value[length - 1] ?? "") ? length - 1 : length;
  return value.slice(0, end);
}

function stableContextRevision(value: unknown): `sha256:${string}` {
  return `sha256:${createHash("sha256").update(canonicalJson(withoutVolatileMetadata(value))).digest("hex")}`;
}

function withoutVolatileMetadata(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutVolatileMetadata);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([key]) => key !== "updatedAt" && key !== "observedAt" && key !== "createdAt" && key !== "sourceTaskId")
    .map(([key, item]) => [key, withoutVolatileMetadata(item)]));
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value) ?? "null", "utf8");
}
