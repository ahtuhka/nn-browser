import { stableHash } from "../../prompts/stableHash";
import {
  sanitizeStage1Diagnostics,
  sanitizeStage1FactsBlock,
  sanitizeStage1FitDetailBlock,
  sanitizeStage1PayBlock,
  sanitizeStage1Route,
} from "../ai/stage1StructuredData";
import { sanitizeFitContractStage1Detail } from "../fit-contract/FitContract";
import { classifyCandidateCrmReplyAutonomyDisposition } from "./classifyCandidateCrmAutopilotRisk";
import type {
  CandidateCrmActivityEvent,
  CandidateCrmActionKind,
  CandidateCrmCandidateGraph,
  CandidateCrmCompany,
  CandidateCrmCompanyInterest,
  CandidateCrmConversationMode,
  CandidateCrmConversationProjection,
  CandidateCrmHiringStage,
  CandidateCrmOpportunity,
  CandidateCrmRequiredAction,
  CandidateCrmSnapshot,
  CandidateCrmSourceCompleteness,
  CandidateCrmSourceOutcome,
  CandidateCrmVacancyEvaluation,
  CandidateCrmWaitingParty,
} from "./CandidateCrmSnapshot";

export type CandidateCrmSourceEntity = {
  entityKey: string;
  entityType: "profile" | "resume" | "resume_metric_snapshot" | "negotiation" | "resume_view" | "chat_summary" | "conversation" | "message" | "conversation_autopilot" | "opportunity_autopilot" | "questionnaire" | "vacancy_evaluation" | "employer_detail" | "company_intelligence";
  accountSpaceId: string;
  observedAt: string;
  payload: Record<string, unknown>;
};

export type CandidateCrmVacancyEvaluationRollup = {
  total: number;
  companies: readonly {
    sample: CandidateCrmSourceEntity;
    count: number;
    lastEvaluatedAt: string;
  }[];
};

type EvaluationCompanyAggregate = {
  evaluation: CandidateCrmVacancyEvaluation;
  count: number;
  lastEvaluatedAt: string;
  evidenceRefs: string[];
};

export type CandidateCrmConversationTriageCapsule = {
  schemaVersion: 1;
  subjectRef: string;
  company: { employerId: string | null; name: string | null };
  vacancy: { vacancyId: string | null; title: string | null };
  stage: { canonical: CandidateCrmHiringStage; providerState: string | null };
  engagement: CandidateCrmOpportunity["engagement"];
  conversation: {
    mode: CandidateCrmConversationMode;
    waitingParty: CandidateCrmWaitingParty;
    recentMessages: Array<{ ref: string; actor: "candidate" | "recruiter" | "automation"; createdAt: string; text: string; resourceIds: Record<string, string[]> }>;
  };
  structuredActions: Array<{ kind: CandidateCrmActionKind; evidenceRefs: string[] }>;
  changesSincePreviousAnalysis: string[];
  evidenceRefs: string[];
  inputHash: string;
};

const LOOKBACK_MS = 14 * 86_400_000;
const MAX_RECRUITER_PROMISE_DAYS = 730;
const TERMINAL_STAGES = new Set<CandidateCrmHiringStage>(["hired", "rejected", "archived", "withdrawn"]);
const SETTLED_VACANCY_TERMINALS = new Set(["route_bad", "route_meh_excluded", "sent_confirmed", "sent_confirmed_without_letter", "already_applied"]);
const INTEREST_RANK: Record<CandidateCrmCompanyInterest, number> = { no_signal: 0, observing: 1, active_process: 2, live_interest: 3 };
type CompanyIdentityIndex = ReadonlyMap<string, string>;
type ConversationIndex = {
  byTopic: ReadonlyMap<string, CandidateCrmSourceEntity>;
  byChat: ReadonlyMap<string, CandidateCrmSourceEntity>;
  byVacancy: ReadonlyMap<string, CandidateCrmSourceEntity>;
};
type QuestionnaireCompletionIndex = ReadonlyMap<string, ReadonlyMap<string, { submitted: number; outstanding: number }>>;

export function projectCandidateCrm(
  entities: readonly CandidateCrmSourceEntity[],
  sourceUpdatedAt: string,
  now = new Date().toISOString(),
  sourceState?: { completeness: CandidateCrmSourceCompleteness; errors: readonly string[]; lastCollectionAt: string | null; sourceOutcomes?: readonly CandidateCrmSourceOutcome[] },
  evaluationRollup?: CandidateCrmVacancyEvaluationRollup,
  options?: { includeActivityEvents?: boolean },
): CandidateCrmSnapshot {
  const cutoffMs = Date.parse(now) - LOOKBACK_MS;
  const candidate = projectCandidateGraph(entities);
  const companyIdentity = buildCompanyIdentityIndex([...entities, ...(evaluationRollup?.companies.map((company) => company.sample) ?? [])]);
  const negotiations = entities.filter((entity) => entity.entityType === "negotiation");
  const conversations = entities.filter((entity) => entity.entityType === "conversation" && entity.payload.activeOnProvider !== false);
  const conversationIndex = indexConversations(conversations);
  const summaries = new Map(entities.filter((entity) => entity.entityType === "chat_summary" && entity.payload.activeOnProvider !== false).map((entity) => [`${entity.accountSpaceId}:${string(entity.payload.chatId)}`, entity]));
  const messagesByChat = groupMessages(entities, new Set([
    ...conversations.flatMap((entity) => {
      const chatId = nullableString(entity.payload.chatId);
      return chatId ? [`${entity.accountSpaceId}:${chatId}`] : [];
    }),
    ...summaries.keys(),
  ]));
  const autopilotByChat = new Map(entities.filter((entity) => entity.entityType === "conversation_autopilot").map((entity) => [`${entity.accountSpaceId}:${string(entity.payload.chatId)}`, entity.payload.enabled !== false]));
  const autopilotByOpportunity = new Map(entities.filter((entity) => entity.entityType === "opportunity_autopilot").map((entity) => [string(entity.payload.opportunityId), entity.payload.enabled !== false]));
  const views = entities.filter((entity) => entity.entityType === "resume_view"
    && entity.payload.retracted !== true
    && Number(object(entity.payload.view).count ?? 0) > 0
    && timestamp(entity.payload.date) >= cutoffMs);
  const questionnaires = entities.filter((entity) => entity.entityType === "questionnaire");
  const questionnaireCompletion = indexQuestionnaireCompletion(questionnaires);
  const employerDetails = entities.filter((entity) => entity.entityType === "employer_detail");
  const companyIntelligence = entities.filter((entity) => entity.entityType === "company_intelligence");
  const allVacancyEvaluations = entities.filter((entity) => entity.entityType === "vacancy_evaluation").map(projectVacancyEvaluation).sort((left, right) => compareTimestamp(right.evaluatedAt, left.evaluatedAt) || left.evaluationId.localeCompare(right.evaluationId));
  const vacancyEvaluations = allVacancyEvaluations.slice(0, 250);
  const evaluationCompanies = evaluationRollup
    ? evaluationRollup.companies.map((company): EvaluationCompanyAggregate => {
      const evaluation = projectVacancyEvaluation(company.sample);
      return { evaluation, count: company.count, lastEvaluatedAt: company.lastEvaluatedAt, evidenceRefs: unique([company.sample.entityKey, ...evaluation.evidenceRefs]) };
    })
    : aggregateEvaluationCompanies(allVacancyEvaluations, companyIdentity);
  const matchedChats = new Set<string>();
  const opportunities = negotiations.map((negotiation) => {
    const negotiationChatId = nullableString(negotiation.payload.chatId);
    const negotiationTopicId = nullableString(negotiation.payload.negotiationTopicId);
    const vacancyId = nullableString(negotiation.payload.vacancyId);
    const conversation = (negotiationTopicId ? conversationIndex.byTopic.get(scopedKey(negotiation.accountSpaceId, negotiationTopicId)) : undefined)
      ?? (negotiationChatId ? conversationIndex.byChat.get(scopedKey(negotiation.accountSpaceId, negotiationChatId)) : undefined)
      ?? (vacancyId ? conversationIndex.byVacancy.get(scopedKey(negotiation.accountSpaceId, vacancyId)) : undefined);
    const chatId = nullableString(conversation?.payload.chatId) ?? negotiationChatId;
    if (chatId) matchedChats.add(`${negotiation.accountSpaceId}:${chatId}`);
    return buildOpportunity(negotiation, conversation, summaries.get(`${negotiation.accountSpaceId}:${chatId ?? ""}`), chatId ? messagesByChat.get(`${negotiation.accountSpaceId}:${chatId}`) ?? [] : [], questionnaireCompletion, now);
  });
  for (const conversation of conversations) {
    const chatId = nullableString(conversation.payload.chatId);
    if (!chatId || matchedChats.has(`${conversation.accountSpaceId}:${chatId}`)) continue;
    opportunities.push(buildOpportunity(undefined, conversation, summaries.get(`${conversation.accountSpaceId}:${chatId}`), messagesByChat.get(`${conversation.accountSpaceId}:${chatId}`) ?? [], questionnaireCompletion, now));
  }
  for (const opportunity of opportunities) opportunity.autopilotEnabled = autopilotByOpportunity.get(opportunity.opportunityId) ?? true;
  opportunities.sort((left, right) => Number(left.isTerminal) - Number(right.isTerminal) || compareTimestamp(right.lastActivityAt, left.lastActivityAt) || left.opportunityId.localeCompare(right.opportunityId));

  const conversationProjections = opportunities.flatMap((opportunity) => {
    if (!opportunity.chatId) return [];
    // A negotiation can name a chat before its detail has ever been collected.
    // Do not advertise a conversation that readConversationDetail cannot open;
    // the opportunity and its index summary remain visible.
    if (!conversationIndex.byChat.has(scopedKey(opportunity.accountSpaceId, opportunity.chatId))) return [];
    const messages = messagesByChat.get(`${opportunity.accountSpaceId}:${opportunity.chatId}`) ?? [];
    const summary = summaries.get(`${opportunity.accountSpaceId}:${opportunity.chatId}`);
    return [conversationProjection(opportunity, messages, summary, opportunity.autopilotEnabled && (autopilotByChat.get(`${opportunity.accountSpaceId}:${opportunity.chatId}`) ?? true))];
  });
  const actions = sortCandidateCrmActions(opportunities.flatMap(actionFromOpportunity), now);
  const companies = buildCompanies(opportunities, views, actions, employerDetails, companyIntelligence, evaluationCompanies, companyIdentity);
  const activityEvents = options?.includeActivityEvents === false ? undefined : projectActivityEvents(entities, opportunities, companyIdentity);
  const sourceMs = Date.parse(sourceUpdatedAt);
  const ageMs = Date.parse(now) - sourceMs;
  return {
    schemaVersion: 1,
    generatedAt: now,
    sourceUpdatedAt,
    lastCollectionAt: sourceState?.lastCollectionAt ?? (sourceMs > 0 ? sourceUpdatedAt : null),
    sourceCompleteness: sourceState?.completeness ?? (sourceMs > 0 ? "complete" : "empty"),
    sourceErrors: [...new Set(sourceState?.errors ?? [])].slice(0, 20),
    sourceOutcomes: sourceState?.sourceOutcomes ? [...sourceState.sourceOutcomes] : [],
    lookbackDays: 14,
    freshness: !Number.isFinite(sourceMs) || sourceMs <= 0 ? "empty" : ageMs <= 30 * 60_000 ? "fresh" : "stale",
    totals: {
      opportunities: opportunities.length,
      activeOpportunities: opportunities.filter((opportunity) => !opportunity.isTerminal).length,
      companies: companies.length,
      conversations: conversationProjections.length,
      openActions: actions.length,
      unreadMessages: opportunities.reduce((total, opportunity) => total + opportunity.engagement.unreadMessages, 0),
      evaluatedVacancies: evaluationRollup?.total ?? allVacancyEvaluations.length,
    },
    candidate,
    opportunities,
    companies,
    conversations: conversationProjections,
    actions,
    vacancyEvaluations,
    ...(activityEvents ? { activityEvents } : {}),
  };
}

export function candidateCrmProjectionValidUntil(
  entities: readonly CandidateCrmSourceEntity[],
  sourceUpdatedAt: string,
  now: string,
): number {
  const nowMs = Date.parse(now);
  if (!Number.isFinite(nowMs)) return nowMs;
  const nextLocalMidnight = new Date(nowMs);
  nextLocalMidnight.setHours(24, 0, 0, 0);
  const transitions = [nextLocalMidnight.getTime()];
  const sourceMs = Date.parse(sourceUpdatedAt);
  const freshnessTransition = sourceMs + 30 * 60_000 + 1;
  if (Number.isFinite(freshnessTransition) && freshnessTransition > nowMs) transitions.push(freshnessTransition);
  for (const entity of entities) {
    if (entity.entityType !== "resume_view" || entity.payload.retracted === true || Number(object(entity.payload.view).count ?? 0) <= 0) continue;
    const expiry = timestamp(entity.payload.date) + LOOKBACK_MS + 1;
    if (Number.isFinite(expiry) && expiry > nowMs) transitions.push(expiry);
  }
  const chatKeys = new Set(entities.flatMap((entity) => {
    const chatId = entity.entityType === "message" ? nullableString(entity.payload.chatId) : null;
    return chatId ? [`${entity.accountSpaceId}:${chatId}`] : [];
  }));
  for (const messages of groupMessages(entities, chatKeys).values()) {
    const deadline = Date.parse(followUpDeadline(messages) ?? "");
    if (Number.isFinite(deadline) && deadline > nowMs) transitions.push(deadline);
  }
  return Math.min(...transitions);
}

export function projectCandidateCrmActivityEvents(
  entities: readonly CandidateCrmSourceEntity[],
  opportunities: readonly CandidateCrmOpportunity[],
): CandidateCrmActivityEvent[] {
  return projectActivityEvents(entities, opportunities, buildCompanyIdentityIndex(entities));
}

function projectCandidateGraph(entities: readonly CandidateCrmSourceEntity[]): CandidateCrmCandidateGraph {
  const resumeNumericIds = new Map<string, { numericId: string; evidenceRef: string }>();
  for (const conversation of entities.filter((entity) => entity.entityType === "conversation")) {
    const mapping = object(conversation.payload.resumeHashById);
    for (const [numericId, candidate] of Object.entries(mapping)) {
      const resumeHash = boundedNullableString(candidate, 200);
      if (!resumeHash || !/^\d{1,160}$/u.test(numericId)) continue;
      const key = scopedKey(conversation.accountSpaceId, resumeHash);
      if (!resumeNumericIds.has(key)) resumeNumericIds.set(key, { numericId, evidenceRef: conversation.entityKey });
    }
  }
  const resumeMetrics = new Map<string, Map<string, CandidateResumeMetricState>>();
  for (const resume of entities.filter((entity) => entity.entityType === "resume")) {
    const resumeHash = boundedNullableString(resume.payload.resumeHash, 200);
    if (!resumeHash || !Array.isArray(resume.payload.metrics)) continue;
    const key = scopedKey(resume.accountSpaceId, resumeHash);
    const byWindow = resumeMetrics.get(key) ?? new Map();
    for (const candidate of resume.payload.metrics) mergeCandidateResumeMetric(byWindow, candidate, resume.observedAt, resume.entityKey);
    resumeMetrics.set(key, byWindow);
  }
  for (const snapshot of entities.filter((entity) => entity.entityType === "resume_metric_snapshot")) {
    const resumeHash = boundedNullableString(snapshot.payload.resumeHash, 200);
    if (!resumeHash) continue;
    const capturedAt = nullableString(snapshot.payload.capturedAt) ?? snapshot.observedAt;
    // Schema v1 existed in three wire shapes during migration. Reading the flat
    // shape keeps old encrypted history useful without rewriting it.
    const candidates = [snapshot.payload.metric, snapshot.payload, ...(Array.isArray(snapshot.payload.metrics) ? snapshot.payload.metrics : [])];
    const key = scopedKey(snapshot.accountSpaceId, resumeHash);
    const byWindow = resumeMetrics.get(key) ?? new Map();
    for (const candidate of candidates) mergeCandidateResumeMetric(byWindow, candidate, capturedAt, snapshot.entityKey);
    resumeMetrics.set(key, byWindow);
  }
  const profiles = entities.filter((entity) => entity.entityType === "profile").map((entity) => {
    const payload = entity.payload;
    return {
      accountSpaceId: entity.accountSpaceId,
      observedAt: entity.observedAt,
      name: boundedNullableString(payload.name, 1_000),
      avatarUrl: boundedNullableString(payload.avatarUrl, 4_000),
      canChangeAvatar: payload.canChangeAvatar === true,
      jobSearchStatus: boundedNullableString(payload.jobSearchStatus, 1_000),
      responseActivityText: boundedNullableString(payload.responseActivityText, 2_000),
      responseStreakCount: nonnegativeNumber(payload.responseStreakCount),
      residenceText: boundedNullableString(payload.residenceText, 2_000),
      searchAreaText: boundedNullableString(payload.searchAreaText, 2_000),
      contacts: Array.isArray(payload.contacts) ? payload.contacts.flatMap((value) => {
        const contact = object(value);
        const kind = boundedNullableString(contact.kind, 160);
        const contactValue = boundedNullableString(contact.value, 2_000);
        return kind && contactValue ? [{ kind, value: contactValue, href: boundedNullableString(contact.href, 4_000) }] : [];
      }).slice(0, 100) : [],
      experience: textArray(payload.experience).slice(0, 200),
      education: textArray(payload.education).slice(0, 100),
      languages: textArray(payload.languages).slice(0, 100),
      vehicle: textArray(payload.vehicle).slice(0, 50),
      skillsMethods: textArray(payload.skillsMethods).slice(0, 200),
      artifacts: Array.isArray(payload.artifacts) ? payload.artifacts.flatMap((value) => {
        const artifact = object(value);
        const artifactId = boundedNullableString(artifact.artifactId, 160);
        return artifactId ? [{ artifactId, artifactType: boundedNullableString(artifact.artifactType, 160), previewUrl: boundedNullableString(artifact.previewUrl, 4_000), createdAt: nullableString(artifact.createdAt) }] : [];
      }).slice(0, 500) : [],
      evidenceRefs: [entity.entityKey],
    };
  }).sort((left, right) => left.accountSpaceId.localeCompare(right.accountSpaceId));
  const resumes = entities.filter((entity) => entity.entityType === "resume").flatMap((entity) => {
    const payload = entity.payload;
    const providerPresence = payload.providerPresence === "listed" || payload.providerPresence === "absent"
      ? payload.providerPresence
      : payload.activeOnProvider === false ? "absent" : "listed";
    if (providerPresence === "absent") return [];
    const resumeHash = boundedNullableString(payload.resumeHash, 200);
    const title = boundedNullableString(payload.title, 2_000);
    const url = boundedNullableString(payload.url, 4_000);
    if (!resumeHash || !title || !url) return [];
    const mappedNumericId = resumeNumericIds.get(scopedKey(entity.accountSpaceId, resumeHash));
    const metricByWindow = resumeMetrics.get(scopedKey(entity.accountSpaceId, resumeHash)) ?? new Map();
    const metricEvidenceRefs = [...metricByWindow.values()].flatMap((candidate) => Object.values(candidate.evidenceRefByField));
    return [{
      accountSpaceId: entity.accountSpaceId,
      observedAt: entity.observedAt,
      resumeHash,
      numericId: boundedNullableString(payload.numericId, 160) ?? mappedNumericId?.numericId ?? null,
      title,
      url,
      historyUrl: boundedNullableString(payload.historyUrl, 4_000),
      detailParts: textArray(payload.detailParts).slice(0, 50),
      employmentTypes: textArray(payload.employmentTypes).slice(0, 30),
      desiredSalaryAmount: nonnegativeNumber(payload.desiredSalaryAmount),
      desiredSalaryCurrency: boundedNullableString(payload.desiredSalaryCurrency, 30),
      desiredAreaText: boundedNullableString(payload.desiredAreaText, 2_000),
      manualRenewalText: boundedNullableString(payload.upkeepText, 2_000),
      recommendationText: boundedNullableString(payload.recommendationText, 10_000),
      recommendationKind: boundedNullableString(payload.recommendationKind, 160),
      suitableVacancyCount: nonnegativeNumber(payload.suitableVacancyCount),
      hasRecommendations: payload.hasRecommendations === true,
      actionsAvailable: textArray(payload.actionsAvailable).slice(0, 100),
      metrics: [...metricByWindow.values()].map((candidate) => candidate.metric).slice(0, 20),
      evidenceRefs: unique([entity.entityKey, mappedNumericId?.evidenceRef, ...metricEvidenceRefs].filter((value): value is string => Boolean(value))),
    }];
  }).sort((left, right) => left.accountSpaceId.localeCompare(right.accountSpaceId) || left.title.localeCompare(right.title));
  return { profiles, resumes };
}

function projectCandidateResumeMetric(value: unknown): CandidateCrmCandidateGraph["resumes"][number]["metrics"][number] | null {
  const metric = object(value);
  const metricWindow = metric.metricWindow;
  if (metricWindow !== "week" && metricWindow !== "new" && metricWindow !== "all_time" && metricWindow !== "current") return null;
  return {
    metricWindow,
    impressions: nonnegativeNumber(metric.impressions),
    views: nonnegativeNumber(metric.views),
    invitationsPrimary: nonnegativeNumber(metric.invitationsPrimary),
    invitationsSecondary: nonnegativeNumber(metric.invitationsSecondary),
    suitableVacancies: nonnegativeNumber(metric.suitableVacancies),
    rawDisplay: boundedNullableString(metric.rawDisplay, 5_000),
  };
}

const RESUME_METRIC_FIELDS = ["impressions", "views", "invitationsPrimary", "invitationsSecondary", "suitableVacancies", "rawDisplay"] as const;
type ResumeMetricField = typeof RESUME_METRIC_FIELDS[number];
type CandidateResumeMetricState = {
  metric: CandidateCrmCandidateGraph["resumes"][number]["metrics"][number];
  capturedAtByField: Partial<Record<ResumeMetricField, string>>;
  evidenceRefByField: Partial<Record<ResumeMetricField, string>>;
};

function mergeCandidateResumeMetric(byWindow: Map<string, CandidateResumeMetricState>, value: unknown, capturedAt: string, evidenceRef: string): void {
  const source = object(value);
  const metric = projectCandidateResumeMetric(source);
  if (!metric) return;
  const rawPresence = source.fieldPresence;
  const hasPresence = Boolean(rawPresence && typeof rawPresence === "object" && !Array.isArray(rawPresence));
  const presence = hasPresence ? rawPresence as Record<string, unknown> : {};
  const current = byWindow.get(metric.metricWindow) ?? {
    metric: { metricWindow: metric.metricWindow, impressions: null, views: null, invitationsPrimary: null, invitationsSecondary: null, suitableVacancies: null, rawDisplay: null },
    capturedAtByField: {},
    evidenceRefByField: {},
  };
  for (const field of RESUME_METRIC_FIELDS) {
    const observed = hasPresence ? presence[field] === true : metric[field] !== null;
    const previousAt = current.capturedAtByField[field];
    if (!observed || previousAt !== undefined && compareTimestamp(capturedAt, previousAt) < 0) continue;
    Object.assign(current.metric, { [field]: metric[field] });
    current.capturedAtByField[field] = capturedAt;
    current.evidenceRefByField[field] = evidenceRef;
  }
  byWindow.set(metric.metricWindow, current);
}

export function isCandidateCrmTerminalOpportunitySource(primary: Record<string, unknown>, conversation?: Record<string, unknown>): boolean {
  return TERMINAL_STAGES.has(stage(primary, conversation, []));
}

export function isCandidateCrmOfferReviewSource(primary: Record<string, unknown>, conversation?: Record<string, unknown>): boolean {
  return stage(primary, conversation, []) === "offer";
}

export function candidateCrmOpportunityId(
  accountSpaceId: string,
  identity: { vacancyId: string | null; negotiationTopicId: string | null; chatId: string | null; fallbackKey?: string },
): string {
  const key = identity.vacancyId
    ? `vacancy-${identity.vacancyId}`
    : identity.negotiationTopicId ?? `chat-${identity.chatId ?? identity.fallbackKey ?? stableHash(JSON.stringify(identity))}`;
  return `${accountSpaceId}:opportunity:${key}`;
}

function buildOpportunity(
  negotiation: CandidateCrmSourceEntity | undefined,
  conversation: CandidateCrmSourceEntity | undefined,
  summary: CandidateCrmSourceEntity | undefined,
  messages: CandidateCrmSourceEntity[],
  questionnaireCompletion: QuestionnaireCompletionIndex,
  now: string,
): CandidateCrmOpportunity {
  const source = negotiation?.payload ?? conversation?.payload ?? {};
  const accountSpaceId = negotiation?.accountSpaceId ?? conversation!.accountSpaceId;
  const negotiationTopicId = nullableString(source.negotiationTopicId) ?? nullableString(conversation?.payload.negotiationTopicId);
  const vacancyId = nullableString(source.vacancyId) ?? nullableString(conversation?.payload.vacancyId);
  const chatId = nullableString(conversation?.payload.chatId) ?? nullableString(source.chatId);
  const resumeId = nullableString(source.resumeId) ?? nullableString(conversation?.payload.resumeId);
  const employerId = nullableString(source.employerId);
  const employerName = nullableString(source.employerName) ?? nullableString(summary?.payload.subtitle);
  const conversationMode = mode(messages);
  const providerStage = stage(source, conversation?.payload, messages);
  const isTerminal = TERMINAL_STAGES.has(providerStage);
  const waitingParty = isTerminal ? "none" : waiting(messages);
  const requiredActionKind = actionKind(providerStage, waitingParty, source, conversation?.payload, messages, questionnaireCompleted(questionnaireCompletion, accountSpaceId, chatId, messages), now);
  const requiredActionDeadline = requiredActionKind === "follow_up" ? followUpDeadline(messages) : null;
  const engagement = {
    resumeViews14d: 0,
    distinctViewDays14d: 0,
    viewedResumeCount14d: 0,
    humanRecruiterMessages: messages.filter((message) => message.payload.actorKind === "recruiter").length,
    candidateMessages: messages.filter((message) => message.payload.actorKind === "candidate").length,
    automationMessages: messages.filter((message) => message.payload.actorKind === "automation").length,
    nonRejectionCompanyMessages: messages.filter(isNonRejectionCompanyMessage).length,
    unreadMessages: positiveInteger(summary?.payload.unreadCount, 0),
  };
  const evidenceRefs = unique([negotiation?.entityKey, conversation?.entityKey, summary?.entityKey, messages.at(-1)?.entityKey].filter((value): value is string => Boolean(value)));
  return {
    opportunityId: candidateCrmOpportunityId(accountSpaceId, { vacancyId, negotiationTopicId, chatId, fallbackKey: stableHash(JSON.stringify(source)) }),
    accountSpaceId,
    negotiationTopicId,
    vacancyId,
    vacancyTitle: nullableString(source.vacancyTitle) ?? (vacancyId ? nullableString(summary?.payload.title) : null),
    employerId,
    employerName,
    chatId,
    resumeId,
    hiringStage: providerStage,
    providerState: nullableString(source.providerState) ?? nullableString(conversation?.payload.applicantState),
    providerSubState: nullableString(source.providerSubState),
    funnelStage: nullableString(source.funnelStage),
    conversationMode,
    waitingParty,
    requiredAction: { kind: requiredActionKind, status: requiredActionKind === "none" ? "none" : "open", deadline: requiredActionDeadline },
    companyInterest: interest(providerStage, messages, []),
    isTerminal,
    autopilotEnabled: true,
    lastActivityAt: latestTimestamp([nullableString(source.activityAt), nullableString(summary?.payload.lastMessageAt), ...messages.map((message) => nullableString(message.payload.createdAt))]),
    engagement,
    evidenceRefs,
  };
}

function groupMessages(entities: readonly CandidateCrmSourceEntity[], activeChatKeys: ReadonlySet<string>): Map<string, CandidateCrmSourceEntity[]> {
  const result = new Map<string, CandidateCrmSourceEntity[]>();
  for (const entity of entities) {
    if (entity.entityType !== "message") continue;
    const chatId = nullableString(entity.payload.chatId);
    if (!chatId) continue;
    const key = `${entity.accountSpaceId}:${chatId}`;
    if (!activeChatKeys.has(key)) continue;
    const bucket = result.get(key) ?? [];
    bucket.push(entity);
    result.set(key, bucket);
  }
  for (const bucket of result.values()) bucket.sort((left, right) => timestamp(left.payload.createdAt) - timestamp(right.payload.createdAt)
    || compareProviderId(string(left.payload.messageId), string(right.payload.messageId))
    || left.entityKey.localeCompare(right.entityKey));
  return result;
}

function indexConversations(conversations: readonly CandidateCrmSourceEntity[]): ConversationIndex {
  const byTopic = new Map<string, CandidateCrmSourceEntity>();
  const byChat = new Map<string, CandidateCrmSourceEntity>();
  const byVacancy = new Map<string, CandidateCrmSourceEntity>();
  for (const conversation of conversations) {
    const addFirst = (index: Map<string, CandidateCrmSourceEntity>, value: string | null) => {
      if (!value) return;
      const key = scopedKey(conversation.accountSpaceId, value);
      if (!index.has(key)) index.set(key, conversation);
    };
    addFirst(byTopic, nullableString(conversation.payload.negotiationTopicId));
    addFirst(byChat, nullableString(conversation.payload.chatId));
    addFirst(byVacancy, nullableString(conversation.payload.vacancyId));
  }
  return { byTopic, byChat, byVacancy };
}

function indexQuestionnaireCompletion(questionnaires: readonly CandidateCrmSourceEntity[]): QuestionnaireCompletionIndex {
  const result = new Map<string, Map<string, { submitted: number; outstanding: number }>>();
  for (const questionnaire of questionnaires) {
    if (questionnaire.payload.status === "dismissed_stale" || questionnaire.payload.status === "dismissed_by_user") continue;
    const chatId = nullableString(questionnaire.payload.chatId);
    const sourceMessageId = nullableString(questionnaire.payload.sourceMessageId);
    if (!chatId || !sourceMessageId) continue;
    const key = scopedKey(questionnaire.accountSpaceId, chatId);
    const sources = result.get(key) ?? new Map<string, { submitted: number; outstanding: number }>();
    const counts = sources.get(sourceMessageId) ?? { submitted: 0, outstanding: 0 };
    if (questionnaire.payload.status === "submitted") counts.submitted += 1;
    else counts.outstanding += 1;
    sources.set(sourceMessageId, counts);
    result.set(key, sources);
  }
  return result;
}

function conversationProjection(opportunity: CandidateCrmOpportunity, messages: CandidateCrmSourceEntity[], summary: CandidateCrmSourceEntity | undefined, autopilotEnabled: boolean): CandidateCrmConversationProjection {
  const human = messages.filter((message) => message.payload.actorKind === "candidate" || message.payload.actorKind === "recruiter");
  const latest = [...messages].reverse().find((message) => actor(message.payload.actorKind) !== null);
  const latestActor = actor(latest?.payload.actorKind);
  const latestAt = nullableString(latest?.payload.createdAt);
  return {
    conversationId: `${opportunity.accountSpaceId}:conversation:${opportunity.chatId}`,
    chatId: opportunity.chatId!,
    opportunityId: opportunity.opportunityId,
    mode: opportunity.conversationMode,
    waitingParty: opportunity.waitingParty,
    unreadCount: positiveInteger(summary?.payload.unreadCount, 0),
    lastMessageAt: latestTimestamp(messages.map((message) => nullableString(message.payload.createdAt))) ?? nullableString(summary?.payload.lastMessageAt),
    lastHumanMessageAt: latestTimestamp(human.map((message) => nullableString(message.payload.createdAt))),
    latestMessage: latest && latestActor && latestAt ? {
      actor: latestActor,
      text: (nullableString(latest.payload.text) ?? "").slice(0, 4_000),
      at: latestAt,
      evidenceRef: latest.entityKey,
    } : null,
    humanRecruiterMessages: opportunity.engagement.humanRecruiterMessages,
    candidateMessages: opportunity.engagement.candidateMessages,
    automationMessages: opportunity.engagement.automationMessages,
    systemMessages: messages.filter((message) => message.payload.actorKind === "system").length,
    autopilotEnabled,
    evidenceRefs: opportunity.evidenceRefs,
  };
}

function projectActivityEvents(
  entities: readonly CandidateCrmSourceEntity[],
  opportunities: readonly CandidateCrmOpportunity[],
  companyIdentity: CompanyIdentityIndex,
): CandidateCrmActivityEvent[] {
  const byVacancy = new Map<string, CandidateCrmOpportunity>();
  const byTopic = new Map<string, CandidateCrmOpportunity>();
  const byChat = new Map<string, CandidateCrmOpportunity>();
  for (const opportunity of opportunities) {
    if (opportunity.vacancyId) byVacancy.set(scopedKey(opportunity.accountSpaceId, opportunity.vacancyId), opportunity);
    if (opportunity.negotiationTopicId) byTopic.set(scopedKey(opportunity.accountSpaceId, opportunity.negotiationTopicId), opportunity);
    if (opportunity.chatId) byChat.set(scopedKey(opportunity.accountSpaceId, opportunity.chatId), opportunity);
  }
  const opportunityFor = (entity: CandidateCrmSourceEntity): CandidateCrmOpportunity | undefined => {
    const vacancyId = nullableString(entity.payload.vacancyId);
    const topicId = nullableString(entity.payload.negotiationTopicId);
    const chatId = nullableString(entity.payload.chatId);
    return (vacancyId ? byVacancy.get(scopedKey(entity.accountSpaceId, vacancyId)) : undefined)
      ?? (topicId ? byTopic.get(scopedKey(entity.accountSpaceId, topicId)) : undefined)
      ?? (chatId ? byChat.get(scopedKey(entity.accountSpaceId, chatId)) : undefined);
  };
  const result: CandidateCrmActivityEvent[] = [];
  const addOpportunityEvent = (
    opportunity: CandidateCrmOpportunity,
    event: Omit<CandidateCrmActivityEvent, "accountSpaceId" | "companyId" | "employerId" | "employerName" | "vacancyId" | "opportunityId" | "chatId">,
  ) => result.push({
    ...event,
    accountSpaceId: opportunity.accountSpaceId,
    companyId: companyKey(opportunity, companyIdentity),
    employerId: opportunity.employerId,
    employerName: opportunity.employerName,
    vacancyId: opportunity.vacancyId,
    opportunityId: opportunity.opportunityId,
    chatId: opportunity.chatId,
  });

  for (const entity of entities) {
    if (entity.entityType === "resume_view") {
      if (entity.payload.retracted === true) continue;
      const occurredAt = nullableString(entity.payload.date);
      const view = object(entity.payload.view);
      const count = positiveInteger(view.count, 0);
      if (!occurredAt || count < 1) continue;
      result.push({
        eventId: entity.entityKey,
        accountSpaceId: entity.accountSpaceId,
        companyId: viewCompanyKey(entity, companyIdentity),
        employerId: nullableString(view.employerId),
        employerName: nullableString(view.employerName),
        vacancyId: null,
        opportunityId: null,
        chatId: null,
        occurredAt,
        kind: "resume_view",
        stage: null,
        text: null,
        count,
      });
      continue;
    }

    const opportunity = opportunityFor(entity);
    if (!opportunity) continue;
    if (entity.entityType === "negotiation") {
      const createdAt = nullableString(entity.payload.createdAt);
      const activityAt = nullableString(entity.payload.activityAt);
      if (createdAt) {
        const companyStarted = /EMPLOYER|INVIT/iu.test(`${string(entity.payload.topicSource)} ${string(entity.payload.initialTopicType)}`);
        addOpportunityEvent(opportunity, {
          eventId: `${entity.entityKey}:created`,
          occurredAt: createdAt,
          kind: companyStarted ? "invitation" : "application",
          stage: null,
          text: null,
          count: null,
        });
      }
      if (activityAt) addOpportunityEvent(opportunity, {
        eventId: `${entity.entityKey}:stage:${opportunity.hiringStage}`,
        occurredAt: activityAt,
        kind: "stage",
        stage: opportunity.hiringStage,
        text: null,
        count: null,
      });
      continue;
    }
    if (entity.entityType !== "message") continue;
    const occurredAt = nullableString(entity.payload.createdAt);
    if (!occurredAt) continue;
    const actorKind = string(entity.payload.actorKind);
    const kind: CandidateCrmActivityEvent["kind"] = actorKind === "candidate"
      ? "candidate_message"
      : actorKind === "recruiter"
        ? "recruiter_message"
        : actorKind === "automation"
          ? "automation_message"
          : "system_message";
    addOpportunityEvent(opportunity, {
      eventId: entity.entityKey,
      occurredAt,
      kind,
      stage: null,
      text: nullableString(entity.payload.text)?.slice(0, 4_000) ?? null,
      count: null,
    });
  }
  return result.sort((left, right) => compareTimestamp(right.occurredAt, left.occurredAt) || left.eventId.localeCompare(right.eventId));
}

function actionFromOpportunity(opportunity: CandidateCrmOpportunity): CandidateCrmRequiredAction[] {
  if (opportunity.requiredAction.kind === "none") return [];
  return [{
    actionId: `${opportunity.opportunityId}:action:${opportunity.requiredAction.kind}`,
    opportunityId: opportunity.opportunityId,
    kind: opportunity.requiredAction.kind,
    status: "open",
    waitingParty: opportunity.waitingParty,
    deadline: opportunity.requiredAction.deadline ?? null,
    confidence: "deterministic",
    evidenceRefs: opportunity.evidenceRefs,
  }];
}

export function sortCandidateCrmActions(actions: readonly CandidateCrmRequiredAction[], now = new Date().toISOString()): CandidateCrmRequiredAction[] {
  const nowMs = Date.parse(now);
  return [...actions].sort((left, right) => {
    const leftMs = left.deadline ? Date.parse(left.deadline) : Number.NaN;
    const rightMs = right.deadline ? Date.parse(right.deadline) : Number.NaN;
    const rank = (value: number) => !Number.isFinite(value) ? 3 : value < nowMs ? 0 : localDay(value) === localDay(nowMs) ? 1 : 2;
    return rank(leftMs) - rank(rightMs)
      || (Number.isFinite(leftMs) && Number.isFinite(rightMs) ? leftMs - rightMs : 0)
      || requiredActionPriority(left.kind) - requiredActionPriority(right.kind)
      || left.actionId.localeCompare(right.actionId);
  });
}

function requiredActionPriority(kind: CandidateCrmRequiredAction["kind"]): number {
  if (kind === "review_offer" || kind === "schedule_interview" || kind === "attend_interview") return 0;
  if (kind === "reply_to_human" || kind === "provide_documents") return 1;
  if (kind === "complete_questionnaire" || kind === "complete_test" || kind === "reply_to_bot") return 2;
  return 3;
}

function localDay(milliseconds: number): string {
  const date = new Date(milliseconds);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function aggregateEvaluationCompanies(evaluations: CandidateCrmVacancyEvaluation[], companyIdentity: CompanyIdentityIndex): EvaluationCompanyAggregate[] {
  const groups = new Map<string, EvaluationCompanyAggregate>();
  for (const evaluation of evaluations) {
    if (!evaluation.employerId && !evaluation.employerName) continue;
    const key = evaluationCompanyKey(evaluation, companyIdentity);
    const previous = groups.get(key);
    groups.set(key, {
      evaluation: previous?.evaluation ?? evaluation,
      count: (previous?.count ?? 0) + 1,
      lastEvaluatedAt: previous && compareTimestamp(previous.lastEvaluatedAt, evaluation.evaluatedAt) >= 0 ? previous.lastEvaluatedAt : evaluation.evaluatedAt,
      evidenceRefs: unique([...(previous?.evidenceRefs ?? []), ...evaluation.evidenceRefs]),
    });
  }
  return [...groups.values()];
}

function buildCompanies(opportunities: CandidateCrmOpportunity[], views: CandidateCrmSourceEntity[], actions: CandidateCrmRequiredAction[], employerDetails: CandidateCrmSourceEntity[], intelligenceEntities: CandidateCrmSourceEntity[], evaluationCompanies: EvaluationCompanyAggregate[], companyIdentity: CompanyIdentityIndex): CandidateCrmCompany[] {
  const opportunityGroups = new Map<string, CandidateCrmOpportunity[]>();
  const viewGroups = new Map<string, CandidateCrmSourceEntity[]>();
  const evaluationGroups = new Map<string, EvaluationCompanyAggregate>();
  const detailGroups = new Map<string, CandidateCrmSourceEntity[]>();
  const intelligenceGroups = new Map<string, CandidateCrmSourceEntity[]>();
  const add = <T>(groups: Map<string, T[]>, key: string, item: T) => {
    const bucket = groups.get(key) ?? [];
    bucket.push(item);
    groups.set(key, bucket);
  };
  for (const opportunity of opportunities) add(opportunityGroups, companyKey(opportunity, companyIdentity), opportunity);
  for (const view of views) add(viewGroups, viewCompanyKey(view, companyIdentity), view);
  for (const aggregate of evaluationCompanies) {
    const evaluation = aggregate.evaluation;
    if (!evaluation.employerId && !evaluation.employerName) continue;
    const key = evaluationCompanyKey(evaluation, companyIdentity);
    const previous = evaluationGroups.get(key);
    evaluationGroups.set(key, previous ? {
      evaluation: previous.evaluation.employerId ? previous.evaluation : aggregate.evaluation,
      count: previous.count + aggregate.count,
      lastEvaluatedAt: compareTimestamp(previous.lastEvaluatedAt, aggregate.lastEvaluatedAt) >= 0 ? previous.lastEvaluatedAt : aggregate.lastEvaluatedAt,
      evidenceRefs: unique([...previous.evidenceRefs, ...aggregate.evidenceRefs]),
    } : aggregate);
  }
  for (const detail of employerDetails) {
    if (!nullableString(detail.payload.employerId) && !nullableString(detail.payload.name)) continue;
    add(detailGroups, rawCompanyKey(detail.accountSpaceId, nullableString(detail.payload.employerId), nullableString(detail.payload.name), detail.entityKey, companyIdentity), detail);
  }
  for (const intelligence of intelligenceEntities) {
    if (!nullableString(intelligence.payload.employerId) && !nullableString(intelligence.payload.employerName)) continue;
    add(intelligenceGroups, rawCompanyKey(intelligence.accountSpaceId, nullableString(intelligence.payload.employerId), nullableString(intelligence.payload.employerName), intelligence.entityKey, companyIdentity), intelligence);
  }
  const actionCountByOpportunity = actions.reduce<Map<string, number>>((counts, action) => counts.set(action.opportunityId, (counts.get(action.opportunityId) ?? 0) + 1), new Map());
  const keys = new Set([...opportunityGroups.keys(), ...viewGroups.keys(), ...evaluationGroups.keys(), ...detailGroups.keys(), ...intelligenceGroups.keys()]);
  return [...keys].map((key): CandidateCrmCompany => {
    const companyOpportunities = opportunityGroups.get(key) ?? [];
    const companyEvaluation = evaluationGroups.get(key);
    const companyViews = viewGroups.get(key) ?? [];
    const sample = companyOpportunities[0];
    const sampleEvaluation = companyEvaluation?.evaluation;
    const sampleViewPayload = object(companyViews[0]?.payload.view);
    const sampleDetail = detailGroups.get(key)?.[0];
    const intelligenceEntity = intelligenceGroups.get(key)?.[0];
    const accountSpaceId = sample?.accountSpaceId ?? sampleEvaluation?.accountSpaceId ?? sampleDetail?.accountSpaceId ?? key.split(":company:")[0]!;
    const employerId = sample?.employerId ?? sampleEvaluation?.employerId ?? nullableString(sampleViewPayload.employerId) ?? nullableString(sampleDetail?.payload.employerId);
    const employerName = sample?.employerName ?? sampleEvaluation?.employerName ?? nullableString(sampleViewPayload.employerName) ?? nullableString(sampleDetail?.payload.name);
    const detail = sampleDetail;
    const companyActionCount = companyOpportunities.reduce((total, opportunity) => total + (actionCountByOpportunity.get(opportunity.opportunityId) ?? 0), 0);
    const active = companyOpportunities.filter((opportunity) => !opportunity.isTerminal);
    const companyInterest = active.length
      ? active.map((opportunity) => opportunity.companyInterest).sort((left, right) => INTEREST_RANK[right] - INTEREST_RANK[left])[0]!
      : companyViews.length ? "observing" : "no_signal";
    const resumeViews14d = companyViews.reduce((total, view) => total + positiveInteger(object(view.payload.view).count, 1), 0);
    const nonRejectionCompanyMessages = companyOpportunities.reduce((total, opportunity) => total + (opportunity.engagement.nonRejectionCompanyMessages ?? 0), 0);
    const level2TriggerReasons = [
      ...(resumeViews14d > 2 ? ["resume_views_over_two" as const] : []),
      ...(nonRejectionCompanyMessages > 0 ? ["non_rejection_company_message" as const] : []),
    ];
    const level3TriggerReasons = companyOpportunities.some((opportunity) => opportunity.hiringStage === "interview" || opportunity.requiredAction.kind === "schedule_interview" || opportunity.requiredAction.kind === "attend_interview")
      ? ["interview_or_call" as const]
      : [];
    const intelligencePayload = object(intelligenceEntity?.payload);
    const level2ErrorCode = nullableString(intelligencePayload.lastSnapshotError);
    const hasLevel2Snapshot = Boolean(nullableString(intelligencePayload.lastSnapshotAt));
    const snapshotHistory = Array.isArray(intelligencePayload.snapshotHistory) ? intelligencePayload.snapshotHistory.map(object) : [];
    const report = companyResearchReport(intelligencePayload.researchReport);
    const researchStatus = intelligencePayload.researchStatus === "running" || intelligencePayload.researchStatus === "ready" || intelligencePayload.researchStatus === "failed"
      ? intelligencePayload.researchStatus
      : "available";
    const currentLevel: 1 | 2 | 3 = report && researchStatus === "ready" ? 3 : hasLevel2Snapshot ? 2 : 1;
    return {
      companyId: key,
      accountSpaceId,
      employerId: employerId ?? null,
      employerName: employerName ?? null,
      employerUrl: nullableString(detail?.payload.url) ?? (employerId ? `https://hh.ru/employer/${encodeURIComponent(employerId)}` : null),
      siteUrl: nullableString(detail?.payload.siteUrl),
      descriptionText: nullableString(detail?.payload.descriptionText) ?? nullableString(detail?.payload.detailsText),
      detailsText: nullableString(detail?.payload.detailsText),
      logoUrl: nullableString(detail?.payload.logoUrl),
      address: nullableString(detail?.payload.address),
      industries: nullableString(detail?.payload.industries),
      category: nullableString(detail?.payload.category),
      rating: nullableString(detail?.payload.rating),
      reviewCount: nullableString(detail?.payload.reviewCount),
      recommendation: nullableString(detail?.payload.recommendation),
      vacancyCount: typeof detail?.payload.vacancyCount === "number" ? detail.payload.vacancyCount : null,
      badges: textArray(detail?.payload.badges).slice(0, 20),
      companyInterest,
      opportunityCount: companyOpportunities.length,
      activeOpportunityCount: active.length,
      evaluatedVacancyCount: companyEvaluation?.count ?? 0,
      resumeViews14d,
      distinctViewDays14d: new Set(companyViews.map((view) => day(nullableString(view.payload.date))).filter(Boolean)).size,
      viewedResumeCount14d: new Set(companyViews.map((view) => nullableString(view.payload.resumeHash)).filter(Boolean)).size,
      humanRecruiterMessages: companyOpportunities.reduce((total, opportunity) => total + opportunity.engagement.humanRecruiterMessages, 0),
      automationMessages: companyOpportunities.reduce((total, opportunity) => total + opportunity.engagement.automationMessages, 0),
      openActionCount: companyActionCount,
      lastActivityAt: latestTimestamp([...companyOpportunities.map((opportunity) => opportunity.lastActivityAt), ...companyViews.map((view) => nullableString(view.payload.date)), companyEvaluation?.lastEvaluatedAt ?? null]),
      representatives: Array.isArray(intelligencePayload.representatives) ? intelligencePayload.representatives.flatMap((value) => {
        const representative = object(value);
        const representativeId = boundedNullableString(representative.representativeId, 128);
        const name = boundedNullableString(representative.name, 200);
        const updatedAt = nullableString(representative.updatedAt);
        return representativeId && name && updatedAt ? [{
          representativeId,
          name,
          role: boundedNullableString(representative.role, 300),
          contacts: boundedNullableString(representative.contacts, 2_000),
          source: "manual" as const,
          updatedAt,
        }] : [];
      }).slice(0, 100) : [],
      intelligence: {
        currentLevel,
        level2: {
          eligible: level2TriggerReasons.length > 0,
          triggerReasons: level2TriggerReasons,
          status: level2ErrorCode ? "failed" : hasLevel2Snapshot ? "ready" : level2TriggerReasons.length ? "pending" : "locked",
          autoWatch: intelligencePayload.autoWatch === true,
          snapshotCount: snapshotHistory.length,
          lastSnapshotAt: nullableString(intelligencePayload.lastSnapshotAt),
          nextAutoRefreshAt: nullableString(intelligencePayload.nextAutoRefreshAt),
          retryAt: nullableString(intelligencePayload.nextSnapshotAttemptAt),
          errorCode: level2ErrorCode,
          lastChangedAt: nullableString(snapshotHistory.at(-1)?.observedAt),
          vacancies: Array.isArray(intelligencePayload.currentVacancies) ? intelligencePayload.currentVacancies.flatMap((value) => {
            const vacancy = object(value);
            const vacancyId = nullableString(vacancy.vacancyId);
            const vacancyUrl = nullableString(vacancy.vacancyUrl);
            return vacancyId && vacancyUrl ? [{
              vacancyId,
              title: boundedNullableString(vacancy.title, 1_000),
              vacancyUrl,
              address: boundedNullableString(vacancy.address, 1_000),
              company: boundedNullableString(vacancy.company, 1_000),
              employerUrl: boundedNullableString(vacancy.employerUrl, 4_000),
              responsibilitySnippet: boundedNullableString(vacancy.responsibilitySnippet, 10_000),
              requirementSnippet: boundedNullableString(vacancy.requirementSnippet, 10_000),
            }] : [];
          }).slice(0, 250) : [],
          vacanciesTruncated: intelligencePayload.currentVacanciesTruncated === true || (Array.isArray(intelligencePayload.currentVacancies) && intelligencePayload.currentVacancies.length > 250),
        },
        level3: {
          eligible: level3TriggerReasons.length > 0,
          triggerReasons: level3TriggerReasons,
          status: researchStatus,
          requiresConfirmation: true,
          requestedAt: nullableString(intelligencePayload.researchRequestedAt),
          completedAt: nullableString(intelligencePayload.researchCompletedAt),
          errorCode: nullableString(intelligencePayload.researchErrorCode),
          report,
        },
      },
      evidenceRefs: unique([...companyOpportunities.flatMap((opportunity) => opportunity.evidenceRefs), ...companyViews.map((view) => view.entityKey), ...(companyEvaluation?.evidenceRefs ?? []), ...(detail ? [detail.entityKey] : []), ...(intelligenceEntity ? [intelligenceEntity.entityKey] : [])]),
    };
  }).sort((left, right) => INTEREST_RANK[right.companyInterest] - INTEREST_RANK[left.companyInterest] || compareTimestamp(right.lastActivityAt, left.lastActivityAt) || left.companyId.localeCompare(right.companyId));
}

function stage(primary: Record<string, unknown>, conversation: Record<string, unknown> | undefined, messages: CandidateCrmSourceEntity[]): CandidateCrmHiringStage {
  const signal = [primary.providerState, primary.providerSubState, primary.funnelStage, primary.state, conversation?.applicantState].filter((value) => typeof value === "string").join(" ").toUpperCase();
  let result: CandidateCrmHiringStage = /REJECT|DISCARD|DECLIN|ОТКАЗ/u.test(signal) ? "rejected" : "applied";
  const latestDisposition = latestExternalTurnDisposition(messages);
  if (!TERMINAL_STAGES.has(result) && latestDisposition?.kind === "no_reply" && latestDisposition.reasonCode === "conversation_closed") result = "rejected";
  if (!TERMINAL_STAGES.has(result) && messages.some((message) => message.payload.actorKind === "recruiter")) result = "human_contact";
  return result;
}

function mode(messages: CandidateCrmSourceEntity[]): CandidateCrmConversationMode {
  if (!messages.length) return "no_dialogue";
  const automationIndex = messages.findIndex((message) => message.payload.actorKind === "automation");
  const recruiterIndex = messages.findIndex((message) => message.payload.actorKind === "recruiter");
  if (automationIndex >= 0 && recruiterIndex > automationIndex) return "bot_to_human_handoff";
  if (recruiterIndex >= 0 && messages.some((message) => message.payload.actorKind === "candidate")) return "human_two_way";
  if (recruiterIndex >= 0) return "human_one_way";
  if (automationIndex >= 0) return "automation_only";
  return messages.some((message) => message.payload.actorKind === "candidate") ? "no_dialogue" : "system_only";
}

function waiting(messages: CandidateCrmSourceEntity[]): CandidateCrmWaitingParty {
  const lastRelevant = [...messages].reverse().find((message) => message.payload.actorKind === "candidate" || message.payload.actorKind === "recruiter" || message.payload.actorKind === "automation");
  if (lastRelevant?.payload.actorKind === "recruiter" || lastRelevant?.payload.actorKind === "automation") {
    const disposition = latestExternalTurnDisposition(messages);
    if (disposition.kind === "no_reply" || disposition.kind === "wait") return "company";
    return "candidate";
  }
  return lastRelevant?.payload.actorKind === "candidate" ? "company" : "none";
}

function latestExternalTurnDisposition(messages: CandidateCrmSourceEntity[]) {
  let endIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.payload.actorKind === "recruiter" || messages[index]?.payload.actorKind === "automation") { endIndex = index; break; }
  }
  if (endIndex < 0) return classifyCandidateCrmReplyAutonomyDisposition("automation", { text: "" });
  let startIndex = 0;
  for (let index = endIndex - 1; index >= 0; index -= 1) {
    if (messages[index]?.payload.actorKind === "candidate") { startIndex = index + 1; break; }
  }
  const turn = messages.slice(startIndex, endIndex + 1).filter((message) => message.payload.actorKind === "recruiter" || message.payload.actorKind === "automation");
  const actor = turn.some((message) => message.payload.actorKind === "recruiter") ? "recruiter" : "automation";
  return classifyCandidateCrmReplyAutonomyDisposition(actor, {
    text: turn.map((message) => nullableString(message.payload.text)?.trim()).filter(Boolean).join("\n\n"),
    structuredResources: turn.flatMap((message) => Array.isArray(message.payload.structuredResources) ? message.payload.structuredResources : message.payload.structuredResources ? [message.payload.structuredResources] : []),
  });
}

function actionKind(
  stageValue: CandidateCrmHiringStage,
  waitingParty: CandidateCrmWaitingParty,
  primary: Record<string, unknown>,
  conversation: Record<string, unknown> | undefined,
  messages: CandidateCrmSourceEntity[],
  completedQuestionnaire: boolean,
  now: string,
): CandidateCrmActionKind {
  if (TERMINAL_STAGES.has(stageValue)) return "none";
  const lastRelevant = [...messages].reverse().find((message) => message.payload.actorKind !== "system");
  const resources = resourceIds(lastRelevant?.payload.resourceIds);
  const structuredSignal = [primary.applicantQuestionState, primary.videoInterviewState, conversation?.applicantQuestionState, conversation?.videoInterviewState, ...textArray(primary.availableTransitions), ...textArray(conversation?.availableTransitions)].filter((value) => typeof value === "string").join(" ").toUpperCase();
  const resourceSignal = `${Object.keys(resources).join(" ")} ${structuredSignal}`.toUpperCase();
  if (/QUESTION|FORM|ANKET/u.test(resourceSignal)) return completedQuestionnaire ? "none" : "complete_questionnaire";
  if (/TEST|ASSESS/u.test(resourceSignal)) return "complete_test";
  if (/INTERVIEW|SCHEDULE|CALENDAR/u.test(resourceSignal)) return "schedule_interview";
  if (stageValue === "offer") return "review_offer";
  if (waitingParty === "candidate" && lastRelevant?.payload.actorKind === "recruiter") return "reply_to_human";
  if (waitingParty === "candidate" && lastRelevant?.payload.actorKind === "automation") return "reply_to_bot";
  if (waitingParty === "company" && followUpDue(messages, now)) return "follow_up";
  return "none";
}

function followUpDue(messages: CandidateCrmSourceEntity[], now: string): boolean {
  const relevant = messages.filter((message) => message.payload.actorKind === "candidate" || message.payload.actorKind === "recruiter" || message.payload.actorKind === "automation");
  const latest = relevant.at(-1);
  if (latest?.payload.actorKind === "recruiter") {
    const recruiterText = (nullableString(latest.payload.text) ?? "").trim();
    const deadline = candidateCrmRecruiterPromiseDeadline(recruiterText, nullableString(latest.payload.createdAt));
    return Boolean(deadline && !recruiterRequestsNoFollowUp(recruiterText) && Date.parse(now) >= Date.parse(deadline));
  }
  if (latest?.payload.actorKind !== "candidate") return false;
  let externalIndex = -1;
  for (let index = relevant.length - 2; index >= 0; index -= 1) {
    const actorKind = relevant[index]?.payload.actorKind;
    if (actorKind === "recruiter" || actorKind === "automation") { externalIndex = index; break; }
  }
  if (externalIndex < 0 || relevant[externalIndex]?.payload.actorKind !== "recruiter") return false;
  const candidateTail = relevant.slice(externalIndex + 1).filter((message) => message.payload.actorKind === "candidate");
  if (candidateTail.length !== 1) return false;
  const candidateText = (nullableString(latest.payload.text) ?? "").trim();
  const recruiterText = (nullableString(relevant[externalIndex]?.payload.text) ?? "").trim();
  if (isCandidateClosure(candidateText) || recruiterRequestsNoFollowUp(recruiterText)) return false;
  const deadline = followUpDeadline(messages);
  const promised = candidateCrmRecruiterPromiseDeadline(recruiterText, nullableString(relevant[externalIndex]?.payload.createdAt));
  if (promised) return Date.parse(now) >= Date.parse(promised);
  if (isCourtesyOnly(candidateText)) return false;
  return Boolean(deadline && Date.parse(now) >= Date.parse(deadline));
}

function followUpDeadline(messages: CandidateCrmSourceEntity[]): string | null {
  const promised = [...messages].reverse().find((message) => message.payload.actorKind === "recruiter");
  const promisedDeadline = candidateCrmRecruiterPromiseDeadline(nullableString(promised?.payload.text) ?? "", nullableString(promised?.payload.createdAt));
  if (promisedDeadline) return promisedDeadline;
  const latestCandidate = [...messages].reverse().find((message) => message.payload.actorKind === "candidate");
  const createdAt = nullableString(latestCandidate?.payload.createdAt);
  if (!createdAt || !Number.isFinite(Date.parse(createdAt))) return null;
  const date = new Date(createdAt);
  let remaining = 3;
  while (remaining > 0) {
    date.setUTCDate(date.getUTCDate() + 1);
    const day = date.getUTCDay();
    if (day !== 0 && day !== 6) remaining -= 1;
  }
  return date.toISOString();
}

function isCourtesyOnly(text: string): boolean {
  return /^(?:(?:спасибо|благодарю)(?:[\s,!]*(?:большое|вам|за[\s]+(?:ответ|информаци\p{L}*|сообщени\p{L}*|обратн\p{L}*[\s]+связ\p{L}*)))*|понял[а]?|ок(?:ей)?|хорошо|принято|thank(?:s| you)(?:[\s,!]*(?:very much|for (?:the )?(?:answer|information|message|update)))*|got it|okay)[\s.!]*$/iu.test(text);
}

function isCandidateClosure(text: string): boolean {
  return /(?:не\s+(?:актуально|интересно|рассматриваю|подходит)|больше\s+не\s+(?:подходит|актуальн|интересн|рассматриваю)|отказываюсь|снимаю\s+кандидатуру|not\s+(?:interested|a\s+fit)|no\s+longer\s+(?:interested|considering)|withdraw(?:ing)?)/iu.test(text);
}

function recruiterRequestsNoFollowUp(text: string): boolean {
  return /(?:если\s+заинтересуемся[^.]{0,80}свяжемся|свяжемся\s+сами|не\s+(?:пишите|отвечайте|дублируйте)|не\s+нужно\s+дублировать|if\s+(?:we(?:'re|\s+are)?\s+)?interested[^.]{0,80}(?:contact|reach\s+out)|do\s+not\s+(?:reply|follow\s+up|duplicate)|please\s+don['’]?t\s+(?:follow\s+up|duplicate))/iu.test(text);
}

export function candidateCrmRecruiterPromiseDeadline(text: string, createdAt: string | null): string | null {
  const baseMs = Date.parse(createdAt ?? "");
  if (!Number.isFinite(baseMs)) return null;
  const relative = /(?:в\s+течение|within)\s+(\d+|одн(?:ого|ой|у)?|двух|тр[её]х|четыр[её]х)\s*(дн(?:я|ей)?|недел(?:и|ь)?|days?|weeks?)/iu.exec(text);
  if (relative) {
    const amount = wordNumber(relative[1]!);
    if (Number.isSafeInteger(amount) && amount > 0) {
      const durationDays = /недел|week/iu.test(relative[2]!) ? amount * 7 : amount;
      if (!Number.isSafeInteger(durationDays) || durationDays > MAX_RECRUITER_PROMISE_DAYS) return null;
      const deadline = new Date(baseMs + durationDays * 24 * 60 * 60_000);
      return Number.isFinite(deadline.getTime()) ? deadline.toISOString() : null;
    }
    return null;
  }
  const absolute = /(?:до|by)\s+(\d{1,2})\s+(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)(?:\s+(\d{4}))?/iu.exec(text);
  const base = new Date(baseMs);
  if (absolute) {
    const month = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"].indexOf(absolute[2]!.toLocaleLowerCase("ru-RU"));
    if (month < 0) return null;
    let year = absolute[3] ? Number(absolute[3]) : base.getUTCFullYear();
    const day = Number(absolute[1]);
    let deadline = exactUtcDeadline(year, month, day);
    if (!deadline) return null;
    if (!absolute[3] && deadline.getTime() < baseMs) deadline = exactUtcDeadline(++year, month, day);
    return deadline?.toISOString() ?? null;
  }
  if (/(?:\bзавтра\b|\btomorrow\b)/iu.test(text)) return endOfUtcDay(new Date(base.getTime() + 24 * 60 * 60_000));
  if (/(?:к\s+концу\s+недели|by\s+(?:the\s+)?end\s+of\s+(?:the\s+)?week)/iu.test(text)) return nextUtcWeekdayEnd(base, 5);
  const weekday = /(?:до|к|by)\s+(понедельника|вторника|среды|четверга|пятницы|субботы|воскресенья|monday|tuesday|wednesday|thursday|friday|saturday|sunday)/iu.exec(text)?.[1]?.toLocaleLowerCase("ru-RU");
  if (!weekday) return null;
  const weekdayIndex = ["воскресенья", "понедельника", "вторника", "среды", "четверга", "пятницы", "субботы"].indexOf(weekday);
  const englishIndex = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].indexOf(weekday);
  return nextUtcWeekdayEnd(base, weekdayIndex >= 0 ? weekdayIndex : englishIndex);
}

function nextUtcWeekdayEnd(base: Date, weekday: number): string | null {
  if (weekday < 0) return null;
  const days = (weekday - base.getUTCDay() + 7) % 7 || 7;
  return endOfUtcDay(new Date(base.getTime() + days * 24 * 60 * 60_000));
}

function exactUtcDeadline(year: number, month: number, day: number): Date | null {
  const value = new Date(Date.UTC(year, month, day, 23, 59, 59, 999));
  return value.getUTCFullYear() === year && value.getUTCMonth() === month && value.getUTCDate() === day ? value : null;
}

function endOfUtcDay(value: Date): string | null {
  if (!Number.isFinite(value.getTime())) return null;
  const deadline = new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate(), 23, 59, 59, 999));
  return Number.isFinite(deadline.getTime()) ? deadline.toISOString() : null;
}

function wordNumber(value: string): number {
  if (/^\d+$/u.test(value)) return Number(value);
  if (/^одн/iu.test(value)) return 1;
  if (/^двух$/iu.test(value)) return 2;
  if (/^тр/iu.test(value)) return 3;
  if (/^четыр/iu.test(value)) return 4;
  return 0;
}

function questionnaireCompleted(questionnaires: QuestionnaireCompletionIndex, accountSpaceId: string, chatId: string | null, messages: CandidateCrmSourceEntity[]): boolean {
  if (!chatId) return false;
  const lastRelevant = [...messages].reverse().find((message) => message.payload.actorKind !== "system");
  const sourceMessageId = nullableString(lastRelevant?.payload.messageId);
  if (!sourceMessageId) return false;
  const completion = questionnaires.get(scopedKey(accountSpaceId, chatId))?.get(sourceMessageId);
  return Boolean(completion && completion.submitted > 0 && completion.outstanding === 0);
}

function projectVacancyEvaluation(entity: CandidateCrmSourceEntity): CandidateCrmVacancyEvaluation {
  const snapshot = object(entity.payload.vacancySnapshot);
  const capsule = object(entity.payload.fitCapsule);
  const route = entity.payload.route;
  const projectedRoute = route === "ROUTE_GOOD" || route === "ROUTE_MEH" || route === "ROUTE_BAD" ? route : null;
  const terminalKind = string(entity.payload.terminalKind);
  const contacts = Array.isArray(snapshot.employerContacts) ? snapshot.employerContacts.flatMap((value) => {
    const contact = object(value);
    const phones = Array.isArray(contact.phones) ? contact.phones.filter((phone): phone is string => typeof phone === "string").slice(0, 20) : [];
    return [{ name: nullableString(contact.name), email: nullableString(contact.email), phones }];
  }).slice(0, 20) : [];
  return {
    evaluationId: entity.entityKey,
    accountSpaceId: entity.accountSpaceId,
    sessionId: string(entity.payload.sessionId),
    vacancyId: string(entity.payload.vacancyId),
    sourceId: boundedNullableString(snapshot.sourceId, 500),
    vacancyObservedAt: nullableString(snapshot.observedAt),
    vacancyTitle: nullableString(snapshot.title),
    employerId: nullableString(snapshot.employerId),
    employerName: nullableString(snapshot.company),
    employerUrl: nullableString(snapshot.employerUrl),
    vacancyUrl: nullableString(snapshot.url) ?? `https://hh.ru/vacancy/${encodeURIComponent(string(entity.payload.vacancyId))}`,
    salary: boundedNullableString(snapshot.salary, 1_000),
    experience: boundedNullableString(snapshot.experience, 1_000),
    employment: boundedNullableString(snapshot.employment, 1_000),
    hiringFormats: boundedNullableString(snapshot.hiringFormats, 2_000),
    schedule: boundedNullableString(snapshot.schedule, 1_000),
    workingHours: boundedNullableString(snapshot.workingHours, 2_000),
    workFormat: boundedNullableString(snapshot.workFormat, 1_000),
    location: boundedNullableString(snapshot.location, 2_000),
    employerRating: boundedNullableString(snapshot.employerRating, 200),
    employerReviewsCount: boundedNullableString(snapshot.employerReviewsCount, 200),
    employerBadges: textArray(snapshot.employerBadges).slice(0, 50),
    route: projectedRoute,
    analysisReusable: entity.payload.analysisReusable === true || projectedRoute !== null,
    workflowSettled: entity.payload.workflowSettled === true || entity.payload.everSettled === true || SETTLED_VACANCY_TERMINALS.has(terminalKind),
    terminalKind,
    reasonCode: string(entity.payload.reasonCode),
    evaluatedAt: nullableString(entity.payload.recordedAt) ?? entity.observedAt,
    employerContacts: contacts,
    directCompanyRepresentativeContacts: boundedNullableString(entity.payload.directCompanyRepresentativeContacts, 10_000)
      ?? boundedNullableString(capsule.directCompanyRepresentativeContacts, 10_000),
    fitCapsule: Object.keys(capsule).length ? {
      role: boundedNullableString(capsule.role, 10_000),
      match: boundedNullableString(capsule.match, 10_000),
      mismatch: boundedNullableString(capsule.mismatch, 10_000),
      salary: boundedNullableString(capsule.salary, 1_000) ?? boundedNullableString(snapshot.salary, 1_000),
      directCompanyRepresentativeContacts: boundedNullableString(capsule.directCompanyRepresentativeContacts, 10_000),
      diagnostic: boundedNullableString(capsule.diagnostic, 10_000),
    } : null,
    pay: sanitizeStage1PayBlock(entity.payload.pay) ?? null,
    facts: sanitizeStage1FactsBlock(entity.payload.facts) ?? null,
    fitDetail: sanitizeStage1FitDetailBlock(entity.payload.fitDetail) ?? null,
    fitContractDetail: sanitizeFitContractStage1Detail(entity.payload.fitContractDetail) ?? null,
    contractRev: typeof entity.payload.contractRev === "number" && Number.isSafeInteger(entity.payload.contractRev) && entity.payload.contractRev > 0 ? entity.payload.contractRev : null,
    derivedRoute: sanitizeStage1Route(entity.payload.derivedRoute) ?? null,
    stage1Diagnostics: sanitizeStage1Diagnostics(entity.payload.stage1Diagnostics) ?? [],
    vacancyTextHash: boundedNullableString(entity.payload.vacancyTextHash, 128),
    evidenceRefs: textArray(entity.payload.evidenceRefs).slice(0, 100),
  };
}

function interest(stageValue: CandidateCrmHiringStage, messages: CandidateCrmSourceEntity[], views: CandidateCrmSourceEntity[]): CandidateCrmCompanyInterest {
  if (TERMINAL_STAGES.has(stageValue)) return views.length ? "observing" : "no_signal";
  if (["human_contact", "interview", "offer", "hired"].includes(stageValue) || messages.some((message) => message.payload.actorKind === "recruiter")) return "live_interest";
  if (stageValue === "screening" || messages.some((message) => message.payload.actorKind === "automation" && message.payload.automationKind === "employer_robot")) return "active_process";
  if (stageValue === "viewed" || views.length) return "observing";
  return "no_signal";
}

function companyKey(opportunity: CandidateCrmOpportunity, companyIdentity: CompanyIdentityIndex): string {
  return rawCompanyKey(opportunity.accountSpaceId, opportunity.employerId, opportunity.employerName, opportunity.opportunityId, companyIdentity);
}

function viewCompanyKey(view: CandidateCrmSourceEntity, companyIdentity: CompanyIdentityIndex): string {
  const payload = object(view.payload.view);
  return rawCompanyKey(view.accountSpaceId, nullableString(payload.employerId), nullableString(payload.employerName), view.entityKey, companyIdentity);
}

function evaluationCompanyKey(evaluation: CandidateCrmVacancyEvaluation, companyIdentity: CompanyIdentityIndex): string {
  return rawCompanyKey(evaluation.accountSpaceId, evaluation.employerId, evaluation.employerName, evaluation.evaluationId, companyIdentity);
}

function rawCompanyKey(accountSpaceId: string, employerId: string | null, employerName: string | null, fallback: string, companyIdentity: CompanyIdentityIndex): string {
  const resolvedEmployerId = employerId ?? companyIdentity.get(companyNameAliasKey(accountSpaceId, employerName));
  return `${accountSpaceId}:company:${resolvedEmployerId ?? stableHash(normalize(employerName) || fallback)}`;
}

function buildCompanyIdentityIndex(entities: readonly CandidateCrmSourceEntity[]): CompanyIdentityIndex {
  const idsByName = new Map<string, Set<string>>();
  const add = (accountSpaceId: string, employerId: string | null, employerName: string | null) => {
    if (!employerId || !normalize(employerName)) return;
    const key = companyNameAliasKey(accountSpaceId, employerName);
    const ids = idsByName.get(key) ?? new Set<string>();
    ids.add(employerId);
    idsByName.set(key, ids);
  };
  for (const entity of entities) {
    if (entity.entityType === "resume_view") {
      const view = object(entity.payload.view);
      add(entity.accountSpaceId, nullableString(view.employerId), nullableString(view.employerName));
    } else if (entity.entityType === "vacancy_evaluation") {
      const vacancy = object(entity.payload.vacancySnapshot);
      add(entity.accountSpaceId, nullableString(vacancy.employerId), nullableString(vacancy.company));
    } else if (entity.entityType === "employer_detail") {
      add(entity.accountSpaceId, nullableString(entity.payload.employerId), nullableString(entity.payload.name));
    } else if (entity.entityType === "company_intelligence") {
      add(entity.accountSpaceId, nullableString(entity.payload.employerId), nullableString(entity.payload.employerName));
    } else if (entity.entityType === "negotiation" || entity.entityType === "conversation") {
      add(entity.accountSpaceId, nullableString(entity.payload.employerId), nullableString(entity.payload.employerName));
    }
  }
  return new Map([...idsByName].flatMap(([key, ids]) => ids.size === 1 ? [[key, [...ids][0]!] as const] : []));
}

function companyNameAliasKey(accountSpaceId: string, employerName: string | null): string {
  return `${accountSpaceId}\0${normalize(employerName)}`;
}

function actor(value: unknown): "candidate" | "recruiter" | "automation" | null {
  return value === "candidate" || value === "recruiter" || value === "automation" ? value : null;
}

function isNonRejectionCompanyMessage(message: CandidateCrmSourceEntity): boolean {
  const actorKind = message.payload.actorKind;
  if (actorKind !== "recruiter" && actorKind !== "automation") return false;
  const disposition = classifyCandidateCrmReplyAutonomyDisposition(actorKind, { text: nullableString(message.payload.text) ?? "" });
  return !(disposition.kind === "no_reply" && disposition.reasonCode === "conversation_closed");
}

function companyResearchReport(value: unknown): CandidateCrmCompany["intelligence"]["level3"]["report"] {
  const report = object(value);
  const generatedAt = nullableString(report.generatedAt);
  const headline = boundedNullableString(report.headline, 500);
  if (!generatedAt || !headline) return null;
  const sources = Array.isArray(report.sources) ? report.sources.flatMap((value) => {
    const source = object(value);
    const title = boundedNullableString(source.title, 500);
    const url = boundedNullableString(source.url, 2_000);
    return title && url ? [{ title, url }] : [];
  }).slice(0, 20) : [];
  return {
    generatedAt,
    headline,
    summary: textArray(report.summary).slice(0, 8),
    strengths: textArray(report.strengths).slice(0, 8),
    risks: textArray(report.risks).slice(0, 8),
    interviewQuestions: textArray(report.interviewQuestions).slice(0, 12),
    sources,
  };
}

function resourceIds(value: unknown): Record<string, string[]> {
  const source = object(value);
  return Object.fromEntries(Object.entries(source).flatMap(([key, entry]) => Array.isArray(entry)
    ? [[key, entry.filter((item): item is string => typeof item === "string").slice(0, 100)]]
    : []));
}

function textArray(value: unknown): string[] { return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []; }

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function string(value: unknown): string { return typeof value === "string" ? value : ""; }
function nullableString(value: unknown): string | null { return typeof value === "string" && value ? value : null; }
function boundedNullableString(value: unknown, max: number): string | null { return typeof value === "string" && value.trim() ? value.slice(0, max) : null; }
function normalize(value: string | null): string { return (value ?? "").toLocaleLowerCase("ru-RU").replace(/\s+/gu, " ").trim(); }
function timestamp(value: unknown): number { const result = typeof value === "string" ? Date.parse(value) : NaN; return Number.isFinite(result) ? result : -Infinity; }
function day(value: string | null): string | null { const time = timestamp(value); return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : null; }
function positiveInteger(value: unknown, fallback: number): number { return Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : fallback; }
function nonnegativeNumber(value: unknown): number | null { return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null; }
function unique(values: string[]): string[] { return [...new Set(values)]; }
function compareTimestamp(left: string | null, right: string | null): number { return timestamp(left) - timestamp(right); }
function latestTimestamp(values: Array<string | null>): string | null {
  let latest: string | null = null;
  let latestMs = -Infinity;
  for (const value of values) {
    const valueMs = timestamp(value);
    if (valueMs > latestMs) {
      latest = value;
      latestMs = valueMs;
    }
  }
  return latest;
}
function scopedKey(accountSpaceId: string, value: string): string { return `${accountSpaceId}\0${value}`; }

function compareProviderId(left: string, right: string): number {
  if (/^\d+$/u.test(left) && /^\d+$/u.test(right)) {
    const leftValue = BigInt(left);
    const rightValue = BigInt(right);
    return leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0;
  }
  return left.localeCompare(right, "en", { numeric: true });
}
