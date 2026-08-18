import { createHash, randomUUID } from "node:crypto";
import type { HhCandidateCrmObservation, HhChatIndexItem, HhEmployerObservation, HhEmployerVacanciesObservation } from "../src/adapters/hh/candidate-crm/HhCandidateCrmObservation";
import { compareHhProviderIds } from "../src/adapters/hh/candidate-crm/collectHhCandidateCrm";
import { HH_COMMAND_IDS } from "../src/adapters/hh/contracts/hhCommandIds";
import type { HhCollectCandidateCrmCommand } from "../src/adapters/hh/contracts/hhCommands";
import type { BridgeJobEnvelope } from "../src/runtime/contracts/BridgeJobEnvelope";
import type { CandidateCrmAutopilotPauseReason, CandidateCrmBackendSnapshot, CandidateCrmCollectionState, CandidateCrmCompanyActivityPage, CandidateCrmCompanyActivityQuery, CandidateCrmCompanyEvaluationPage, CandidateCrmCompanyEvaluationPageQuery, CandidateCrmConversationDetail, CandidateCrmSourceOutcome, CandidateCrmSummaryGeneration, CandidateCrmVacancyEvaluationPage, CandidateCrmVacancyEvaluationPageQuery } from "../src/domain/candidate-crm/CandidateCrmSnapshot";
import { projectCandidateCrm, type CandidateCrmSourceEntity } from "../src/domain/candidate-crm/projectCandidateCrm";
import { projectCandidateCrmAutopilotAgenda } from "../src/domain/candidate-crm/projectCandidateCrmAutopilotAgenda";
import { projectCandidateCrmSituationSummary } from "../src/domain/candidate-crm/projectCandidateCrmSituationSummary";
import { DEFAULT_DEEPSEEK_SETTINGS, type DeepSeekSettings } from "../src/domain/settings/DeepSeekSettings";
import type { RuntimeSessionStore } from "../src/runtime/storage/RuntimeSessionStore";
import type { RuntimeTraceSink } from "../src/runtime/workflow/executeEffect";
import type { CandidateCrmAutopilotConsent, CandidateCrmAutopilotControlCommand, CandidateCrmCompanyRepresentativeMutationInput } from "../src/desktop/contracts";
import type { DesktopCandidateProfileSettings } from "../src/desktop/userSettings";
import { DEFAULT_CANDIDATE_CRM_SITUATION_QUERY, type CandidateCrmFunnelStagePage, type CandidateCrmFunnelStageQuery, type CandidateCrmOpportunityStageEvidenceMutationInput, type CandidateCrmResumeViewTimelinePage, type CandidateCrmResumeViewTimelineQuery, type CandidateCrmSituationAnalytics, type CandidateCrmSituationQuery, type CandidateCrmSituationTimeline, type CandidateCrmSituationTimelineQuery } from "../src/domain/candidate-crm/CandidateCrmSituationAnalytics";
import type { BrowserHost } from "./browserHost";
import { CandidateCrmStore, type CandidateCrmEntityInput, type CandidateCrmEntityType, type CandidateCrmRunProgress, type CandidateCrmRunSummary, type StoredEntity } from "./candidateCrmStore";
import { CandidateCrmSourceOutcomeLedger } from "./candidateCrmSourceOutcomes";
import {
  dismissCandidateCrmQuestionnaire,
  readCandidateCrmAutopilotSnapshot,
  retryCandidateCrmQuestionnaire,
  saveCandidateCrmAutopilotClarifications,
  stopCandidateCrmAutopilot,
  syncCandidateCrmQuestionnaireTasks,
  syncAndRunCandidateCrmAutopilot,
} from "./candidateCrmAutopilot";
import {
  readCandidateCrmReplyTasks,
  resolveCandidateCrmReply,
  retryCandidateCrmReply,
  setCandidateCrmConversationAutopilot,
  setCandidateCrmOpportunityAutopilot,
  syncCandidateCrmReplyTasks,
  syncAndRunCandidateCrmReplyAutopilot,
} from "./candidateCrmReplyAutopilot";
import {
  disarmCandidateCrmAutopilotAfterRestart,
  disarmCandidateCrmAutopilotAfterSystemSuspend,
  candidateCrmAutopilotErrorCode,
  invalidateCandidateCrmAutopilotLeases,
  isCandidateCrmGlobalNetworkError,
  pauseCandidateCrmAutopilotByUser,
  readCandidateCrmAutopilotControl,
  recordCandidateCrmDeepSeekConsent,
  armCandidateCrmAutopilot,
  writeCandidateCrmAutopilotMode,
} from "./candidateCrmAutopilotControl";
import { CANDIDATE_CRM_AUTOPILOT_SESSION_ID } from "./candidateCrmAi";
import { readCandidateCrmActionReceipts } from "./candidateCrmActionReceipt";
import {
  buildCandidateCrmSituationPacket,
  candidateCrmDailySummaryCacheEntity,
  candidateCrmDailySummaryFailureEntity,
  candidateCrmDailySummaryFailureFromCache,
  candidateCrmDailySummaryFromCache,
  candidateCrmDailySummaryTaskId,
  runCandidateCrmDailySummaryAi,
} from "./candidateCrmDailySummary";
import { writeCandidateCrmPersonalArchive } from "./candidateCrmExport";
import { buildCandidateCrmCompanyResearchPacket, runCandidateCrmCompanyResearch } from "./candidateCrmCompanyResearch";
import {
  CandidateCrmSituationStore,
  candidateSituationCompanyKey,
  candidateSituationEvaluationLookupKey,
  candidateSituationResumeKey,
} from "./candidateCrmSituationStore";
import {
  candidateCrmChatVisitReason,
  candidateCrmChatSyncEntityKey,
  candidateCrmChatSyncCheckpointEntity,
  readCandidateCrmChatSyncCheckpoint,
  type CandidateCrmChatVisitReason,
} from "./candidateCrmChatSync";
import {
  buildCandidateCrmSituationAnalysisPacket,
  candidateCrmSituationAnalysisCacheEntity,
  candidateCrmSituationAnalysisFailedForInput,
  candidateCrmSituationAnalysisFailureEntity,
  candidateCrmSituationAnalysisFromCache,
  candidateCrmSituationAnalysisRetryEntity,
  candidateCrmSituationAnalysisTaskId,
  candidateCrmSituationRangeKey,
  runCandidateCrmSituationAnalysis,
} from "./candidateCrmSituationAnalysis";

const PROFILE_URL = "https://hh.ru/applicant/profile/me";
const RESUMES_URL = "https://hh.ru/applicant/my_resumes";
const NEGOTIATIONS_URL = "https://hh.ru/applicant/negotiations";
const CHAT_URL = "https://hh.ru/chat";
const FULL_NEGOTIATION_ROUTES = [
  "?filter=all&state=",
  "?filter=all&state=INVITATION",
  "?filter=all&state=INTERVIEW",
  "?filter=all&state=HIRED",
  "?filter=all&state=AWAITING",
  "?filter=all&state=DISCARD",
  "?filter=archived&state=",
  "?filter=deleted&state=",
] as const;
const LOOKBACK_DAYS = 14;
const ACTIVITY_INTERVAL_MS = 15 * 60_000;
const FULL_INTERVAL_MS = 60 * 60_000;
const INITIAL_DELAY_MS = 60_000;
const BUSY_RETRY_MS = 60_000;
const NETWORK_RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000] as const;
const MAX_INDEX_PAGES = 100;
const MAX_DOCUMENT_PAGES = 50;
const MAX_EMPLOYER_ENRICHMENTS_PER_RUN = 20;
const MAX_CHAT_HISTORY_VISITS_PER_RUN = 50;
const MAX_CHAT_SAFETY_VISITS_PER_RUN = 5;
const CANDIDATE_CRM_WORKER_COUNT = 2;
const CANDIDATE_CRM_CHAT_WORKER_RECYCLE_INTERVAL = 12;
const CANDIDATE_CRM_DEFAULT_OWNER = "candidate-crm-v1";
const CANDIDATE_CRM_WORKER_OWNERS = Array.from({ length: CANDIDATE_CRM_WORKER_COUNT }, (_, index) => `${CANDIDATE_CRM_DEFAULT_OWNER}-worker-${index}`);
const COMPANY_WATCH_INTERVAL_MS = 24 * 60 * 60_000;
const SUMMARY_RETRY_COOLDOWN_MS = 15 * 60_000;
const FULL_ONLY_CRM_SURFACES = new Set<CandidateCrmSourceOutcome["surface"]>(["profile", "resumes", "resume_history", "employer", "employer_vacancies"]);
const ADVISORY_CRM_DIAGNOSTICS = new Set(["chat_resources_incomplete", "chat_resource_snapshots_truncated", "chat_resources_truncated", "employer_vacancies_hidden_by_applicant", "employer_vacancies_empty_state_unproven"]);
const ADVISORY_COMPANY_FAILURES = new Set(["candidate_crm_employer_partial", "candidate_crm_employer_vacancies_partial", "candidate_crm_employer_vacancies_hidden_by_applicant"]);

type CandidateCrmSubjectScope = {
  spaceIds: Set<string>;
  expectedCount: number;
  rosterCount: number;
  unavailableSpaceIds: Set<string>;
  subjectConflict: boolean;
  subjectKeys: Map<string, string>;
};

type CandidateCrmChatCandidate = {
  chat: HhChatIndexItem;
  historyComplete: boolean;
  lastCheckedAt: number;
  reason: Exclude<CandidateCrmChatVisitReason, null>;
};

function accumulateCandidateCrmSubjectScope(
  roster: readonly string[],
  knownSpaceIds: ReadonlySet<string>,
  subjectBySpaceId: ReadonlyMap<string, string>,
): CandidateCrmSubjectScope {
  const unavailableSpaceIds = new Set(roster.filter((spaceId) => !knownSpaceIds.has(spaceId) || !subjectBySpaceId.has(spaceId)));
  const canonicalBySubject = new Map<string, string>();
  for (const spaceId of roster) {
    const subjectKey = subjectBySpaceId.get(spaceId);
    if (subjectKey && !canonicalBySubject.has(subjectKey)) canonicalBySubject.set(subjectKey, spaceId);
  }
  const subjectConflict = canonicalBySubject.size > 1;
  const spaceIds = new Set<string>();
  const subjectKeys = new Map<string, string>();
  if (!subjectConflict) {
    for (const [subjectKey, spaceId] of canonicalBySubject) {
      spaceIds.add(spaceId);
      subjectKeys.set(spaceId, subjectKey);
    }
  }
  return {
    spaceIds,
    expectedCount: canonicalBySubject.size + unavailableSpaceIds.size,
    rosterCount: roster.length,
    unavailableSpaceIds,
    subjectConflict,
    subjectKeys,
  };
}

export type CandidateCrmCoordinator = {
  start(): Promise<void>;
  runNow(reason?: CandidateCrmRunReason, waitForCompletion?: boolean): Promise<void>;
  yieldBrowserLane(): Promise<void>;
  suspend(reason?: "system" | "restart"): Promise<void>;
  resumeAfterSystemSuspend(): Promise<void>;
  snapshot(): Promise<CandidateCrmBackendSnapshot>;
  situation(query: CandidateCrmSituationQuery): Promise<CandidateCrmSituationAnalytics>;
  resumeViewTimeline(query: CandidateCrmResumeViewTimelineQuery): Promise<CandidateCrmResumeViewTimelinePage>;
  situationTimeline(query: CandidateCrmSituationTimelineQuery): Promise<CandidateCrmSituationTimeline>;
  funnelStage(query: CandidateCrmFunnelStageQuery): Promise<CandidateCrmFunnelStagePage>;
  vacancyEvaluationPage(query: CandidateCrmVacancyEvaluationPageQuery): Promise<CandidateCrmVacancyEvaluationPage>;
  companyEvaluationPage(query: CandidateCrmCompanyEvaluationPageQuery): Promise<CandidateCrmCompanyEvaluationPage>;
  companyActivity(query: CandidateCrmCompanyActivityQuery): Promise<CandidateCrmCompanyActivityPage>;
  retrySituationAnalysis(query: CandidateCrmSituationQuery): Promise<CandidateCrmSituationAnalytics>;
  refreshSummary(consent?: CandidateCrmAutopilotConsent): Promise<void>;
  refreshCompany(accountSpaceId: string, employerId: string): Promise<void>;
  setCompanyWatch(accountSpaceId: string, employerId: string, enabled: boolean): Promise<void>;
  researchCompany(accountSpaceId: string, employerId: string, consent: CandidateCrmAutopilotConsent): Promise<void>;
  mutateCompanyRepresentative(input: CandidateCrmCompanyRepresentativeMutationInput): Promise<void>;
  mutateOpportunityStageEvidence(input: CandidateCrmOpportunityStageEvidenceMutationInput): Promise<CandidateCrmSituationAnalytics>;
  exportSnapshot(): Promise<CandidateCrmBackendSnapshot>;
  writePersonalArchive(destination: string, exportedAt?: string, candidateSearchProfile?: DesktopCandidateProfileSettings | null): Promise<void>;
  conversation(conversationId: string): Promise<CandidateCrmConversationDetail>;
  setAutopilot(command: CandidateCrmAutopilotControlCommand): Promise<void>;
  setConversationAutopilot(conversationId: string, enabled: boolean): Promise<void>;
  setOpportunityAutopilot(opportunityId: string, enabled: boolean): Promise<void>;
  answerQuestionnaire(taskId: string, answers: Record<string, string>): Promise<void>;
  dismissQuestionnaire(taskId: string): Promise<void>;
  retryQuestionnaire(taskId: string): Promise<void>;
  resolveReply(taskId: string, action: "approve" | "recheck" | "dismiss", actionHash?: string): Promise<void>;
  removeAccountSpace(spaceId: string, removeBrowserData: () => Promise<void>): Promise<void>;
  recoverAccountSpaceDeletions(removeBrowserData: (spaceId: string) => Promise<void>): Promise<Array<{ spaceId: string; errorCode: string }>>;
  dispose(): void;
  shutdown(): Promise<void>;
};

export type CandidateCrmRunReason = "scheduled" | "resume" | "manual";

type HhAvailabilityReason = Exclude<CandidateCrmCollectionState["blockedReason"], "auto_apply_active">;

function hhScopeAvailability(scope: CandidateCrmSubjectScope): HhAvailabilityReason {
  if (scope.subjectConflict) return "hh_subject_conflict";
  if (scope.rosterCount === 0) return "no_hh_accounts";
  if (scope.spaceIds.size === 0) return "hh_identity_unavailable";
  if (scope.unavailableSpaceIds.size > 0) return "hh_accounts_partial";
  return null;
}

function hardHhBlocker(reason: CandidateCrmCollectionState["blockedReason"]): boolean {
  return reason === "auto_apply_active" || reason === "no_hh_accounts" || reason === "hh_identity_unavailable" || reason === "hh_subject_conflict";
}

function hhScopeError(reason: HhAvailabilityReason): string {
  if (reason === "no_hh_accounts") return "candidate_crm_no_hh_accounts";
  if (reason === "hh_subject_conflict") return "candidate_crm_hh_subject_conflict";
  return "candidate_crm_hh_identity_unavailable";
}

function autopilotPauseReason(reason: CandidateCrmCollectionState["blockedReason"]): CandidateCrmAutopilotPauseReason {
  if (reason === "auto_apply_active" || reason === "no_hh_accounts" || reason === "hh_identity_unavailable" || reason === "hh_subject_conflict") return reason;
  return null;
}

function candidateCrmBackfillScopeHash(subjectKeys: ReadonlyMap<string, string>): string {
  const canonicalScope = [...subjectKeys.entries()].sort(([left], [right]) => left.localeCompare(right));
  return createHash("sha256").update(JSON.stringify(canonicalScope)).digest("hex");
}

function candidateCrmLatestFullAttemptAt(outcomes: readonly CandidateCrmSourceOutcome[]): number {
  let latest = 0;
  for (const outcome of outcomes) {
    if (!FULL_ONLY_CRM_SURFACES.has(outcome.surface)) continue;
    const attemptedAt = Date.parse(outcome.attemptedAt);
    if (Number.isFinite(attemptedAt)) latest = Math.max(latest, attemptedAt);
  }
  return latest;
}

function candidateCrmCompanyMatches(
  company: { employerId: string | null; employerName: string | null },
  item: { employerId: string | null; employerName: string | null },
): boolean {
  if (company.employerId && item.employerId) return company.employerId === item.employerId;
  const normalize = (value: string | null) => (value ?? "").normalize("NFKC").toLocaleLowerCase("ru-RU").replace(/\s+/gu, " ").trim();
  const companyName = normalize(company.employerName);
  return Boolean(companyName && companyName === normalize(item.employerName));
}

export function createCandidateCrmCoordinator(
  browser: BrowserHost,
  store: CandidateCrmStore,
  runtimeStore?: RuntimeSessionStore,
  onError: (error: unknown) => void = () => undefined,
  situationStore?: CandidateCrmSituationStore,
  runtimeTrace?: RuntimeTraceSink,
): CandidateCrmCoordinator {
  const collectionLane: {
    timer: ReturnType<typeof setTimeout> | null;
    inFlight: Promise<void> | null;
    epoch: number;
    nextWakeAt: string | null;
  } = { timer: null, inFlight: null, epoch: 0, nextWakeAt: null };
  let collectionAbort: AbortController | null = null;
  let disposed = false;
  let systemSuspended = false;
  let pendingReason: CandidateCrmRunReason | null = null;
  let retryDelayMs: number | null = null;
  let consecutiveNetworkFailures = 0;
  let consecutivePartialFullRuns = 0;
  let currentRunKind: CandidateCrmRunProgress["collectionKind"] | null = null;
  let initialChatSyncRequired = false;
  let liveEntityRevision = 0;
  let projectedEntityRevision = 0;
  const writeAnalyticsBackfillCheckpointIfStable = async (sourceRevision: number, subjectKeys: ReadonlyMap<string, string>): Promise<void> => {
    if (!situationStore || await store.readAnalyticsRevision() !== sourceRevision) return;
    situationStore.writeCrmBackfillCheckpoint({
      sourceRevision,
      scopeHash: candidateCrmBackfillScopeHash(subjectKeys),
      updatedAt: new Date().toISOString(),
    });
  };
  const advanceAnalyticsBackfillCheckpoint = async (
    previousRevision: number,
    sourceRevision: number,
    subjectKeys: ReadonlyMap<string, string>,
  ): Promise<void> => {
    if (!situationStore) return;
    const scopeHash = candidateCrmBackfillScopeHash(subjectKeys);
    const checkpoint = situationStore.readCrmBackfillCheckpoint();
    if (checkpoint?.sourceRevision !== previousRevision || checkpoint.scopeHash !== scopeHash) return;
    await writeAnalyticsBackfillCheckpointIfStable(sourceRevision, subjectKeys);
  };
  let lastStartedAt: string | null = null;
  let lastFinishedAt: string | null = null;
  let lastFullAt = 0;
  let lastAllSurfaceAt = 0;
  let fullRetryPending = false;
  let chatContinuationPending = false;
  let autopilotRunning = false;
  let currentAutopilotTaskId: string | null = null;
  const autopilotLane: {
    timer: ReturnType<typeof setTimeout> | null;
    inFlight: Promise<void> | null;
    epoch: number;
    nextWakeAt: string | null;
  } = { timer: null, inFlight: null, epoch: 0, nextWakeAt: null };
  let blockedReason: CandidateCrmCollectionState["blockedReason"] = null;
  let started = false;
  let startupInFlight: Promise<void> | null = null;
  let startupFenceInFlight: Promise<void> | null = null;
  let subjectScopeInFlight: Promise<CandidateCrmSubjectScope> | null = null;
  const summaryLane: { inFlight: Promise<void> | null; taskId: string | null; epoch: number } = { inFlight: null, taskId: null, epoch: 0 };
  let summaryRetryAfter = 0;
  const situationRetryAfterByInput = new Map<string, number>();
  let summaryGeneration: CandidateCrmSummaryGeneration = { state: "idle", inputHash: "", generatedAt: null, lastAttemptAt: null, reason: null };
  const companyResearchLane: { inFlight: Promise<void> | null; taskId: string | null; epoch: number } = { inFlight: null, taskId: null, epoch: 0 };
  let companyRefreshAbort: AbortController | null = null;
  let companyRefreshInFlight: Promise<void> | null = null;
  let lastSnapshot: CandidateCrmBackendSnapshot | null = null;
  const deletingSpaceIds = new Set<string>();

  const ensureStartupControlFence = (): Promise<void> => {
    if (started) return Promise.resolve();
    if (startupFenceInFlight) return startupFenceInFlight;
    const pending = (async () => {
      const control = await disarmCandidateCrmAutopilotAfterRestart(store);
      await stopCandidateCrmAutopilot(browser, control.controlEpoch);
    })();
    startupFenceInFlight = pending.catch((error) => {
      startupFenceInFlight = null;
      throw error;
    });
    return startupFenceInFlight;
  };

  const resolveSubjectScope = (): Promise<CandidateCrmSubjectScope> => {
    if (subjectScopeInFlight) return subjectScopeInFlight;
    const pending = (async () => {
      const roster = browser.operationalRoster().hhSpaceIds.filter((spaceId) => !deletingSpaceIds.has(spaceId));
      const byId = new Map(browser.spaces().filter((space) => space.kind === "hh").map((space) => [space.id, space]));
      const spaces = roster.flatMap((spaceId) => {
        const space = byId.get(spaceId);
        return space ? [space] : [];
      });
      const subjectBySpaceId = new Map<string, string>();
      for (const space of spaces) {
        const subjectKey = await browser.hhSubjectKey(space.id).catch(() => null);
        if (!subjectKey) continue;
        const binding = await store.bindHhSubject(space.id, subjectKey);
        if (binding !== "changed") subjectBySpaceId.set(space.id, subjectKey);
      }
      return accumulateCandidateCrmSubjectScope(roster, new Set(byId.keys()), subjectBySpaceId);
    })().finally(() => {
      if (subjectScopeInFlight === pending) subjectScopeInFlight = null;
    });
    subjectScopeInFlight = pending;
    return pending;
  };

  const resolveStoredSubjectScope = async (): Promise<CandidateCrmSubjectScope> => {
    const roster = browser.operationalRoster().hhSpaceIds.filter((spaceId) => !deletingSpaceIds.has(spaceId));
    const byId = new Map(browser.spaces().filter((space) => space.kind === "hh").map((space) => [space.id, space]));
    const spaces = roster.flatMap((spaceId) => {
      const space = byId.get(spaceId);
      return space ? [space] : [];
    });
    const subjectBySpaceId = new Map<string, string>();
    for (const space of spaces) {
      const subjectKey = await store.readBoundHhSubject?.(space.id) ?? null;
      if (subjectKey) subjectBySpaceId.set(space.id, subjectKey);
    }
    return accumulateCandidateCrmSubjectScope(roster, new Set(byId.keys()), subjectBySpaceId);
  };

  const requireHhScope = async (): Promise<CandidateCrmSubjectScope> => {
    const scope = await resolveStoredSubjectScope();
    const availability = hhScopeAvailability(scope);
    if (hardHhBlocker(availability)) throw new Error(hhScopeError(availability));
    return scope;
  };

  const cancelSummaryGeneration = async (reason: "collection_active" | "autopilot_active"): Promise<void> => {
    const pending = summaryLane.inFlight;
    const cancellationKey = summaryLane.taskId;
    if (!pending) return;
    summaryLane.epoch += 1;
    summaryGeneration = { ...summaryGeneration, state: "waiting", reason };
    if (cancellationKey) {
      await browser.cancelPageAgentJobs({
        sessionId: CANDIDATE_CRM_AUTOPILOT_SESSION_ID,
        controlEpoch: 0,
        cancellationKeys: [cancellationKey],
        reason: "pause_session",
      }).catch(() => undefined);
    }
    await pending.catch(() => undefined);
  };

  const markInterruptedCompanyResearch = async (): Promise<void> => {
    const running = (await store.readEntities("company_intelligence")).filter((entity) => entity.payload.researchStatus === "running");
    if (!running.length) return;
    const observedAt = new Date().toISOString();
    await store.upsertEntities(running.map((entity) => ({
      ...entity,
      observedAt,
      payload: {
        ...entity.payload,
        researchStatus: "failed",
        researchCompletedAt: observedAt,
        researchErrorCode: "candidate_crm_company_research_interrupted",
        updatedAt: observedAt,
      },
    })));
  };

  const cancelCompanyResearch = async (): Promise<void> => {
    const pending = companyResearchLane.inFlight;
    const refreshPending = companyRefreshInFlight;
    const cancellationKey = companyResearchLane.taskId;
    if (!pending && !refreshPending) return;
    companyResearchLane.epoch += 1;
    companyRefreshAbort?.abort();
    if (cancellationKey) await browser.cancelPageAgentJobs({ sessionId: CANDIDATE_CRM_AUTOPILOT_SESSION_ID, controlEpoch: Number.MAX_SAFE_INTEGER, cancellationKeys: [cancellationKey], reason: "pause_session" }).catch(() => undefined);
    if (refreshPending) await browser.cancelPageAgentJobs({ sessionId: "candidate_crm_background", controlEpoch: Number.MAX_SAFE_INTEGER, reason: "pause_session" }).catch(() => undefined);
    await Promise.all([pending?.catch(() => undefined), refreshPending?.catch(() => undefined)]);
    if (pending) await markInterruptedCompanyResearch();
  };

  const schedule = (delayMs = ACTIVITY_INTERVAL_MS) => {
    if (disposed || systemSuspended) return;
    if (collectionLane.timer) clearTimeout(collectionLane.timer);
    collectionLane.nextWakeAt = new Date(Date.now() + delayMs).toISOString();
    collectionLane.timer = setTimeout(() => { collectionLane.timer = null; collectionLane.nextWakeAt = null; void runNow("scheduled").catch(onError); }, delayMs);
    collectionLane.timer.unref?.();
  };

  const scheduleAutopilot = (delayMs: number) => {
    if (disposed || systemSuspended) return;
    if (autopilotLane.timer) clearTimeout(autopilotLane.timer);
    autopilotLane.nextWakeAt = new Date(Date.now() + Math.max(1_000, delayMs)).toISOString();
    autopilotLane.timer = setTimeout(() => {
      autopilotLane.timer = null;
      autopilotLane.nextWakeAt = null;
      void runAutopilot().catch(onError);
    }, Math.max(1_000, delayMs));
    autopilotLane.timer.unref?.();
  };

  const syncAutopilotPreview = async (spaceIds: ReadonlySet<string>): Promise<void> => {
    await syncCandidateCrmQuestionnaireTasks(store, spaceIds);
    await syncCandidateCrmReplyTasks(store, spaceIds);
  };

  const runAutopilot = (afterCollection = false): Promise<void> => {
    if (disposed || systemSuspended) return Promise.resolve();
    if (startupInFlight) return startupInFlight.then(() => runAutopilot(afterCollection));
    if (autopilotLane.inFlight) return autopilotLane.inFlight;
    if (collectionLane.inFlight && !afterCollection) return collectionLane.inFlight.then(async () => { if (!disposed) await runAutopilot(); });
    const runEpoch = autopilotLane.epoch;
    const shouldContinue = () => !disposed && !systemSuspended && runEpoch === autopilotLane.epoch;
    let wakeScope: ReadonlySet<string> | undefined;
    autopilotLane.inFlight = cancelSummaryGeneration("autopilot_active").then(() => autoApplyOwnsBrowser(runtimeStore)).then(async (busy) => {
      if (disposed) return;
      if (busy) {
        blockedReason = "auto_apply_active";
        scheduleAutopilot(BUSY_RETRY_MS);
        return;
      }
      const scope = await resolveSubjectScope();
      wakeScope = scope.spaceIds;
      if (disposed) return;
      const availability = hhScopeAvailability(scope);
      blockedReason = availability;
      if (hardHhBlocker(availability)) {
        if (availability === "hh_identity_unavailable") scheduleAutopilot(BUSY_RETRY_MS);
        return;
      }
      const control = await readCandidateCrmAutopilotControl(store);
      if (disposed) return;
      if (!control.enabled || !control.armed) return;
      if (!control.deepSeekConsent) {
        await disarmCandidateCrmAutopilotAfterRestart(store);
        return;
      }
      autopilotRunning = true;
      await syncCandidateCrmQuestionnaireTasks(store, scope.spaceIds);
      if (!shouldContinue()) return;
      await syncAndRunCandidateCrmReplyAutopilot({ browser, store, runtimeStore, accountSpaceIds: scope.spaceIds, shouldContinue, onCurrentTask: (taskId) => { currentAutopilotTaskId = taskId; } });
      if (!shouldContinue()) return;
      await syncAndRunCandidateCrmAutopilot({ browser, store, runtimeStore, accountSpaceIds: scope.spaceIds, shouldContinue, onCurrentTask: (taskId) => { currentAutopilotTaskId = taskId; } });
      if (!shouldContinue()) return;
      await syncAndRunCandidateCrmReplyAutopilot({ browser, store, runtimeStore, accountSpaceIds: scope.spaceIds, shouldContinue, onCurrentTask: (taskId) => { currentAutopilotTaskId = taskId; } });
    })
      .catch(onError)
      .finally(() => {
        autopilotRunning = false;
        currentAutopilotTaskId = null;
        autopilotLane.inFlight = null;
        if (!disposed && !systemSuspended && !hardHhBlocker(blockedReason)) void scheduleNextAutopilotWake(store, scheduleAutopilot, wakeScope).catch(onError);
      });
    return autopilotLane.inFlight;
  };

  const runNow = async (reason: CandidateCrmRunReason = "manual", waitForCompletion = true): Promise<void> => {
    if (disposed || systemSuspended) return;
    if (companyResearchLane.inFlight) {
      if (reason === "manual") throw new Error("candidate_crm_company_research_active");
      schedule(BUSY_RETRY_MS);
      return;
    }
    const runEpoch = collectionLane.epoch;
    await ensureStartupControlFence();
    if (disposed || systemSuspended || runEpoch !== collectionLane.epoch) return;
    if (!started) await start();
    if (disposed || systemSuspended || runEpoch !== collectionLane.epoch) return;
    if (reason === "manual") consecutiveNetworkFailures = 0;
    await cancelSummaryGeneration("collection_active");
    if (disposed || runEpoch !== collectionLane.epoch) return;
    if (await autoApplyOwnsBrowser(runtimeStore)) {
      blockedReason = "auto_apply_active";
      if (reason === "manual") throw new Error("candidate_crm_auto_apply_active");
      if (collectionLane.timer) clearTimeout(collectionLane.timer);
      collectionLane.timer = null;
      schedule(BUSY_RETRY_MS);
      return;
    }
    if (disposed || runEpoch !== collectionLane.epoch) return;
    if (autopilotLane.inFlight) {
      pendingReason = strongerReason(pendingReason, reason);
      if (waitForCompletion) return autopilotLane.inFlight.then(() => runNow(reason, true));
      void autopilotLane.inFlight.then(() => {
        if (disposed || systemSuspended || !pendingReason) return;
        return runNow(pendingReason, false);
      }).catch(onError);
      return;
    }
    if (collectionLane.inFlight) {
      if (reason === "manual") pendingReason = strongerReason(pendingReason, reason);
      if (waitForCompletion) return collectionLane.inFlight;
      return;
    }
    const scope = await resolveSubjectScope();
    if (disposed || runEpoch !== collectionLane.epoch) return;
    const availability = hhScopeAvailability(scope);
    blockedReason = availability;
    if (hardHhBlocker(availability)) {
      if (reason === "manual") throw new Error(hhScopeError(availability));
      schedule(availability === "hh_identity_unavailable" ? BUSY_RETRY_MS : ACTIVITY_INTERVAL_MS);
      return;
    }
    pendingReason = strongerReason(pendingReason, reason);
    if (collectionLane.timer) clearTimeout(collectionLane.timer);
    collectionLane.timer = null;
    collectionLane.nextWakeAt = null;
    collectionLane.inFlight = (async () => {
      while (pendingReason && !disposed && !systemSuspended && runEpoch === collectionLane.epoch) {
        const requestedReason = pendingReason;
        pendingReason = null;
        const latestAllSurfaceAt = Math.max(lastFullAt, lastAllSurfaceAt);
        const hourlyFullDue = latestAllSurfaceAt === 0 || Date.now() - latestAllSurfaceAt >= FULL_INTERVAL_MS;
        const chatContinuationOnly = requestedReason !== "manual" && chatContinuationPending && !fullRetryPending && !hourlyFullDue;
        const collectionKind: CandidateCrmRunProgress["collectionKind"] = requestedReason === "manual" || fullRetryPending || chatContinuationPending || hourlyFullDue ? "full" : "activity";
        currentRunKind = collectionKind;
        lastStartedAt = new Date().toISOString();
        const abort = new AbortController();
        collectionAbort = abort;
        let result: Awaited<ReturnType<typeof collectCandidateCrm>>;
        try {
          result = await collectCandidateCrm(
            browser,
            store,
            collectionKind,
            scope,
            abort.signal,
            situationStore,
            onError,
            chatContinuationOnly,
            async (batch) => {
              const previousRevision = situationStore ? await store.readAnalyticsRevision() : 0;
              await store.upsertEntities(batch);
              if (situationStore) {
                const sourceRevision = await store.readAnalyticsRevision();
                situationStore.backfillCrmEntities(batch, scope.subjectKeys);
                await advanceAnalyticsBackfillCheckpoint(previousRevision, sourceRevision, scope.subjectKeys);
              }
              liveEntityRevision += 1;
            },
            runtimeTrace,
          );
        } catch (error) {
          if (abort.signal.aborted) break;
          throw error;
        } finally {
          for (const spaceId of scope.spaceIds) {
            for (const owner of [CANDIDATE_CRM_DEFAULT_OWNER, ...CANDIDATE_CRM_WORKER_OWNERS]) browser.releaseBridgeOwner?.("hh", owner, spaceId);
          }
          if (collectionAbort === abort) collectionAbort = null;
        }
        lastFinishedAt = result.finishedAt;
        if (collectionKind === "full") {
          if (!chatContinuationOnly && !result.hadErrors) lastAllSurfaceAt = Date.parse(result.finishedAt);
          chatContinuationPending = result.fullContinuation;
          fullRetryPending = result.hadErrors;
        }
        // A partial crawl is not a full watermark. Advancing this clock would hide
        // the failed HH surface for an hour even though the rest of the run worked.
        if (collectionKind === "full" && !chatContinuationOnly && result.status === "completed") {
          lastFullAt = Date.parse(result.finishedAt);
          consecutivePartialFullRuns = 0;
        } else if (collectionKind === "full" && result.status === "partial") consecutivePartialFullRuns += 1;
        if (result.networkFailure) {
          consecutiveNetworkFailures += 1;
          retryDelayMs = candidateCrmNetworkRetryDelayMs(consecutiveNetworkFailures);
        } else {
          consecutiveNetworkFailures = 0;
          retryDelayMs = result.retrySoon ? BUSY_RETRY_MS
            : collectionKind === "full" && result.status === "partial" ? candidateCrmPartialFullRetryDelayMs(consecutivePartialFullRuns)
              : null;
        }
        await syncAutopilotPreview(scope.spaceIds);
        if (requestedReason !== "manual") await runAutopilot(true);
      }
    })().finally(() => {
      collectionLane.inFlight = null;
      currentRunKind = null;
      if (disposed || systemSuspended) return;
      schedule(retryDelayMs ?? ACTIVITY_INTERVAL_MS);
      retryDelayMs = null;
      void readSituationAnalytics(DEFAULT_CANDIDATE_CRM_SITUATION_QUERY).catch(onError);
    });
    if (waitForCompletion) return collectionLane.inFlight;
    void collectionLane.inFlight.catch(onError);
  };

  const collectionState = (progress: CandidateCrmCollectionState["progress"]): CandidateCrmCollectionState => ({
    status: collectionLane.inFlight ? "running" : progress ? "interrupted" : collectionLane.nextWakeAt ? "scheduled" : "idle",
    currentRunKind,
    lastStartedAt,
    lastFinishedAt,
    nextScheduledAt: collectionLane.nextWakeAt,
    activityIntervalMinutes: 15,
    fullIntervalMinutes: 60,
    progress,
    blockedReason,
    initialChatSyncRequired,
  });

  const readSituationProjection = async (generatedAt: string) => {
    const scope = await resolveStoredSubjectScope();
    if (blockedReason !== "auto_apply_active") blockedReason = hhScopeAvailability(scope);
    const [crm, progress, questionnaire, replyTasks, actionReceipts, summaryEntities, syncCheckpoints, subjectKeys, control] = await Promise.all([
      store.readSnapshot(generatedAt, scope.spaceIds),
      store.readProgress?.() ?? Promise.resolve(null),
      readCandidateCrmAutopilotSnapshot(store, autopilotRunning, currentAutopilotTaskId, scope.spaceIds),
      readCandidateCrmReplyTasks(store, scope.spaceIds),
      readCandidateCrmActionReceipts(store, scope.spaceIds).then((receipts) => receipts.slice(0, 200)),
      typeof store.readEntities === "function" ? store.readEntities("crm_summary") : Promise.resolve([]),
      typeof store.readEntities === "function" ? store.readEntities("sync_checkpoint", scope.spaceIds) : Promise.resolve([]),
      Promise.all([...scope.spaceIds].map((spaceId) => store.readBoundHhSubject?.(spaceId) ?? Promise.resolve(null))),
      readCandidateCrmAutopilotControl(store),
    ]);
    initialChatSyncRequired = [...scope.spaceIds].some((spaceId) => !readCandidateCrmChatSyncCheckpoint(syncCheckpoints, spaceId).fullHistoryCompletedAt);
    const agenda = projectCandidateCrmAutopilotAgenda({
      questionnaireTasks: questionnaire.tasks,
      replyTasks,
      currentTaskId: currentAutopilotTaskId,
      pausedReason: autopilotPauseReason(blockedReason) ?? questionnaire.pausedReason,
      nextWakeAt: autopilotLane.nextWakeAt ?? questionnaire.nextWakeAt,
      now: generatedAt,
    });
    const packet = buildCandidateCrmSituationPacket(crm, agenda, subjectKeys.filter((value): value is string => Boolean(value)), questionnaire.enabled && questionnaire.armed);
    return { crm, progress, questionnaire, replyTasks, actionReceipts, agenda, packet, summaryEntities, scope, control };
  };

  const maybeGenerateSummary = (packet: ReturnType<typeof buildCandidateCrmSituationPacket>, hasData: boolean, deepSeekConsentGranted: boolean): void => {
    if (disposed || systemSuspended || !hasData) {
      if (!hasData) summaryGeneration = { state: "idle", inputHash: packet.inputHash, generatedAt: null, lastAttemptAt: null, reason: null };
      return;
    }
    if (!deepSeekConsentGranted) {
      summaryGeneration = { state: "waiting", inputHash: packet.inputHash, generatedAt: null, lastAttemptAt: null, reason: "consent_required" };
      return;
    }
    if (summaryLane.inFlight) {
      if (summaryGeneration.inputHash === packet.inputHash) return;
      void cancelSummaryGeneration("collection_active").then(() => maybeGenerateSummary(packet, hasData, deepSeekConsentGranted));
      return;
    }
    if (summaryGeneration.inputHash !== packet.inputHash) {
      summaryRetryAfter = 0;
      summaryGeneration = { state: "queued", inputHash: packet.inputHash, generatedAt: null, lastAttemptAt: null, reason: null };
    }
    if ((summaryGeneration.state === "failed" || summaryGeneration.state === "ready") && summaryGeneration.inputHash === packet.inputHash) return;
    if (Date.now() < summaryRetryAfter) return;
    if (collectionLane.inFlight) {
      summaryGeneration = { ...summaryGeneration, state: "waiting", reason: "collection_active" };
      return;
    }
    if (autopilotLane.inFlight) {
      summaryGeneration = { ...summaryGeneration, state: "waiting", reason: "autopilot_active" };
      return;
    }

    const epoch = ++summaryLane.epoch;
    const taskId = candidateCrmDailySummaryTaskId(packet);
    summaryLane.taskId = taskId;
    summaryGeneration = { state: "queued", inputHash: packet.inputHash, generatedAt: null, lastAttemptAt: summaryGeneration.lastAttemptAt, reason: null };
    const attempt = (async () => {
      if (await autoApplyOwnsBrowser(runtimeStore)) {
        summaryRetryAfter = Date.now() + BUSY_RETRY_MS;
        summaryGeneration = { ...summaryGeneration, state: "waiting", reason: "auto_apply_active" };
        return;
      }
      if (disposed || epoch !== summaryLane.epoch) return;
      const lastAttemptAt = new Date().toISOString();
      summaryGeneration = { state: "generating", inputHash: packet.inputHash, generatedAt: null, lastAttemptAt, reason: null };
      const settings = await candidateCrmDeepSeekSettings(runtimeStore);
      const controlEpoch = (await readCandidateCrmAutopilotControl(store)).controlEpoch;
      const result = await runCandidateCrmDailySummaryAi(browser, packet, settings, controlEpoch, () => !disposed && epoch === summaryLane.epoch);
      if (disposed || epoch !== summaryLane.epoch) return;
      const latest = await readSituationProjection(new Date().toISOString());
      if (latest.packet.inputHash !== packet.inputHash) {
        summaryGeneration = { state: "queued", inputHash: latest.packet.inputHash, generatedAt: null, lastAttemptAt, reason: null };
        return;
      }
      await store.upsertEntities([candidateCrmDailySummaryCacheEntity(result.summary, result.promptHash, result.ai)]);
      if (disposed || epoch !== summaryLane.epoch) return;
      summaryRetryAfter = 0;
      summaryGeneration = { state: "ready", inputHash: packet.inputHash, generatedAt: result.summary.generatedAt, lastAttemptAt, reason: null };
    })().catch(async (error: unknown) => {
      if (disposed || epoch !== summaryLane.epoch) return;
      const reason = candidateCrmSummaryFailureReason(error);
      summaryRetryAfter = Date.now() + (reason === "browser_busy" ? BUSY_RETRY_MS : SUMMARY_RETRY_COOLDOWN_MS);
      summaryGeneration = { ...summaryGeneration, state: reason === "invalid_response" ? "failed" : "waiting", reason };
      if (reason === "invalid_response") {
        await store.upsertEntities([candidateCrmDailySummaryFailureEntity(packet.inputHash, reason, summaryGeneration.lastAttemptAt ?? new Date().toISOString())]).catch(onError);
        onError(error);
      }
    }).finally(() => {
      if (summaryLane.inFlight === attempt) summaryLane.inFlight = null;
      if (summaryLane.taskId === taskId) summaryLane.taskId = null;
    });
    summaryLane.inFlight = attempt;
  };

  const maybeGenerateSituationAnalysis = (packet: ReturnType<typeof buildCandidateCrmSituationAnalysisPacket>, rangeKey: string): void => {
    if (disposed || systemSuspended || summaryLane.inFlight || collectionLane.inFlight || autopilotLane.inFlight || packet.sessionCount === 0) return;
    if (Date.now() < (situationRetryAfterByInput.get(packet.inputHash) ?? 0)) return;
    const epoch = ++summaryLane.epoch;
    const taskId = candidateCrmSituationAnalysisTaskId(packet);
    summaryLane.taskId = taskId;
    const attempt = (async () => {
      if (await autoApplyOwnsBrowser(runtimeStore)) {
        rememberSituationRetry(packet.inputHash, Date.now() + BUSY_RETRY_MS);
        return;
      }
      const control = await readCandidateCrmAutopilotControl(store);
      if (!control.deepSeekConsent || disposed || epoch !== summaryLane.epoch) return;
      const settings = await candidateCrmDeepSeekSettings(runtimeStore);
      const result = await runCandidateCrmSituationAnalysis(browser, packet, settings, control.controlEpoch, () => !disposed && epoch === summaryLane.epoch);
      if (disposed || epoch !== summaryLane.epoch) return;
      await store.upsertEntities([candidateCrmSituationAnalysisCacheEntity(rangeKey, packet, result.brief, result.promptHash, result.ai)]);
      situationRetryAfterByInput.delete(packet.inputHash);
    })().catch(async (error) => {
      if (disposed || epoch !== summaryLane.epoch) return;
      const reason = candidateCrmSummaryFailureReason(error);
      if (reason === "invalid_response") {
        await store.upsertEntities([candidateCrmSituationAnalysisFailureEntity(rangeKey, packet)]).catch(onError);
        onError(error);
        return;
      }
      rememberSituationRetry(packet.inputHash, Date.now() + (reason === "browser_busy" ? BUSY_RETRY_MS : SUMMARY_RETRY_COOLDOWN_MS));
      onError(error);
    }).finally(() => {
      if (summaryLane.inFlight === attempt) summaryLane.inFlight = null;
      if (summaryLane.taskId === taskId) summaryLane.taskId = null;
    });
    summaryLane.inFlight = attempt;
  };

  const rememberSituationRetry = (inputHash: string, retryAt: number): void => {
    situationRetryAfterByInput.delete(inputHash);
    situationRetryAfterByInput.set(inputHash, retryAt);
    while (situationRetryAfterByInput.size > 32) situationRetryAfterByInput.delete(situationRetryAfterByInput.keys().next().value!);
  };

  const readSituationAnalytics = async (query: CandidateCrmSituationQuery, allowGeneration = true, retryFailed = false): Promise<CandidateCrmSituationAnalytics> => {
    if (!situationStore) throw new Error("candidate_crm_situation_unavailable");
    const scope = await resolveStoredSubjectScope();
    const [resumeEntities, summaryEntities, crm, runtimeStates] = await Promise.all([
      store.readEntities("resume"),
      store.readEntities("crm_summary"),
      store.readSnapshot(new Date().toISOString(), scope.spaceIds),
      runtimeStore?.readSessions?.() ?? Promise.resolve([]),
    ]);
    const entities = [...resumeEntities, ...summaryEntities].filter((entity) => entity.accountSpaceId === "global" || scope.spaceIds.has(entity.accountSpaceId));
    const resumeLabels = new Map(entities.filter((entity) => entity.entityType === "resume").flatMap((entity) => {
      const resumeHash = optionalEntityText(entity.payload.resumeHash);
      if (!resumeHash) return [];
      return [[candidateSituationResumeKey(resumeHash), optionalEntityText(entity.payload.title) ?? "Резюме"] as const];
    }));
    const companies = new Map(crm.companies.map((company) => [
      candidateSituationCompanyKey(company.employerId, company.employerName),
      { companyId: company.companyId, label: company.employerName ?? "Компания" },
    ]));
    situationStore.syncMarketCapsuleMetadata(crm.vacancyEvaluations);
    const rawAnalytics = situationStore.readAnalytics(query, { resumeLabels, companies, subjectKeys: new Set(scope.subjectKeys.values()) });
    const evaluationsByLookupKey = new Map(crm.vacancyEvaluations.map((evaluation) => [
      candidateSituationEvaluationLookupKey(evaluation.accountSpaceId, evaluation.vacancyId),
      evaluation,
    ]));
    const analytics: CandidateCrmSituationAnalytics = rawAnalytics.marketCapsules ? {
      ...rawAnalytics,
      marketCapsules: {
        ...rawAnalytics.marketCapsules,
        personal: {
          ...rawAnalytics.marketCapsules.personal,
          targets: rawAnalytics.marketCapsules.personal.targets.map((target) => {
            const evaluation = evaluationsByLookupKey.get(target.lookupKey);
            return evaluation ? {
              ...target,
              vacancyTitle: evaluation.vacancyTitle,
              employerName: evaluation.employerName,
              vacancyUrl: evaluation.vacancyUrl,
            } : target;
          }),
        },
      },
    } : rawAnalytics;
    const packet = buildCandidateCrmSituationAnalysisPacket(analytics, runtimeStates, new Set(scope.subjectKeys.values()), summaryEntities);
    const rangeKey = candidateCrmSituationRangeKey(analytics);
    const cached = candidateCrmSituationAnalysisFromCache(entities, rangeKey, packet);
    if (cached) return { ...analytics, marketBrief: cached };
    const failed = candidateCrmSituationAnalysisFailedForInput(entities, rangeKey, packet);
    if (failed && !retryFailed) return { ...analytics, marketBrief: { ...analytics.marketBrief, state: "failed", inputHash: packet.inputHash } };
    if (retryFailed) {
      await store.upsertEntities([candidateCrmSituationAnalysisRetryEntity(rangeKey, packet)]);
      situationRetryAfterByInput.delete(packet.inputHash);
    }
    const control = await readCandidateCrmAutopilotControl(store);
    const taskId = candidateCrmSituationAnalysisTaskId(packet);
    if (allowGeneration && control.deepSeekConsent && packet.sessionCount > 0) maybeGenerateSituationAnalysis(packet, rangeKey);
    return {
      ...analytics,
      marketBrief: {
        ...analytics.marketBrief,
        state: summaryLane.taskId === taskId ? "generating" : control.deepSeekConsent && packet.sessionCount > 0 ? "queued" : "waiting",
        inputHash: packet.inputHash,
        sessionCount: packet.sessionCount,
        includedSessionCount: packet.includedSessionCount,
        detailedSessionCount: packet.detailedSessionCount,
        excludedSessionCount: packet.excludedSessionCount,
      },
    };
  };

  const snapshot = async (allowSummaryGeneration = true): Promise<CandidateCrmBackendSnapshot> => {
    if (!started) await ensureStartupControlFence();
    if (collectionLane.inFlight && lastSnapshot && liveEntityRevision === projectedEntityRevision) {
      const progress = await (store.readProgress?.().catch(() => null) ?? Promise.resolve(null));
      return {
        ...lastSnapshot,
        collection: collectionState(progress ?? lastSnapshot.collection.progress),
        summaryGeneration: { ...summaryGeneration },
      };
    }
    const generatedAt = new Date().toISOString();
    const { crm, progress, questionnaire, replyTasks, actionReceipts, agenda, packet, summaryEntities, scope, control } = await readSituationProjection(generatedAt);
    const runEvents = typeof store.readAutopilotEvents === "function" ? await store.readAutopilotEvents(scope.spaceIds) : [];
    const deterministicSummary = projectCandidateCrmSituationSummary({ crm, agenda, autopilotActive: questionnaire.enabled && questionnaire.armed, inputHash: packet.inputHash, generatedAt });
    const cachedSummary = candidateCrmDailySummaryFromCache(summaryEntities, packet);
    const cachedFailure = candidateCrmDailySummaryFailureFromCache(summaryEntities, packet);
    const hasData = crm.totals.opportunities > 0 || crm.totals.evaluatedVacancies > 0 || crm.actions.length > 0 || crm.companies.some((company) => company.resumeViews14d > 0);
    if (summaryLane.inFlight && summaryGeneration.inputHash === packet.inputHash) {
      // Keep the live retry visible while continuing to render the last confirmed summary.
    } else if (cachedSummary) {
      const latestAttemptFailedAfterCache = summaryGeneration.inputHash === packet.inputHash
        && summaryGeneration.lastAttemptAt !== null
        && (summaryGeneration.state === "waiting" || summaryGeneration.state === "failed")
        && Date.parse(summaryGeneration.lastAttemptAt) > Date.parse(cachedSummary.generatedAt);
      if (!latestAttemptFailedAfterCache) {
        summaryRetryAfter = 0;
        summaryGeneration = { state: "ready", inputHash: packet.inputHash, generatedAt: cachedSummary.generatedAt, lastAttemptAt: summaryGeneration.inputHash === packet.inputHash ? summaryGeneration.lastAttemptAt : null, reason: null };
      }
    } else if (cachedFailure) {
      summaryGeneration = { state: "failed", inputHash: packet.inputHash, generatedAt: null, lastAttemptAt: cachedFailure.failedAt, reason: cachedFailure.reason };
    } else if (!hasData) {
      summaryGeneration = { state: "idle", inputHash: packet.inputHash, generatedAt: null, lastAttemptAt: null, reason: null };
    } else if (!started || lastFinishedAt === null) {
      summaryGeneration = { state: "waiting", inputHash: packet.inputHash, generatedAt: null, lastAttemptAt: summaryGeneration.inputHash === packet.inputHash ? summaryGeneration.lastAttemptAt : null, reason: "collection_active" };
    } else if (!control.deepSeekConsent) {
      summaryGeneration = { state: "waiting", inputHash: packet.inputHash, generatedAt: null, lastAttemptAt: null, reason: "consent_required" };
    } else if (!control.enabled || !control.armed) {
      summaryGeneration = { state: "waiting", inputHash: packet.inputHash, generatedAt: null, lastAttemptAt: null, reason: "autopilot_paused" };
    } else {
      if (!summaryLane.inFlight && summaryGeneration.inputHash !== packet.inputHash) summaryGeneration = { state: "queued", inputHash: packet.inputHash, generatedAt: null, lastAttemptAt: null, reason: null };
      if (allowSummaryGeneration) maybeGenerateSummary(packet, true, true);
    }
    const truthfulSummary = cachedSummary ? {
      ...cachedSummary,
      risks: [...new Set([...deterministicSummary.risks, ...cachedSummary.risks])].slice(0, 5),
    } : deterministicSummary;
    lastSnapshot = {
      collection: collectionState(progress),
      crm,
      autopilot: { ...questionnaire, replyTasks, agenda, runEvents, actionReceipts },
      summary: truthfulSummary,
      summaryGeneration: { ...summaryGeneration },
    };
    projectedEntityRevision = liveEntityRevision;
    return lastSnapshot;
  };

  const cancelAutopilotJobs = async (cancellationKeys?: string[]): Promise<void> => {
    const control = await readCandidateCrmAutopilotControl(store);
    await stopCandidateCrmAutopilot(browser, control.controlEpoch, cancellationKeys);
  };

  const snapshotForExport = (): CandidateCrmBackendSnapshot => {
    if (!lastSnapshot) throw new Error("candidate_crm_export_snapshot_unavailable");
    return structuredClone(lastSnapshot);
  };

  const cancelCollection = async (): Promise<void> => {
    collectionLane.epoch += 1;
    pendingReason = null;
    collectionAbort?.abort();
    await browser.cancelPageAgentJobs({
      sessionId: "candidate_crm_background",
      controlEpoch: Number.MAX_SAFE_INTEGER,
      reason: "pause_session",
    }).catch(() => undefined);
    await collectionLane.inFlight?.catch(() => undefined);
  };

  const start = (): Promise<void> => {
    if (disposed || started) return Promise.resolve();
    if (startupInFlight) return startupInFlight;
    const startEpoch = collectionLane.epoch;
    const startup = (async () => {
      try {
        await ensureStartupControlFence();
        if (disposed || systemSuspended) return;
        await markInterruptedCompanyResearch();
        const scope = await resolveSubjectScope();
        blockedReason = hhScopeAvailability(scope);
        if (disposed || systemSuspended || startEpoch !== collectionLane.epoch) return;
        const persistedCollection = await store.readCollectionMetadata?.().catch(onError);
        if (persistedCollection) lastAllSurfaceAt = Math.max(lastAllSurfaceAt, candidateCrmLatestFullAttemptAt(persistedCollection.sourceOutcomes));
        const persistedChatCheckpoints = await store.readEntities("sync_checkpoint", scope.spaceIds).catch((error) => {
          onError(error);
          return [];
        });
        chatContinuationPending = [...scope.spaceIds].some(
          (spaceId) => persistedChatCheckpoints.some((entity) => entity.entityKey === candidateCrmChatSyncEntityKey(spaceId))
            && !readCandidateCrmChatSyncCheckpoint(persistedChatCheckpoints, spaceId).fullHistoryCompletedAt,
        );
        initialChatSyncRequired = [...scope.spaceIds].some(
          (spaceId) => !readCandidateCrmChatSyncCheckpoint(persistedChatCheckpoints, spaceId).fullHistoryCompletedAt,
        );
        if (situationStore && scope.subjectKeys.size > 0) {
          try {
            const sourceRevision = await store.readAnalyticsRevision();
            const scopeHash = candidateCrmBackfillScopeHash(scope.subjectKeys);
            const checkpoint = situationStore.readCrmBackfillCheckpoint();
            if (checkpoint?.sourceRevision !== sourceRevision || checkpoint.scopeHash !== scopeHash) {
              const allEntities = (await Promise.all(
                (["negotiation", "conversation", "message", "resume_view", "opportunity_stage_evidence"] as const)
                  .map((entityType) => store.readEntities(entityType, scope.spaceIds)),
              )).flat();
              situationStore.backfillCrmEntities(allEntities, scope.subjectKeys);
              await writeAnalyticsBackfillCheckpointIfStable(sourceRevision, scope.subjectKeys);
            }
          } catch (error) {
            onError(error);
          }
        }
        await syncAutopilotPreview(scope.spaceIds);
        started = true;
        schedule(INITIAL_DELAY_MS);
      } catch (error) {
        onError(error);
      }
    })().finally(() => {
      if (startupInFlight === startup) startupInFlight = null;
    });
    startupInFlight = startup;
    return startup;
  };

  const removeAccountSpace = async (spaceId: string, removeBrowserData: () => Promise<void>): Promise<void> => {
    await store.beginAccountSpaceDeletion(spaceId);
    deletingSpaceIds.add(spaceId);
    autopilotLane.epoch += 1;
    pendingReason = null;
    if (collectionLane.timer) clearTimeout(collectionLane.timer);
    collectionLane.timer = null;
    collectionLane.nextWakeAt = null;
    let completed = false;
    try {
      await cancelSummaryGeneration("collection_active");
      await Promise.all([cancelCollection(), cancelCompanyResearch(), stopCandidateCrmAutopilot(browser, Number.MAX_SAFE_INTEGER).catch(() => undefined)]);
      await autopilotLane.inFlight?.catch(() => undefined);
      await removeBrowserData();
      situationStore?.deleteAccountSpace(spaceId);
      await store.deleteAccountSpace(spaceId);
      await store.completeAccountSpaceDeletion(spaceId);
      completed = true;
    } finally {
      if (completed) deletingSpaceIds.delete(spaceId);
      subjectScopeInFlight = null;
      if (!disposed && started && !collectionLane.timer && !collectionLane.inFlight) schedule(ACTIVITY_INTERVAL_MS);
    }
  };

  const updateCompanyControl = async (accountSpaceId: string, employerId: string, update: Record<string, unknown>): Promise<void> => {
    const entityKey = `${accountSpaceId}:company_intelligence:${employerId}`;
    const previous = await store.readEntity(entityKey);
    const observedAt = new Date().toISOString();
    await store.upsertEntities([{
      entityKey,
      entityType: "company_intelligence",
      accountSpaceId,
      observedAt,
      payload: { ...(previous?.payload ?? {}), schemaVersion: 1, employerId, ...update, updatedAt: observedAt },
    }]);
  };

  const performCompanySnapshotRefresh = async (accountSpaceId: string, employerId: string, signal: AbortSignal): Promise<void> => {
    const scope = await resolveStoredSubjectScope();
    if (!scope.spaceIds.has(accountSpaceId)) throw new Error("candidate_crm_hh_identity_unavailable");
    const startedAt = new Date().toISOString();
    const cutoffAt = new Date(Date.parse(startedAt) - LOOKBACK_DAYS * 24 * 60 * 60_000).toISOString();
    const sourceOutcomes = new CandidateCrmSourceOutcomeLedger(startedAt);
    const previousControl = await store.readEntity(entityKey(accountSpaceId, "company_intelligence", employerId));
    const previousEmployer = await store.readEntity(entityKey(accountSpaceId, "employer_detail", employerId));
    try {
      const observedEmployer = await collectSurface(
        browser,
        accountSpaceId,
        `https://hh.ru/employer/${encodeURIComponent(employerId)}?tab=DESCRIPTION`,
        { surface: "employer", cutoffAt, employerId },
        sourceOutcomes,
        signal,
        CANDIDATE_CRM_WORKER_OWNERS[0],
      );
      assertReady(observedEmployer);
      if (observedEmployer.surface !== "employer" || observedEmployer.completeness === "partial") throw new Error("candidate_crm_employer_partial");
      const employer = preserveEmployerFields(observedEmployer, previousEmployer?.payload);
      const vacancies: HhEmployerVacanciesObservation["vacancies"] = [];
      const vacancyIds = new Set<string>();
      let vacanciesTruncated = false;
      for (let page = 0; page < MAX_DOCUMENT_PAGES; page += 1) {
        const target = new URL(`https://hh.ru/employer/${encodeURIComponent(employerId)}`);
        target.searchParams.set("hhtmFrom", "vacancy_search_list");
        target.searchParams.set("tab", "VACANCIES");
        if (page) target.searchParams.set("page", String(page));
        const vacancyPage = await collectSurface(
          browser,
          accountSpaceId,
          target.toString(),
          { surface: "employer_vacancies", cutoffAt, employerId, page },
          sourceOutcomes,
          signal,
          CANDIDATE_CRM_WORKER_OWNERS[0],
        );
        assertReady(vacancyPage);
        if (vacancyPage.surface !== "employer_vacancies" || vacancyPage.completeness === "partial") throw new Error("candidate_crm_employer_vacancies_partial");
        if (vacancyPage.availabilityState === "hidden_by_applicant") throw new Error("candidate_crm_employer_vacancies_hidden_by_applicant");
        for (const vacancy of vacancyPage.vacancies) if (!vacancyIds.has(vacancy.vacancyId)) {
          vacancyIds.add(vacancy.vacancyId);
          vacancies.push(vacancy);
        }
        if (!vacancyPage.hasNextPage) break;
        vacanciesTruncated = page + 1 >= MAX_DOCUMENT_PAGES;
      }
      const employerEntity = entitiesFromObservation(accountSpaceId, employer, Number.NEGATIVE_INFINITY)[0];
      if (!employerEntity) throw new Error("candidate_crm_employer_snapshot_mismatch");
      await store.upsertEntities([employerEntity, companyIntelligenceSnapshotEntity(accountSpaceId, employer, vacancies, vacanciesTruncated, previousControl ?? undefined)]);
    } catch (error) {
      if (signal.aborted) throw error;
      await store.upsertEntities([companyIntelligenceFailureEntity(accountSpaceId, employerId, errorCode(error), previousControl ?? undefined)]);
      throw error;
    }
  };

  const refreshCompanySnapshot = async (accountSpaceId: string, employerId: string): Promise<void> => {
    await start();
    if (!started || disposed || systemSuspended) throw new Error("candidate_crm_startup_unavailable");
    if (companyResearchLane.inFlight || companyRefreshInFlight) throw new Error("candidate_crm_company_research_active");
    if (await autoApplyOwnsBrowser(runtimeStore)) throw new Error("candidate_crm_auto_apply_active");
    await collectionLane.inFlight;
    await autopilotLane.inFlight;
    if (!started || disposed || systemSuspended) throw new Error("candidate_crm_startup_unavailable");
    if (companyResearchLane.inFlight || companyRefreshInFlight) throw new Error("candidate_crm_company_research_active");
    if (await autoApplyOwnsBrowser(runtimeStore)) throw new Error("candidate_crm_auto_apply_active");
    const abort = new AbortController();
    const task = performCompanySnapshotRefresh(accountSpaceId, employerId, abort.signal);
    companyRefreshAbort = abort;
    companyRefreshInFlight = task;
    try {
      await task;
    } finally {
      if (companyRefreshAbort === abort) companyRefreshAbort = null;
      if (companyRefreshInFlight === task) companyRefreshInFlight = null;
    }
  };

  const setScopedAutopilot = async (
    enabled: boolean,
    write: (enabled: boolean) => Promise<string[]>,
  ): Promise<void> => {
    const immediateCancellation = enabled
      ? Promise.resolve()
      : stopCandidateCrmAutopilot(browser, Number.MAX_SAFE_INTEGER).catch(() => undefined);
    if (!enabled) autopilotLane.epoch += 1;
    await start();
    if (!started || disposed) throw new Error("candidate_crm_startup_unavailable");
    await cancelSummaryGeneration("autopilot_active");
    if (enabled) {
      await write(true);
      void runAutopilot();
      return;
    }
    const control = await invalidateCandidateCrmAutopilotLeases(store);
    await immediateCancellation;
    const cancellationKeys = await write(false);
    await stopCandidateCrmAutopilot(browser, control.controlEpoch, cancellationKeys).catch(() => undefined);
    await autopilotLane.inFlight?.catch(() => undefined);
    if (!disposed && control.enabled && control.armed) void runAutopilot();
  };

  return {
    start,
    runNow,
    yieldBrowserLane: async () => {
      if (systemSuspended) return;
      blockedReason = "auto_apply_active";
      autopilotLane.epoch += 1;
      if (collectionLane.timer) clearTimeout(collectionLane.timer);
      collectionLane.timer = null;
      collectionLane.nextWakeAt = null;
      const summaryCancellation = cancelSummaryGeneration("collection_active");
      const researchCancellation = cancelCompanyResearch();
      const autopilotCancellation = stopCandidateCrmAutopilot(browser, Number.MAX_SAFE_INTEGER).catch(() => undefined);
      await Promise.all([cancelCollection(), summaryCancellation, researchCancellation, autopilotCancellation]);
      await autopilotLane.inFlight?.catch(() => undefined);
      if (!disposed && !systemSuspended) schedule(BUSY_RETRY_MS);
    },
    suspend: async (reason = "system") => {
      systemSuspended = true;
      autopilotLane.epoch += 1;
      summaryLane.epoch += 1;
      collectionAbort?.abort();
      pendingReason = null;
      if (collectionLane.timer) clearTimeout(collectionLane.timer);
      if (autopilotLane.timer) clearTimeout(autopilotLane.timer);
      collectionLane.timer = null;
      autopilotLane.timer = null;
      collectionLane.nextWakeAt = null;
      autopilotLane.nextWakeAt = null;
      const summaryCancellation = cancelSummaryGeneration("collection_active");
      const researchCancellation = cancelCompanyResearch();
      const collectionCancellation = cancelCollection();
      const immediateCancellation = stopCandidateCrmAutopilot(browser, Number.MAX_SAFE_INTEGER).catch(() => undefined);
      const control = await (reason === "restart" ? disarmCandidateCrmAutopilotAfterRestart(store) : disarmCandidateCrmAutopilotAfterSystemSuspend(store));
      await Promise.all([
        stopCandidateCrmAutopilot(browser, control.controlEpoch).catch(() => undefined),
        immediateCancellation,
        summaryCancellation,
        researchCancellation,
        collectionCancellation,
      ]);
      await autopilotLane.inFlight?.catch(() => undefined);
      if (collectionLane.timer) clearTimeout(collectionLane.timer);
      if (autopilotLane.timer) clearTimeout(autopilotLane.timer);
      collectionLane.timer = null;
      autopilotLane.timer = null;
      collectionLane.nextWakeAt = null;
      autopilotLane.nextWakeAt = null;
      await store.flush();
    },
    resumeAfterSystemSuspend: async () => {
      if (disposed) return;
      systemSuspended = false;
      await runNow("resume", false);
    },
    snapshot,
    situation: async (query) => readSituationAnalytics(query, !await autoApplyOwnsBrowser(runtimeStore)),
    resumeViewTimeline: async (query) => {
      if (!situationStore) throw new Error("candidate_crm_situation_unavailable");
      const scope = await requireHhScope();
      return situationStore.readResumeViewTimeline(query, new Set(scope.subjectKeys.values()));
    },
    situationTimeline: async (query) => {
      if (!situationStore) throw new Error("candidate_crm_situation_unavailable");
      const scope = await requireHhScope();
      return situationStore.readSituationTimeline(query, new Set(scope.subjectKeys.values()));
    },
    funnelStage: async (query) => {
      if (!situationStore) throw new Error("candidate_crm_situation_unavailable");
      const scope = await requireHhScope();
      const breakdown = situationStore.readFunnelStageBreakdown(query, new Set(scope.subjectKeys.values()));
      const crm = await store.readSnapshot(new Date().toISOString(), scope.spaceIds);
      const opportunityByVacancyKey = new Map<string, { vacancyId: string; vacancyTitle: string | null; employerName: string | null; companyId: string | null; hiringStage: string }>();
      const companyIdByEmployer = new Map(crm.companies.map((company) => [company.employerId ?? `name:${company.employerName ?? ""}`, company.companyId]));
      for (const opportunity of crm.opportunities) {
        if (!opportunity.vacancyId) continue;
        const key = createHash("sha256").update(opportunity.vacancyId).digest("hex");
        if (opportunityByVacancyKey.has(key)) continue;
        opportunityByVacancyKey.set(key, {
          vacancyId: opportunity.vacancyId,
          vacancyTitle: opportunity.vacancyTitle,
          employerName: opportunity.employerName,
          companyId: (opportunity.employerId ? companyIdByEmployer.get(opportunity.employerId) : undefined) ?? null,
          hiringStage: opportunity.hiringStage,
        });
      }
      return {
        stage: query.stage,
        mode: query.mode,
        total: breakdown.total,
        rows: breakdown.rows.map((row) => {
          const opportunity = opportunityByVacancyKey.get(row.vacancyKey) ?? null;
          return {
            ...row,
            vacancyId: opportunity?.vacancyId ?? null,
            vacancyTitle: opportunity?.vacancyTitle ?? null,
            vacancyUrl: opportunity ? `https://hh.ru/vacancy/${opportunity.vacancyId}` : null,
            employerName: opportunity?.employerName ?? null,
            companyId: opportunity?.companyId ?? null,
            hiringStage: opportunity?.hiringStage ?? null,
          };
        }),
      };
    },
    vacancyEvaluationPage: async (query) => {
      const scope = await requireHhScope();
      const page = await store.readTimelinePage({
        entityType: "vacancy_evaluation",
        accountSpaceIds: scope.spaceIds,
        direction: "desc",
        limit: query.limit,
        after: query.after ? { eventAt: query.after.evaluatedAt, entityKey: query.after.evaluationId } : undefined,
      });
      const evaluationEntities = page.entities.filter((entity): entity is StoredEntity & CandidateCrmSourceEntity => entity.entityType === "vacancy_evaluation");
      const projected = projectCandidateCrm(evaluationEntities, new Date().toISOString());
      return {
        evaluations: projected.vacancyEvaluations,
        nextCursor: page.nextCursor ? { evaluatedAt: page.nextCursor.eventAt, evaluationId: page.nextCursor.entityKey } : null,
      };
    },
    companyEvaluationPage: async (query) => {
      const scope = await requireHhScope();
      const page = await store.readVacancyEvaluationCompanyPage({
        limit: query.limit,
        after: query.after ? { eventAt: query.after.evaluatedAt, entityKey: query.after.evaluationId } : undefined,
      }, scope.spaceIds);
      const profileEntities = page.profiles.filter(
        (entity): entity is StoredEntity & CandidateCrmSourceEntity => isCandidateCrmProjectionEntity(entity),
      );
      const projected = projectCandidateCrm(profileEntities, new Date().toISOString(), undefined, undefined, {
        total: page.companies.reduce((sum, company) => sum + company.count, 0),
        companies: page.companies,
      });
      return {
        companies: projected.companies,
        total: page.total,
        nextCursor: page.nextCursor ? { evaluatedAt: page.nextCursor.eventAt, evaluationId: page.nextCursor.entityKey } : null,
      };
    },
    companyActivity: async (query) => {
      const scope = await requireHhScope();
      const crm = await store.readSnapshot(new Date().toISOString(), scope.spaceIds);
      const company = crm.companies.find((candidate) => candidate.companyId === query.companyId);
      if (!company || !scope.spaceIds.has(company.accountSpaceId)) throw new Error("candidate_crm_company_not_found");
      return store.readCompanyActivityPage(
        company,
        crm.opportunities.filter((opportunity) => opportunity.accountSpaceId === company.accountSpaceId && candidateCrmCompanyMatches(company, opportunity)),
        query.after,
        query.limit,
      );
    },
    retrySituationAnalysis: (query) => readSituationAnalytics(query, true, true),
    refreshSummary: async (consent) => {
      await start();
      if (!started || disposed || systemSuspended) throw new Error("candidate_crm_startup_unavailable");
      if (consent) await recordCandidateCrmDeepSeekConsent(store, consent);
      const control = await readCandidateCrmAutopilotControl(store);
      if (!control.deepSeekConsent) throw new Error("candidate_crm_summary_consent_required");
      if (collectionLane.inFlight) throw new Error("candidate_crm_summary_collection_active");
      if (autopilotLane.inFlight || autopilotRunning) throw new Error("candidate_crm_summary_autopilot_active");
      const { crm, agenda, packet } = await readSituationProjection(new Date().toISOString());
      const hasData = crm.totals.opportunities > 0 || crm.totals.evaluatedVacancies > 0 || crm.actions.length > 0 || crm.companies.some((company) => company.resumeViews14d > 0);
      if (!hasData) throw new Error("candidate_crm_summary_data_unavailable");
      if (agenda.current) throw new Error("candidate_crm_summary_autopilot_active");
      summaryRetryAfter = 0;
      summaryGeneration = { state: "queued", inputHash: packet.inputHash, generatedAt: null, lastAttemptAt: null, reason: null };
      maybeGenerateSummary(packet, true, true);
    },
    refreshCompany: async (accountSpaceId, employerId) => {
      await refreshCompanySnapshot(accountSpaceId, employerId);
    },
    setCompanyWatch: async (accountSpaceId, employerId, enabled) => {
      const now = new Date().toISOString();
      const previous = await store.readEntity(`${accountSpaceId}:company_intelligence:${employerId}`);
      const lastSnapshotAt = optionalEntityText(previous?.payload.lastSnapshotAt);
      await updateCompanyControl(accountSpaceId, employerId, {
        autoWatch: enabled,
        nextAutoRefreshAt: enabled && lastSnapshotAt ? new Date(Date.parse(lastSnapshotAt) + COMPANY_WATCH_INTERVAL_MS).toISOString() : null,
        ...(enabled && !lastSnapshotAt ? { manualRefreshRequestedAt: now } : {}),
      });
      if (enabled && (!lastSnapshotAt || Date.parse(lastSnapshotAt) + COMPANY_WATCH_INTERVAL_MS <= Date.now())) await runNow("manual", true);
    },
    researchCompany: async (accountSpaceId, employerId, consent) => {
      const traceId = `crm_company_research_${randomUUID()}`;
      const traceStartedAt = new Date().toISOString();
      runtimeTrace?.({ event: "candidate_crm_company_research_started", occurredAt: traceStartedAt, sessionId: traceId, correlationId: traceId });
      try {
        await start();
        if (!started || disposed || systemSuspended) throw new Error("candidate_crm_startup_unavailable");
        if (companyResearchLane.inFlight) throw new Error("candidate_crm_company_research_active");
        if (collectionLane.inFlight) throw new Error("candidate_crm_summary_collection_active");
        if (autopilotLane.inFlight || autopilotRunning) throw new Error("candidate_crm_summary_autopilot_active");
        if (await autoApplyOwnsBrowser(runtimeStore)) throw new Error("candidate_crm_auto_apply_active");
        const scope = await resolveStoredSubjectScope();
        if (!scope.spaceIds.has(accountSpaceId)) throw new Error("candidate_crm_hh_identity_unavailable");
        if (!consent.confirmed) throw new Error("candidate_crm_company_research_consent_required");
        await cancelSummaryGeneration("collection_active");
        const beforeResearch = await store.readSnapshot(new Date().toISOString(), scope.spaceIds);
        const selectedCompany = beforeResearch.companies.find((candidate) => candidate.accountSpaceId === accountSpaceId && candidate.employerId === employerId);
        if (!selectedCompany) throw new Error("candidate_crm_company_not_found");
        if (selectedCompany.intelligence.level2.status !== "ready") {
          await refreshCompanySnapshot(accountSpaceId, employerId);
          const refreshed = await store.readSnapshot(new Date().toISOString(), scope.spaceIds);
          const refreshedCompany = refreshed.companies.find((candidate) => candidate.accountSpaceId === accountSpaceId && candidate.employerId === employerId);
          if (refreshedCompany?.intelligence.level2.status !== "ready") throw new Error("candidate_crm_company_snapshot_unavailable");
        }
        const epoch = ++companyResearchLane.epoch;
        const requestedAt = new Date().toISOString();
        await updateCompanyControl(accountSpaceId, employerId, { researchStatus: "running", researchRequestedAt: requestedAt, researchCompletedAt: null, researchErrorCode: null });
        const task = (async () => {
          const generatedAt = new Date().toISOString();
          const crm = await store.readSnapshot(generatedAt, scope.spaceIds);
          const company = crm.companies.find((candidate) => candidate.accountSpaceId === accountSpaceId && candidate.employerId === employerId);
          if (!company) throw new Error("candidate_crm_company_not_found");
          const entities = await store.readCompanyResearchEntities(accountSpaceId, employerId, [...new Set(crm.opportunities
            .filter((opportunity) => opportunity.accountSpaceId === accountSpaceId && opportunity.employerId === employerId)
            .flatMap((opportunity) => opportunity.chatId ? [opportunity.chatId] : []))]);
          const packet = buildCandidateCrmCompanyResearchPacket(crm, company, entities);
          companyResearchLane.taskId = `crm_company_research_${packet.inputHash.slice(-24)}`;
          const baseSettings = await candidateCrmDeepSeekSettings(runtimeStore);
          const settings: DeepSeekSettings = { ...baseSettings, responseMode: "instant", deepThinkEnabled: true, searchEnabled: true };
          const controlEpoch = (await readCandidateCrmAutopilotControl(store)).controlEpoch;
          const result = await runCandidateCrmCompanyResearch(browser, packet, settings, controlEpoch, () => !disposed && epoch === companyResearchLane.epoch);
          if (disposed || epoch !== companyResearchLane.epoch) throw new Error("page_agent_pause_session");
          await updateCompanyControl(accountSpaceId, employerId, {
            researchStatus: "ready",
            researchCompletedAt: result.report.generatedAt,
            researchErrorCode: null,
            researchInputHash: packet.inputHash,
            researchPromptHash: result.promptHash,
            researchAnswerHash: result.ai.answerHash,
            researchDeepSeekSpaceId: result.ai.deepSeekSpaceId,
            researchReport: result.report,
          });
        })().catch(async (error) => {
          if (!disposed && epoch === companyResearchLane.epoch) await updateCompanyControl(accountSpaceId, employerId, {
            researchStatus: "failed",
            researchCompletedAt: new Date().toISOString(),
            researchErrorCode: candidateCrmAutopilotErrorCode(error),
          }).catch(onError);
          throw error;
        }).finally(() => {
          if (companyResearchLane.inFlight === task) companyResearchLane.inFlight = null;
          companyResearchLane.taskId = null;
        });
        companyResearchLane.inFlight = task;
        await task;
        runtimeTrace?.({
          event: "candidate_crm_company_research_completed",
          occurredAt: new Date().toISOString(),
          sessionId: traceId,
          correlationId: traceId,
          outcome: "fulfilled",
          durationMs: Date.now() - Date.parse(traceStartedAt),
        });
      } catch (error) {
        runtimeTrace?.({
          event: "candidate_crm_company_research_failed",
          occurredAt: new Date().toISOString(),
          sessionId: traceId,
          correlationId: traceId,
          outcome: "rejected",
          reasonCode: candidateCrmAutopilotErrorCode(error),
          durationMs: Date.now() - Date.parse(traceStartedAt),
        });
        throw error;
      }
    },
    mutateCompanyRepresentative: async (input) => {
      if (!browser.spaces().some((space) => space.id === input.accountSpaceId && space.kind === "hh")) throw new Error("candidate_crm_hh_identity_unavailable");
      const entityKey = `${input.accountSpaceId}:company_intelligence:${input.employerId}`;
      const previous = await store.readEntity(entityKey);
      const current = Array.isArray(previous?.payload.representatives) ? previous.payload.representatives.filter((value) => value && typeof value === "object").slice(0, 100) as Record<string, unknown>[] : [];
      if (input.action === "delete") {
        await updateCompanyControl(input.accountSpaceId, input.employerId, { representatives: current.filter((representative) => representative.representativeId !== input.representativeId) });
        return;
      }
      const updatedAt = new Date().toISOString();
      const representativeId = input.representativeId ?? `manual_${randomUUID()}`;
      const representative = { representativeId, name: input.name, role: input.role || null, contacts: input.contacts || null, source: "manual", updatedAt };
      const existingIndex = current.findIndex((item) => item.representativeId === representativeId);
      const representatives = [...current];
      if (existingIndex >= 0) representatives[existingIndex] = representative;
      else representatives.push(representative);
      await updateCompanyControl(input.accountSpaceId, input.employerId, { representatives: representatives.slice(-100) });
    },
    mutateOpportunityStageEvidence: async (input) => {
      if (!situationStore) throw new Error("candidate_crm_situation_unavailable");
      if (!browser.spaces().some((space) => space.id === input.accountSpaceId && space.kind === "hh")) throw new Error("candidate_crm_hh_identity_unavailable");
      const scope = await resolveStoredSubjectScope();
      const hhSubjectKey = scope.subjectKeys.get(input.accountSpaceId);
      if (!hhSubjectKey) throw new Error("candidate_crm_hh_identity_unavailable");
      const observedAt = new Date().toISOString();
      const occurredAt = input.occurredAt ?? observedAt;
      const stageEntity: CandidateCrmEntityInput = {
        entityKey: `${input.accountSpaceId}:opportunity_stage_evidence:${input.vacancyId}:${input.source}:${input.stage}`,
        entityType: "opportunity_stage_evidence",
        accountSpaceId: input.accountSpaceId,
        observedAt,
        payload: {
          vacancyId: input.vacancyId,
          stage: input.stage,
          source: input.source,
          active: input.action === "set",
          occurredAt,
          ...(input.evidenceRefs ? { evidenceRefs: input.evidenceRefs } : {}),
          ...(input.classifier ? { classifier: input.classifier } : {}),
        },
      };
      const previousRevision = await store.readAnalyticsRevision();
      await store.upsertEntities([stageEntity]);
      const sourceRevision = await store.readAnalyticsRevision();
      situationStore.backfillCrmEntities([stageEntity], scope.subjectKeys);
      await advanceAnalyticsBackfillCheckpoint(previousRevision, sourceRevision, scope.subjectKeys);
      return readSituationAnalytics(DEFAULT_CANDIDATE_CRM_SITUATION_QUERY, false);
    },
    exportSnapshot: async () => snapshotForExport(),
    writePersonalArchive: async (destination, exportedAt = new Date().toISOString(), candidateSearchProfile = null) => {
      await writeCandidateCrmPersonalArchive(destination, snapshotForExport(), store.exportEntityPages(), exportedAt, candidateSearchProfile);
    },
    conversation: async (conversationId) => {
      const scope = await resolveStoredSubjectScope();
      return store.readConversationDetail(conversationId, scope.spaceIds);
    },
    setAutopilot: async (command) => {
      await start();
      if (!started || disposed) throw new Error("candidate_crm_startup_unavailable");
      await cancelSummaryGeneration("autopilot_active");
      const startsWork = command.action === "resume" || (command.action === "set_mode" && command.mode !== "off");
      if (startsWork) {
        const scope = await resolveSubjectScope();
        const availability = hhScopeAvailability(scope);
        if (hardHhBlocker(availability)) throw new Error(hhScopeError(availability));
      }
      const current = await readCandidateCrmAutopilotControl(store);
      const changingActiveMode = command.action === "set_mode" && current.armed;
      const stopsWork = command.action === "pause" || (command.action === "set_mode" && command.mode === "off");
      const immediateCancellation = stopsWork || changingActiveMode
        ? stopCandidateCrmAutopilot(browser, Number.MAX_SAFE_INTEGER).catch(() => undefined)
        : Promise.resolve();
      if (command.action === "pause") await pauseCandidateCrmAutopilotByUser(store);
      else if (command.action === "resume") await armCandidateCrmAutopilot(store);
      else if (command.action === "set_mode") await writeCandidateCrmAutopilotMode(store, command.mode, command.mode === "off" ? undefined : command.consent);
      if (startsWork) {
        if (changingActiveMode) {
          autopilotLane.epoch += 1;
          await immediateCancellation;
          await cancelAutopilotJobs().catch(() => undefined);
          await autopilotLane.inFlight?.catch(() => undefined);
        }
        void runAutopilot();
      }
      else {
        autopilotLane.epoch += 1;
        if (autopilotLane.timer) clearTimeout(autopilotLane.timer);
        autopilotLane.timer = null;
        autopilotLane.nextWakeAt = null;
        await immediateCancellation;
        await cancelAutopilotJobs().catch(() => undefined);
        await autopilotLane.inFlight?.catch(() => undefined);
      }
    },
    setConversationAutopilot: (conversationId, enabled) =>
      setScopedAutopilot(enabled, (next) => setCandidateCrmConversationAutopilot(store, conversationId, next)),
    setOpportunityAutopilot: (opportunityId, enabled) =>
      setScopedAutopilot(enabled, (next) => setCandidateCrmOpportunityAutopilot(store, opportunityId, next)),
    answerQuestionnaire: async (taskId, answers) => {
      await start();
      if (!started || disposed) throw new Error("candidate_crm_startup_unavailable");
      await cancelSummaryGeneration("autopilot_active");
      await saveCandidateCrmAutopilotClarifications(store, taskId, answers);
      void runAutopilot();
    },
    dismissQuestionnaire: async (taskId) => {
      await start();
      if (!started || disposed) throw new Error("candidate_crm_startup_unavailable");
      await cancelSummaryGeneration("autopilot_active");
      await dismissCandidateCrmQuestionnaire(store, taskId);
      void runAutopilot();
    },
    retryQuestionnaire: async (taskId) => {
      await start();
      if (!started || disposed) throw new Error("candidate_crm_startup_unavailable");
      await cancelSummaryGeneration("autopilot_active");
      if (taskId.startsWith("chat_reply_")) await retryCandidateCrmReply(store, taskId);
      else await retryCandidateCrmQuestionnaire(store, taskId);
      void runAutopilot();
    },
    resolveReply: async (taskId, action, actionHash) => {
      await start();
      if (!started || disposed) throw new Error("candidate_crm_startup_unavailable");
      await cancelSummaryGeneration("autopilot_active");
      autopilotLane.epoch += 1;
      const control = await readCandidateCrmAutopilotControl(store);
      await stopCandidateCrmAutopilot(browser, control.controlEpoch, [taskId]).catch(() => undefined);
      await autopilotLane.inFlight?.catch(() => undefined);
      await resolveCandidateCrmReply(browser, store, taskId, action, actionHash);
      const latestControl = await readCandidateCrmAutopilotControl(store);
      if (!disposed && latestControl.enabled && latestControl.armed) void runAutopilot();
    },
    removeAccountSpace,
    recoverAccountSpaceDeletions: async (removeBrowserData) => {
      const pending = await store.readPendingAccountSpaceDeletions();
      for (const { spaceId } of pending) deletingSpaceIds.add(spaceId);
      const failures: Array<{ spaceId: string; errorCode: string }> = [];
      for (const { spaceId } of pending) {
        try {
          await removeAccountSpace(spaceId, () => removeBrowserData(spaceId));
        } catch (error) {
          const code = error instanceof Error && error.message ? error.message.slice(0, 160) : "account_space_deletion_failed";
          failures.push({ spaceId, errorCode: code });
          onError(error);
        }
      }
      return failures;
    },
    dispose: () => {
      disposed = true;
      autopilotLane.epoch += 1;
      collectionAbort?.abort();
      void browser.cancelPageAgentJobs({ sessionId: "candidate_crm_background", controlEpoch: Number.MAX_SAFE_INTEGER, reason: "pause_session" }).catch(() => undefined);
      void cancelSummaryGeneration("collection_active");
      void cancelCompanyResearch();
      void stopCandidateCrmAutopilot(browser, Number.MAX_SAFE_INTEGER).catch(() => undefined);
      if (collectionLane.timer) clearTimeout(collectionLane.timer);
      if (autopilotLane.timer) clearTimeout(autopilotLane.timer);
      collectionLane.timer = null;
      autopilotLane.timer = null;
      void disarmCandidateCrmAutopilotAfterRestart(store)
        .then((control) => stopCandidateCrmAutopilot(browser, control.controlEpoch))
        .catch(() => undefined);
    },
    shutdown: async () => {
      disposed = true;
      autopilotLane.epoch += 1;
      collectionAbort?.abort();
      try {
        const summaryCancellation = cancelSummaryGeneration("collection_active");
        const researchCancellation = cancelCompanyResearch();
        const collectionCancellation = cancelCollection();
        const immediateCancellation = stopCandidateCrmAutopilot(browser, Number.MAX_SAFE_INTEGER).catch(() => undefined);
        if (collectionLane.timer) clearTimeout(collectionLane.timer);
        if (autopilotLane.timer) clearTimeout(autopilotLane.timer);
        collectionLane.timer = null;
        autopilotLane.timer = null;
        const control = await disarmCandidateCrmAutopilotAfterRestart(store).catch(() => readCandidateCrmAutopilotControl(store));
        await stopCandidateCrmAutopilot(browser, control.controlEpoch).catch(() => undefined);
        await immediateCancellation;
        await summaryCancellation;
        await researchCancellation;
        await collectionCancellation;
        await autopilotLane.inFlight?.catch(() => undefined);
        await store.flush();
      } catch (error) {
        disposed = false;
        if (started) schedule(ACTIVITY_INTERVAL_MS);
        throw error;
      }
    },
  };
}

async function collectCandidateCrm(
  browser: BrowserHost,
  store: CandidateCrmStore,
  collectionKind: CandidateCrmRunProgress["collectionKind"],
  subjectScope: CandidateCrmSubjectScope,
  signal: AbortSignal,
  situationStore?: CandidateCrmSituationStore,
  onDerivedError: (error: unknown) => void = () => undefined,
  chatContinuationOnly = false,
  publishLiveEntities: (entities: readonly CandidateCrmEntityInput[]) => Promise<void> = async () => undefined,
  runtimeTrace?: RuntimeTraceSink,
): Promise<{ retrySoon: boolean; fullContinuation: boolean; hadErrors: boolean; networkFailure: boolean; finishedAt: string; status: CandidateCrmRunSummary["status"] }> {
  signal.throwIfAborted();
  const runId = randomUUID();
  const startedAt = new Date().toISOString();
  const sourceOutcomes = new CandidateCrmSourceOutcomeLedger(startedAt);
  const cutoffAt = new Date(Date.parse(startedAt) - LOOKBACK_DAYS * 86_400_000).toISOString();
  const roster = new Set(browser.operationalRoster().hhSpaceIds);
  const spaces = browser.spaces().filter((space) => space.kind === "hh" && roster.has(space.id) && subjectScope.spaceIds.has(space.id));
  const errors: string[] = [...subjectScope.unavailableSpaceIds].map((spaceId) => `${spaceId}|identity|candidate_crm_hh_identity_unavailable`);
  const continuations: string[] = [];
  const entities: CandidateCrmEntityInput[] = [];
  let progressDetails: Pick<CandidateCrmRunProgress, "detail" | "currentItem" | "discoveredChats" | "visitedChats" | "messagesRead"> = {
    detail: null,
    currentItem: null,
    discoveredChats: 0,
    visitedChats: 0,
    messagesRead: 0,
  };
  let progressStage: CandidateCrmRunProgress["stage"] | null = null;
  runtimeTrace?.({
    event: "candidate_crm_collection_started",
    occurredAt: startedAt,
    sessionId: runId,
    correlationId: runId,
    collectionKind,
    accountCount: spaces.length,
  });
  const progress = async (
    stage: CandidateCrmRunProgress["stage"],
    accountIndex: number,
    completedUnits = 0,
    totalUnits = 0,
    details: Partial<typeof progressDetails> = {},
  ) => {
    if (progressStage !== stage) {
      progressStage = stage;
      progressDetails = { ...progressDetails, detail: stage, currentItem: null };
    }
    progressDetails = { ...progressDetails, ...details };
    const record: CandidateCrmRunProgress = {
      event: "candidate_crm_collection_progress",
      runId,
      startedAt,
      updatedAt: new Date().toISOString(),
      lookbackDays: LOOKBACK_DAYS,
      collectionKind,
      accountIndex,
      accountCount: spaces.length,
      stage,
      completedUnits,
      totalUnits,
      observedEntities: entities.length,
      errorCount: errors.length,
      ...progressDetails,
    };
    await store.writeProgress(record);
    runtimeTrace?.({
      event: "candidate_crm_collection_progress",
      occurredAt: record.updatedAt,
      sessionId: runId,
      correlationId: runId,
      collectionKind,
      stage,
      accountCount: spaces.length,
      completedUnits,
      totalUnits,
      observedEntities: entities.length,
      errorCount: errors.length,
      visitedChats: record.visitedChats,
      messagesRead: record.messagesRead,
    });
  };

  await progress("starting", 0);
  // The collection projection needs live CRM surfaces, not the lifetime corpus of
  // full vacancy evaluations. Those large rows are aggregated by SQLite when a
  // snapshot is read and must not be decrypted again during every hourly refresh.
  const existingCoreEntities = (await Promise.all(([
    "profile", "resume", "negotiation", "resume_view", "chat_summary", "conversation", "sync_checkpoint",
    "conversation_autopilot", "opportunity_autopilot", "questionnaire", "employer_detail", "company_intelligence",
  ] as const).map((entityType) => store.readEntities(entityType, subjectScope.spaceIds)))).flat();
  const messageHistoryRequired = spaces.some((space) =>
    !readCandidateCrmChatSyncCheckpoint(existingCoreEntities, space.id).fullHistoryCompletedAt
    || existingCoreEntities.some((entity) =>
      entity.accountSpaceId === space.id
      && entity.entityType === "conversation"
      && entity.payload.activeOnProvider !== false
      && entity.payload.historyComplete !== true),
  );
  const existingEntities = messageHistoryRequired
    ? [...existingCoreEntities, ...await store.readEntities("message", subjectScope.spaceIds)]
    : existingCoreEntities;
  const priorSummaries = new Map(existingEntities.filter((entity) => entity.entityType === "chat_summary").map((entity) => [entity.entityKey, entity.payload]));
  const priorConversations = new Map(existingEntities.filter((entity) => entity.entityType === "conversation" && entity.payload.activeOnProvider !== false).map((entity) => [entity.entityKey, entity]));

  let networkFailure = false;
  for (const [index, space] of spaces.entries()) {
    signal.throwIfAborted();
    try {
      await collectSpace(browser, space.id, cutoffAt, collectionKind, chatContinuationOnly, priorSummaries, priorConversations, existingEntities, entities, errors, continuations, sourceOutcomes, (stage, completed, total, details) => progress(stage, index + 1, completed, total, details), signal, publishLiveEntities);
    } catch (error) {
      signal.throwIfAborted();
      if (!isCandidateCrmGlobalNetworkError(error)) throw error;
      errors.push(stageError(space.id, "network", error));
      networkFailure = true;
      break;
    }
  }

  signal.throwIfAborted();
  const finishedAt = new Date().toISOString();
  for (const error of errors) sourceOutcomes.recordSerializedError(error);
  const durableEntities = [...new Map(entities.map((entity) => [entity.entityKey, entity])).values()];
  const durableSourceOutcomes = sourceOutcomes.snapshot();
  // A bounded lifetime-history tranche is not an error, but the lifetime corpus
  // remains honestly partial until the scheduled continuation converges.
  const incomplete = errors.length > 0 || continuations.length > 0;
  const status = spaces.length === 0 ? "skipped" : !incomplete ? "completed" : durableSourceOutcomes.some((outcome) => outcome.durableEntities > 0) ? "partial" : "failed";
  await progress("committing", spaces.length);
  await assertHhSubjectsUnchanged(browser, subjectScope.subjectKeys);
  const runSummary = {
    event: "candidate_crm_collection_completed",
    runId,
    startedAt,
    finishedAt,
    lookbackDays: LOOKBACK_DAYS,
    collectionKind,
    accountCount: spaces.length,
    observedEntities: durableEntities.length,
    status,
    errors: [...new Set(errors)].slice(0, 100),
    sourceOutcomes: durableSourceOutcomes,
  } as const;
  const sourceRevisionBeforeCommit = situationStore ? await store.readAnalyticsRevision() : 0;
  await store.commitRun(durableEntities, runSummary);
  runtimeTrace?.({
    event: "candidate_crm_collection_completed",
    occurredAt: finishedAt,
    sessionId: runId,
    correlationId: runId,
    collectionKind,
    collectionStatus: status,
    accountCount: spaces.length,
    observedEntities: durableEntities.length,
    errorCount: runSummary.errors.length,
    visitedChats: progressDetails.visitedChats,
    messagesRead: progressDetails.messagesRead,
  });
  try {
    if (situationStore) {
      const sourceRevision = await store.readAnalyticsRevision();
      situationStore.ingestCrmRun(durableEntities, runSummary, subjectScope.subjectKeys);
      const scopeHash = candidateCrmBackfillScopeHash(subjectScope.subjectKeys);
      const checkpoint = situationStore.readCrmBackfillCheckpoint();
      if (checkpoint?.sourceRevision === sourceRevisionBeforeCommit
        && checkpoint.scopeHash === scopeHash
        && await store.readAnalyticsRevision() === sourceRevision) {
        situationStore.writeCrmBackfillCheckpoint({
          sourceRevision,
          scopeHash,
          updatedAt: new Date().toISOString(),
        });
      }
    }
  } catch (error) {
    onDerivedError(error);
  }
  return {
    retrySoon: continuations.length > 0 || errors.some((error) => error.includes("browser_execution_busy")),
    fullContinuation: continuations.length > 0,
    hadErrors: errors.length > 0,
    networkFailure,
    finishedAt,
    status,
  };
}

export function candidateCrmNetworkRetryDelayMs(consecutiveFailures: number): number {
  const index = Math.max(0, Math.min(NETWORK_RETRY_DELAYS_MS.length - 1, Math.trunc(consecutiveFailures) - 1));
  return NETWORK_RETRY_DELAYS_MS[index];
}

export function candidateCrmPartialFullRetryDelayMs(consecutiveFailures: number): number {
  const exponent = Math.max(0, Math.min(4, Math.trunc(consecutiveFailures) - 1));
  return Math.min(FULL_INTERVAL_MS, 5 * 60_000 * 2 ** exponent);
}

async function assertHhSubjectsUnchanged(browser: BrowserHost, expected: ReadonlyMap<string, string>): Promise<void> {
  for (const [spaceId, subjectKey] of expected) {
    if (await browser.hhSubjectKey(spaceId).catch(() => null) !== subjectKey) throw new Error("candidate_crm_hh_identity_changed");
  }
}

async function collectSpace(
  browser: BrowserHost,
  spaceId: string,
  cutoffAt: string,
  collectionKind: CandidateCrmRunProgress["collectionKind"],
  chatContinuationOnly: boolean,
  priorSummaries: Map<string, Record<string, unknown>>,
  priorConversations: ReadonlyMap<string, CandidateCrmEntityInput>,
  existingEntities: readonly CandidateCrmEntityInput[],
  entities: CandidateCrmEntityInput[],
  errors: string[],
  continuations: string[],
  sourceOutcomes: CandidateCrmSourceOutcomeLedger,
  progress: (
    stage: CandidateCrmRunProgress["stage"],
    completedUnits?: number,
    totalUnits?: number,
    details?: Partial<Pick<CandidateCrmRunProgress, "detail" | "currentItem" | "discoveredChats" | "visitedChats" | "messagesRead">>,
  ) => Promise<void>,
  signal: AbortSignal,
  publishLiveEntities: (entities: readonly CandidateCrmEntityInput[]) => Promise<void>,
): Promise<void> {
  const cutoffMs = Date.parse(cutoffAt);
  const protectedEntityKeys = new Set(existingEntities.map((entity) => entity.entityKey));
  const protectedNegotiationVacancies = new Set(existingEntities.flatMap((entity) => {
    if (entity.accountSpaceId !== spaceId || entity.entityType !== "negotiation") return [];
    const vacancyId = optionalEntityText(entity.payload.vacancyId);
    return vacancyId ? [vacancyId] : [];
  }));
  const appendObservation = (observation: HhCandidateCrmObservation, observationCutoffMs = cutoffMs) => {
    const observed = entitiesFromObservation(spaceId, observation, observationCutoffMs).map((entity) => {
      if (entity.entityType === "chat_summary") {
        const previous = [...entities].reverse().find((candidate) => candidate.entityKey === entity.entityKey)
          ?? existingEntities.find((candidate) => candidate.entityKey === entity.entityKey);
        const detailSyncedLastMessageAt = previous && "detailSyncedLastMessageAt" in previous.payload
          ? optionalEntityText(previous.payload.detailSyncedLastMessageAt)
          : optionalEntityText(previous?.payload.lastMessageAt);
        return {
          ...entity,
          payload: {
            ...entity.payload,
            detailSyncedLastMessageAt,
          },
        };
      }
      if (entity.entityType !== "profile" && entity.entityType !== "resume" && entity.entityType !== "resume_metric_snapshot" && entity.entityType !== "negotiation" && entity.entityType !== "conversation") return entity;
      const previous = [...entities].reverse().find((candidate) => candidate.entityKey === entity.entityKey)
        ?? existingEntities.find((candidate) => candidate.entityKey === entity.entityKey);
      return preserveUnobservedCandidateFields(entity, previous);
    });
    // A partial reader may still contribute newly discovered facts, but it must
    // never replace a durable current/event entity with parser-default nulls.
    const accepted = observation.completeness === "partial"
      ? observed.filter((entity) => {
        if (entity.entityType === "conversation" && observation.surface === "chat" && observation.historyComplete === true) return true;
        if (entity.entityType === "resume_metric_snapshot" || entity.entityType === "chat_summary" || protectedEntityKeys.has(entity.entityKey)) return false;
        const vacancyId = entity.entityType === "negotiation" ? optionalEntityText(entity.payload.vacancyId) : null;
        return !vacancyId || !protectedNegotiationVacancies.has(vacancyId);
      })
      : observed;
    entities.push(...accepted);
    for (const entity of accepted) sourceOutcomes.credit(spaceId, observation.surface, entity);
    for (const entity of accepted) {
      protectedEntityKeys.add(entity.entityKey);
      if (entity.entityType === "negotiation") {
        const vacancyId = optionalEntityText(entity.payload.vacancyId);
        if (vacancyId) protectedNegotiationVacancies.add(vacancyId);
      }
    }
  };

  if (collectionKind === "full" && !chatContinuationOnly) {
    const resumes = new Map<string, Extract<HhCandidateCrmObservation, { surface: "profile" | "resumes" }>["resumes"][number]>();
    try {
      await progress("profile", 0, 1, { detail: "profile", currentItem: null });
      const profile = await collectSurface(browser, spaceId, PROFILE_URL, { surface: "profile", cutoffAt }, sourceOutcomes, signal);
      assertReady(profile);
      if (profile.surface !== "profile") throw new Error("candidate_crm_profile_mismatch");
      recordDiagnostics(profile, errors, spaceId);
      appendObservation(profile);
      for (const resume of profile.resumes) resumes.set(resume.resumeHash, resume);
    } catch (error) {
      signal.throwIfAborted();
      if (isCandidateCrmGlobalNetworkError(error)) throw error;
      errors.push(stageError(spaceId, "profile", error));
    }

    try {
      await progress("resumes", 0, 1, { detail: "resumes", currentItem: null });
      const resumeList = await collectSurface(browser, spaceId, RESUMES_URL, { surface: "resumes", cutoffAt }, sourceOutcomes, signal);
      assertReady(resumeList);
      if (resumeList.surface !== "resumes") throw new Error("candidate_crm_resumes_mismatch");
      recordDiagnostics(resumeList, errors, spaceId);
      appendObservation(resumeList);
      for (const resume of resumeList.resumes) resumes.set(resume.resumeHash, { ...resumes.get(resume.resumeHash), ...resume, historyUrl: resume.historyUrl ?? resumes.get(resume.resumeHash)?.historyUrl ?? null });
      if (resumeList.completeness === "complete" || resumeList.completeness === "empty_confirmed") {
        const currentResumeKeys = new Set(resumeList.resumes.map((resume) => entityKey(spaceId, "resume", resume.resumeHash)));
        for (const resumeHash of [...resumes.keys()]) if (!currentResumeKeys.has(entityKey(spaceId, "resume", resumeHash))) resumes.delete(resumeHash);
        const priorAndCurrent = new Map([...existingEntities, ...entities]
          .filter((entity) => entity.accountSpaceId === spaceId && entity.entityType === "resume")
          .map((entity) => [entity.entityKey, entity]));
        for (const previous of priorAndCurrent.values()) {
          if (previous.accountSpaceId !== spaceId || previous.entityType !== "resume" || currentResumeKeys.has(previous.entityKey)) continue;
          const tombstone: CandidateCrmEntityInput = {
            ...previous,
            observedAt: resumeList.observedAt,
            payload: {
              ...previous.payload,
              providerPresence: "absent",
              providerPresenceObservedAt: resumeList.observedAt,
              activeOnProvider: false,
              unavailableAt: resumeList.observedAt,
              sourceUrl: resumeList.url,
              sourceSurface: resumeList.surface,
              sourceCompleteness: resumeList.completeness,
              parserVersion: resumeList.schemaVersion,
            },
          };
          entities.push(tombstone);
          sourceOutcomes.credit(spaceId, "resumes", tombstone);
        }
      }
    } catch (error) {
      signal.throwIfAborted();
      if (isCandidateCrmGlobalNetworkError(error)) throw error;
      errors.push(stageError(spaceId, "resumes", error));
    }

    const resumeHistories = [...resumes.values()].filter((resume) => Boolean(resume.historyUrl));
    let completedResumeHistories = 0;
    await forEachConcurrent(resumeHistories, CANDIDATE_CRM_WORKER_COUNT, async (resume, workerIndex) => {
      try {
        await progress("resume_history", completedResumeHistories, resumeHistories.length, { detail: "resume_history", currentItem: resume.title });
        let targetUrl: string | null = resume.historyUrl;
        let snapshotComplete = true;
        let snapshotTotalViews: number | null = null;
        let latestHistory: Extract<HhCandidateCrmObservation, { surface: "resume_history" }> | null = null;
        const snapshotViews = new Map<string, CandidateCrmEntityInput>();
        for (let page = 0; targetUrl && page < MAX_DOCUMENT_PAGES; page += 1) {
          const history = await collectSurface(
            browser,
            spaceId,
            targetUrl,
            { surface: "resume_history", cutoffAt, page, resumeHash: resume.resumeHash },
            sourceOutcomes,
            signal,
            CANDIDATE_CRM_WORKER_OWNERS[workerIndex],
          );
          assertReady(history);
          recordDiagnostics(history, errors, spaceId);
          // HH exposes a finite resume-view history. Preserve every available
          // row; LOOKBACK_DAYS governs active analytics, not durable evidence.
          appendObservation(history, Number.NEGATIVE_INFINITY);
          if (history.surface === "resume_history" && history.completeness !== "partial") {
            latestHistory = history;
            snapshotTotalViews ??= history.totalViews;
            if (history.totalViews === null || history.totalViews !== snapshotTotalViews) snapshotComplete = false;
            for (const view of entitiesFromObservation(spaceId, history, Number.NEGATIVE_INFINITY)) {
              if (view.entityType === "resume_view" && view.payload.retracted !== true) snapshotViews.set(view.entityKey, view);
            }
            const beforeMerge = entities.length;
            mergeResumeHistoryMetricsIntoCurrentResume(entities, existingEntities, spaceId, history);
            for (const merged of entities.slice(beforeMerge)) sourceOutcomes.credit(spaceId, "resume_history", merged);
          } else snapshotComplete = false;
          if (history.surface !== "resume_history") {
            targetUrl = null;
            break;
          }
          targetUrl = history.nextPageUrl;
          if (targetUrl && page + 1 >= MAX_DOCUMENT_PAGES) errors.push(stageError(spaceId, "resume_history", new Error("candidate_crm_resume_history_truncated")));
        }
        const observedViews = [...snapshotViews.values()].reduce((total, view) => total + resumeViewEntityCount(view), 0);
        if (snapshotComplete && targetUrl === null && latestHistory && snapshotTotalViews === observedViews) {
          const snapshot = resumeHistorySnapshotEntity(spaceId, latestHistory, snapshotTotalViews, observedViews);
          entities.push(snapshot);
          sourceOutcomes.credit(spaceId, "resume_history", snapshot);
        } else if (latestHistory && targetUrl === null && snapshotTotalViews !== null && snapshotTotalViews !== observedViews) {
          sourceOutcomes.defer(spaceId, "resume_history", "resume_history_count_mismatch");
        }
      } catch (error) {
        signal.throwIfAborted();
        if (isCandidateCrmGlobalNetworkError(error)) throw error;
        errors.push(stageError(spaceId, "resume_history", error));
      } finally {
        completedResumeHistories += 1;
        await progress("resume_history", completedResumeHistories, resumeHistories.length, { detail: "resume_history", currentItem: resume.title });
      }
    });
  }

  if (!chatContinuationOnly) {
    try {
      await progress("negotiations", 0, 0, { detail: "negotiations", currentItem: null });
      const routes = collectionKind === "full" ? FULL_NEGOTIATION_ROUTES.map((query) => `${NEGOTIATIONS_URL}${query}`) : [NEGOTIATIONS_URL];
      let completedPages = 0;
      await forEachConcurrent(routes, CANDIDATE_CRM_WORKER_COUNT, async (route, workerIndex) => {
        let negotiationsUrl: string | null = route;
        for (let page = 0; negotiationsUrl && page < MAX_DOCUMENT_PAGES; page += 1) {
          const negotiations = await collectSurface(
            browser,
            spaceId,
            negotiationsUrl,
            { surface: "negotiations", cutoffAt, page },
            sourceOutcomes,
            signal,
            CANDIDATE_CRM_WORKER_OWNERS[workerIndex],
          );
          assertReady(negotiations);
          if (negotiations.surface !== "negotiations") throw new Error("candidate_crm_negotiations_mismatch");
          if (!negotiations.listRootFound) throw new Error("candidate_crm_negotiations_root_missing");
          recordDiagnostics(negotiations, errors, spaceId);
          appendObservation(negotiations, collectionKind === "full" ? Number.NEGATIVE_INFINITY : cutoffMs);
          completedPages += 1;
          await progress("negotiations", completedPages, completedPages + Math.max(0, negotiations.pageCount - page - 1));
          if (collectionKind !== "full" && negotiations.items.length > 0 && negotiations.items.every((item) => item.activityAt && Date.parse(item.activityAt) < cutoffMs)) break;
          negotiationsUrl = negotiations.nextPageUrl;
          if (negotiationsUrl && page + 1 >= MAX_DOCUMENT_PAGES) errors.push(stageError(spaceId, "negotiations", new Error("candidate_crm_negotiations_truncated")));
        }
      });
    } catch (error) {
      signal.throwIfAborted();
      if (isCandidateCrmGlobalNetworkError(error)) throw error;
      errors.push(stageError(spaceId, "negotiations", error));
    }
  }

  const chatSyncCheckpoint = readCandidateCrmChatSyncCheckpoint(existingEntities, spaceId);
  const initialChatSync = chatSyncCheckpoint.fullHistoryCompletedAt === null;
  const chatById = new Map<string, CandidateCrmChatCandidate>();
  const indexedChatIds = new Set<string>();
  let chatIndexAuthoritative = true;
  let chatIndexFinished = false;
  let chatIndexTotal: number | null | undefined;
  let chatIndexObservedAt = new Date().toISOString();
  try {
    for (let page = 0; page < MAX_INDEX_PAGES; page += 1) {
      // Read index from a neutral page. Unread detail is deliberately opened
      // below: CRM refresh is also the user's inbox sync.
      const index = await collectSurface(browser, spaceId, CHAT_URL, { surface: "chat_index", cutoffAt, page }, sourceOutcomes, signal);
      assertReady(index);
      recordDiagnostics(index, errors, spaceId);
      if (index.surface !== "chat_index") throw new Error("candidate_crm_chat_index_mismatch");
      chatIndexObservedAt = index.observedAt;
      if (index.completeness === "partial") chatIndexAuthoritative = false;
      if (chatIndexTotal === undefined) chatIndexTotal = index.total;
      else if (index.total !== chatIndexTotal) {
        chatIndexAuthoritative = false;
        errors.push(stageError(spaceId, "chat_index", new Error("candidate_crm_chat_index_total_changed")));
      }
      appendObservation(index);
      for (const chat of index.chats) {
        indexedChatIds.add(chat.chatId);
        const summaryKey = entityKey(spaceId, "chat_summary", chat.chatId);
        const conversationKey = entityKey(spaceId, "conversation", chat.chatId);
        const previous = priorSummaries.get(summaryKey) as { detailSyncedLastMessageAt?: unknown; lastMessageAt?: unknown } | undefined;
        const priorConversation = priorConversations.get(conversationKey);
        const historyComplete = priorConversation?.payload.historyComplete === true;
        const previousLastMessageAt = previous && "detailSyncedLastMessageAt" in previous
          ? previous.detailSyncedLastMessageAt
          : previous?.lastMessageAt;
        const reason = candidateCrmChatVisitReason({
          chat,
          checkpoint: chatSyncCheckpoint,
          previousLastMessageAt,
          historyComplete,
        });
        if (reason) {
          chatById.set(chat.chatId, {
            chat,
            historyComplete,
            lastCheckedAt: priorConversation ? Date.parse(priorConversation.observedAt) : Number.NEGATIVE_INFINITY,
            reason,
          });
        }
      }
      if (page === 0 || (page + 1) % 10 === 0 || !index.hasNextPage) {
        await progress("chat_index", page + 1, index.pageCount, {
          detail: "chat_index",
          currentItem: null,
          discoveredChats: indexedChatIds.size,
        });
      }
      if (index.hasNextPage && page + 1 >= MAX_INDEX_PAGES) {
        chatIndexAuthoritative = false;
        errors.push(stageError(spaceId, "chat_index", new Error("candidate_crm_chat_index_truncated")));
      }
      if (!index.hasNextPage || page + 1 >= index.pageCount) {
        chatIndexFinished = !index.hasNextPage;
        break;
      }
    }
  } catch (error) {
    chatIndexAuthoritative = false;
    signal.throwIfAborted();
    if (isCandidateCrmGlobalNetworkError(error)) throw error;
    errors.push(stageError(spaceId, "chat_index", error));
  }

  if (chatIndexFinished && (chatIndexTotal === null || chatIndexTotal === undefined || indexedChatIds.size !== chatIndexTotal)) {
    chatIndexAuthoritative = false;
    errors.push(stageError(spaceId, "chat_index", new Error("candidate_crm_chat_index_count_mismatch")));
  }

  if (chatIndexAuthoritative && chatIndexFinished && indexedChatIds.size === 0) sourceOutcomes.confirmEmpty(spaceId, "chat", chatIndexObservedAt);

  if (collectionKind === "full" && chatIndexAuthoritative && chatIndexFinished) {
    const missingChatIds = new Set(existingEntities.flatMap((entity) => {
      if (entity.accountSpaceId !== spaceId || (entity.entityType !== "chat_summary" && entity.entityType !== "conversation")) return [];
      const chatId = optionalEntityText(entity.payload.chatId);
      return chatId && !indexedChatIds.has(chatId) ? [chatId] : [];
    }));
    for (const chatId of missingChatIds) {
      const summary = existingEntities.find((entity) => entity.accountSpaceId === spaceId && entity.entityType === "chat_summary" && optionalEntityText(entity.payload.chatId) === chatId);
      const conversation = existingEntities.find((entity) => entity.accountSpaceId === spaceId && entity.entityType === "conversation" && optionalEntityText(entity.payload.chatId) === chatId);
      if (summary) {
        const tombstone = { ...summary, observedAt: chatIndexObservedAt, payload: { ...summary.payload, activeOnProvider: false, unreadCount: 0, unavailableAt: chatIndexObservedAt } };
        entities.push(tombstone);
        sourceOutcomes.credit(spaceId, "chat_index", tombstone);
      }
      if (conversation) {
        const tombstone = { ...conversation, observedAt: chatIndexObservedAt, payload: { ...conversation.payload, activeOnProvider: false, unreadCount: 0, unavailableAt: chatIndexObservedAt } };
        entities.push(tombstone);
        sourceOutcomes.credit(spaceId, "chat_index", tombstone);
      }
    }
  }
  const oldestDurableMessageByChat = new Map<string, { messageId: string; createdAt: string }>();
  const rememberOldestMessage = (chatId: string, messageId: string, createdAt: string) => {
    const current = oldestDurableMessageByChat.get(chatId);
    if (!current || Date.parse(createdAt) < Date.parse(current.createdAt) || createdAt === current.createdAt && compareHhProviderIds(messageId, current.messageId) < 0) {
      oldestDurableMessageByChat.set(chatId, { messageId, createdAt });
    }
  };
  for (const candidate of existingEntities) {
    if (candidate.accountSpaceId !== spaceId || candidate.entityType !== "message") continue;
    const chatId = optionalEntityText(candidate.payload.chatId);
    const messageId = optionalEntityText(candidate.payload.messageId);
    const createdAt = optionalEntityText(candidate.payload.createdAt);
    if (chatId && messageId && createdAt) rememberOldestMessage(chatId, messageId, createdAt);
  }

  let processedChats = 0;
  let failedChats = 0;
  let messagesRead = 0;
  const workerChatCounts = Array.from({ length: CANDIDATE_CRM_WORKER_COUNT }, () => 0);
  const candidates = [...chatById.values()].sort(compareCandidateCrmChatCandidate);
  const requiredCandidates = candidates.filter((candidate) => candidate.reason === "required");
  const requiredToVisit = requiredCandidates.slice(0, MAX_CHAT_HISTORY_VISITS_PER_RUN);
  const safetyToVisit = candidates
    .filter((candidate) => candidate.reason === "safety")
    .slice(0, Math.min(MAX_CHAT_SAFETY_VISITS_PER_RUN, MAX_CHAT_HISTORY_VISITS_PER_RUN - requiredToVisit.length));
  const chatsToVisit = [...requiredToVisit, ...safetyToVisit].map((candidate) => candidate.chat);
  const requiredTruncated = requiredCandidates.length > requiredToVisit.length;
  await forEachConcurrent(chatsToVisit, CANDIDATE_CRM_WORKER_COUNT, async (chat, workerIndex) => {
    const conversationKey = entityKey(spaceId, "conversation", chat.chatId);
    const priorConversation = priorConversations.get(conversationKey);
    const liveEntities: CandidateCrmEntityInput[] = [];
    try {
      const acceptConversation = (conversation: HhCandidateCrmObservation) => {
        assertReady(conversation);
        if (conversation.surface !== "chat") throw new Error("candidate_crm_chat_mismatch");
        if (conversation.diagnostics.includes("chat_api_unavailable") && conversation.messages.length === 0) throw new Error("candidate_crm_chat_api_unavailable");
        recordDiagnostics(conversation, errors, spaceId);
        const observationStart = entities.length;
        appendObservation(conversation);
        liveEntities.push(...entities.slice(observationStart));
        messagesRead += conversation.messages.length;
        for (const message of conversation.messages) rememberOldestMessage(chat.chatId, message.messageId, message.createdAt);
      };
      const chatUrl = `${CHAT_URL}/${encodeURIComponent(chat.chatId)}`;
      const recent = await collectSurface(browser, spaceId, chatUrl, {
        surface: "chat",
        cutoffAt,
        chatId: chat.chatId,
        applicantId: chat.currentParticipantId,
        includeAllHistory: initialChatSync || !priorConversation,
        includeLatestBeforeCutoff: Boolean(priorConversation) && chat.unreadCount > 0 && Boolean(chat.lastMessageAt && Date.parse(chat.lastMessageAt) < cutoffMs),
        markAsRead: chat.unreadCount > 0,
      }, sourceOutcomes, signal, CANDIDATE_CRM_WORKER_OWNERS[workerIndex]);
      acceptConversation(recent);
      if (recent.surface === "chat") {
        const summary = [...entities].reverse().find((candidate) => candidate.entityKey === entityKey(spaceId, "chat_summary", chat.chatId))
          ?? existingEntities.find((candidate) => candidate.entityKey === entityKey(spaceId, "chat_summary", chat.chatId));
        if (summary) {
          const readState = {
            ...summary,
            observedAt: recent.observedAt,
            payload: {
              ...summary.payload,
              detailSyncedLastMessageAt: chat.lastMessageAt,
              unreadCount: recent.unreadCount,
            },
          };
          entities.push(readState);
          liveEntities.push(readState);
          sourceOutcomes.credit(spaceId, "chat", readState);
        }
      }
      if ((initialChatSync || priorConversation?.payload.historyComplete !== true) && recent.surface === "chat" && recent.historyComplete !== true) {
        const historyBeforeMessageId = oldestDurableMessageByChat.get(chat.chatId)?.messageId;
        const backfill = await collectSurface(browser, spaceId, chatUrl, {
          surface: "chat",
          cutoffAt,
          chatId: chat.chatId,
          applicantId: chat.currentParticipantId,
          includeAllHistory: true,
          ...(historyBeforeMessageId ? { historyBeforeMessageId } : {}),
        }, sourceOutcomes, signal, CANDIDATE_CRM_WORKER_OWNERS[workerIndex]);
        acceptConversation(backfill);
      }
      const liveBatch = [...new Map(liveEntities.map((entity) => [entity.entityKey, entity])).values()];
      if (liveBatch.length) await publishLiveEntities(liveBatch);
    } catch (error) {
      signal.throwIfAborted();
      if (isCandidateCrmGlobalNetworkError(error)) throw error;
      errors.push(stageError(spaceId, "chat", error));
      failedChats += 1;
    } finally {
      workerChatCounts[workerIndex] = (workerChatCounts[workerIndex] ?? 0) + 1;
      if (workerChatCounts[workerIndex] % CANDIDATE_CRM_CHAT_WORKER_RECYCLE_INTERVAL === 0) {
        browser.releaseBridgeOwner?.("hh", CANDIDATE_CRM_WORKER_OWNERS[workerIndex]!, spaceId);
      }
    }
    processedChats += 1;
    await progress("chat_history", processedChats, chatsToVisit.length, {
      detail: "chat_history",
      currentItem: chat.title ?? chat.subtitle ?? `chat:${chat.chatId}`,
      discoveredChats: indexedChatIds.size,
      visitedChats: processedChats,
      messagesRead,
    });
  });

  const mergedAfterChats = mergeCandidateCrmEntities(existingEntities, entities);
  const conversationByChat = new Map(mergedAfterChats
    .filter((entity) => entity.accountSpaceId === spaceId && entity.entityType === "conversation")
    .map((entity) => [optionalEntityText(entity.payload.chatId), entity]));
  const fullHistoryComplete = chatIndexAuthoritative
    && chatIndexFinished
    && failedChats === 0
    && [...indexedChatIds].every((chatId) => conversationByChat.get(chatId)?.payload.historyComplete === true);
  if (chatIndexAuthoritative && chatIndexFinished && failedChats === 0 && (initialChatSync || !requiredTruncated)) {
    const checkpoint = candidateCrmChatSyncCheckpointEntity({
      spaceId,
      observedAt: chatIndexObservedAt,
      previous: chatSyncCheckpoint,
      fullHistoryComplete,
    });
    entities.push(checkpoint);
    await publishLiveEntities([checkpoint]);
  }
  if (requiredTruncated || initialChatSync && !fullHistoryComplete) {
    const diagnostic = initialChatSync
      ? "candidate_crm_initial_chat_sync_incomplete"
      : "candidate_crm_chat_history_continuation";
    continuations.push(stageError(spaceId, "chat", new Error(diagnostic)));
    sourceOutcomes.defer(spaceId, "chat", diagnostic);
  }

  if (collectionKind === "full" && !chatContinuationOnly) {
    const mergedEntities = mergeCandidateCrmEntities(existingEntities, entities);
    const projection = projectCandidateCrm(mergedEntities.filter(isCandidateCrmProjectionEntity), new Date().toISOString(), new Date().toISOString());
    const controls = new Map(mergedEntities.filter((entity) => entity.accountSpaceId === spaceId && entity.entityType === "company_intelligence")
      .map((entity) => [optionalEntityText(entity.payload.employerId), entity] as const));
    const enrichmentCandidates = projection.companies.flatMap((company) => {
      if (company.accountSpaceId !== spaceId || !company.employerId) return [];
      const control = controls.get(company.employerId)?.payload;
      return [{
        employerId: company.employerId,
        level2Eligible: company.intelligence.level2.eligible,
        hasSnapshot: company.intelligence.level2.status === "ready",
        autoWatch: company.intelligence.level2.autoWatch,
        nextAutoRefreshAt: company.intelligence.level2.nextAutoRefreshAt,
        retryAt: company.intelligence.level2.retryAt,
        manualRefreshRequested: Boolean(optionalEntityText(control?.manualRefreshRequestedAt)),
      }];
    });
    // A manual/full CRM refresh promises a complete local command center. Keep
    // worker concurrency bounded, but do not silently defer eligible companies
    // in arbitrary groups of twenty across hourly refreshes.
    const employerIds = selectCompanyIntelligenceEnrichmentBatch(enrichmentCandidates, new Date().toISOString(), enrichmentCandidates.length);
    let completedEmployers = 0;
    await forEachConcurrent(employerIds, CANDIDATE_CRM_WORKER_COUNT, async (employerId, workerIndex) => {
      const previousControl = controls.get(employerId);
      let enrichmentSurface: "employer" | "employer_vacancies" = "employer";
      try {
        await progress("enrichment", completedEmployers, employerIds.length);
        const observedEmployer = await collectSurface(
          browser,
          spaceId,
          `https://hh.ru/employer/${encodeURIComponent(employerId)}?tab=DESCRIPTION`,
          { surface: "employer", cutoffAt, employerId },
          sourceOutcomes,
          signal,
          CANDIDATE_CRM_WORKER_OWNERS[workerIndex],
        );
        assertReady(observedEmployer);
        recordDiagnostics(observedEmployer, errors, spaceId);
        if (observedEmployer.completeness === "partial") throw new Error("candidate_crm_employer_partial");
        if (observedEmployer.surface !== "employer") throw new Error("candidate_crm_employer_snapshot_mismatch");
        const previousEmployer = [...entities, ...existingEntities].reverse().find((entity) => entity.accountSpaceId === spaceId
          && entity.entityType === "employer_detail" && optionalEntityText(entity.payload.employerId) === employerId);
        const employer = preserveEmployerFields(observedEmployer, previousEmployer?.payload);
        appendObservation(employer);
        const vacancies: HhEmployerVacanciesObservation["vacancies"] = [];
        const vacancyIds = new Set<string>();
        let vacanciesTruncated = false;
        enrichmentSurface = "employer_vacancies";
        for (let page = 0; page < MAX_DOCUMENT_PAGES; page += 1) {
          const target = new URL(`https://hh.ru/employer/${encodeURIComponent(employerId)}`);
          target.searchParams.set("hhtmFrom", "vacancy_search_list");
          target.searchParams.set("tab", "VACANCIES");
          if (page) target.searchParams.set("page", String(page));
          const vacancyPage = await collectSurface(
            browser,
            spaceId,
            target.toString(),
            { surface: "employer_vacancies", cutoffAt, employerId, page },
            sourceOutcomes,
            signal,
            CANDIDATE_CRM_WORKER_OWNERS[workerIndex],
          );
          assertReady(vacancyPage);
          if (vacancyPage.surface !== "employer_vacancies") throw new Error("candidate_crm_employer_vacancies_mismatch");
          recordDiagnostics(vacancyPage, errors, spaceId);
          if (vacancyPage.availabilityState === "hidden_by_applicant") throw new Error("candidate_crm_employer_vacancies_hidden_by_applicant");
          if (vacancyPage.completeness === "partial") throw new Error("candidate_crm_employer_vacancies_partial");
          for (const vacancy of vacancyPage.vacancies) if (!vacancyIds.has(vacancy.vacancyId)) {
            vacancyIds.add(vacancy.vacancyId);
            vacancies.push(vacancy);
          }
          if (!vacancyPage.hasNextPage) break;
          vacanciesTruncated = page + 1 >= MAX_DOCUMENT_PAGES;
        }
        const nextControl = companyIntelligenceSnapshotEntity(spaceId, employer, vacancies, vacanciesTruncated, previousControl);
        entities.push(nextControl);
        sourceOutcomes.credit(spaceId, "employer_vacancies", nextControl);
        controls.set(employerId, nextControl);
      } catch (error) {
        signal.throwIfAborted();
        if (isCandidateCrmGlobalNetworkError(error)) throw error;
        const failureCode = errorCode(error);
        const nextControl = companyIntelligenceFailureEntity(spaceId, employerId, failureCode, previousControl);
        entities.push(nextControl);
        controls.set(employerId, nextControl);
        if (!ADVISORY_COMPANY_FAILURES.has(failureCode)) errors.push(stageError(spaceId, enrichmentSurface, error));
      } finally {
        completedEmployers += 1;
        await progress("enrichment", completedEmployers, employerIds.length);
      }
    });
    if (employerIds.length) await progress("enrichment", employerIds.length, employerIds.length);
  }
}

export function selectEmployerEnrichmentBatch(
  employerIds: readonly (string | null | undefined)[],
  freshEmployerIds: ReadonlySet<string>,
  rotationAt: string,
  limit = MAX_EMPLOYER_ENRICHMENTS_PER_RUN,
): string[] {
  const pending = [...new Set(employerIds.filter((value): value is string => typeof value === "string" && value.length > 0 && !freshEmployerIds.has(value)))];
  const batchSize = Math.max(0, Math.floor(limit));
  if (!batchSize || pending.length <= batchSize) return pending.slice(0, batchSize);
  const timestamp = Date.parse(rotationAt);
  const bucket = Number.isFinite(timestamp) ? Math.floor(timestamp / FULL_INTERVAL_MS) : 0;
  const start = ((bucket * batchSize) % pending.length + pending.length) % pending.length;
  return Array.from({ length: batchSize }, (_, index) => pending[(start + index) % pending.length]!);
}

export type CompanyIntelligenceEnrichmentCandidate = {
  employerId: string;
  level2Eligible: boolean;
  hasSnapshot: boolean;
  autoWatch: boolean;
  nextAutoRefreshAt: string | null;
  retryAt: string | null;
  manualRefreshRequested: boolean;
};

export function selectCompanyIntelligenceEnrichmentBatch(candidates: readonly CompanyIntelligenceEnrichmentCandidate[], now: string, limit = MAX_EMPLOYER_ENRICHMENTS_PER_RUN): string[] {
  const nowMs = Date.parse(now);
  const retryDue = (candidate: CompanyIntelligenceEnrichmentCandidate) => !candidate.retryAt || !Number.isFinite(Date.parse(candidate.retryAt)) || Date.parse(candidate.retryAt) <= nowMs;
  return [...candidates]
    .filter((candidate) => candidate.manualRefreshRequested
      || candidate.level2Eligible && !candidate.hasSnapshot && retryDue(candidate)
      || candidate.autoWatch && (!candidate.nextAutoRefreshAt || Date.parse(candidate.nextAutoRefreshAt) <= nowMs))
    .sort((left, right) => Number(right.manualRefreshRequested) - Number(left.manualRefreshRequested)
      || Number(right.level2Eligible && !right.hasSnapshot) - Number(left.level2Eligible && !left.hasSnapshot)
      || left.employerId.localeCompare(right.employerId, "en", { numeric: true }))
    .slice(0, Math.max(0, Math.floor(limit)))
    .map((candidate) => candidate.employerId);
}

async function collectSurface(
  browser: BrowserHost,
  spaceId: string,
  targetUrl: string,
  payload: Pick<HhCollectCandidateCrmCommand, "surface" | "cutoffAt"> & Partial<HhCollectCandidateCrmCommand>,
  sourceOutcomes: CandidateCrmSourceOutcomeLedger,
  signal: AbortSignal,
  ownerKey = CANDIDATE_CRM_DEFAULT_OWNER,
): Promise<HhCandidateCrmObservation> {
  signal.throwIfAborted();
  try {
  const operationId = `candidate_crm_${payload.surface}_${Date.now()}_${randomUUID().slice(0, 8)}`;
  const command: HhCollectCandidateCrmCommand = {
    commandId: HH_COMMAND_IDS.collectCandidateCrm,
    operationId,
    sessionId: "candidate_crm_background",
    correlationId: operationId,
    ...payload,
  };
  const envelope: BridgeJobEnvelope<HhCollectCandidateCrmCommand> = {
    bridgeJobId: `hh_electron_${operationId}`,
    sessionId: command.sessionId,
    correlationId: command.correlationId,
    commandId: command.commandId,
    tabId: 0,
    executionWorld: "isolated",
    frameMetadata: { tabId: 0, executionWorld: "isolated" },
    timeoutMs: payload.surface === "chat" ? 120_000 : 60_000,
    cancellation: { cancellationKey: operationId },
    attempt: 1,
    diagnostics: { target: "hh", purpose: "candidate_crm" },
    payload: command,
    createdAt: new Date().toISOString(),
  };
  const result = await browser.runBridge("hh", targetUrl, envelope, ownerKey, spaceId, "hh", true);
  signal.throwIfAborted();
  const adapter = result.adapterCommandResult as { kind?: unknown; observation?: unknown } | undefined;
  const observation = adapter?.kind === "success" ? adapter.observation as Partial<HhCandidateCrmObservation> : undefined;
  if (result.status !== "succeeded" || observation?.observationName !== "candidate_crm_observed" || observation.surface !== payload.surface) throw new Error("candidate_crm_page_agent_failed");
  const readyObservation = observation as HhCandidateCrmObservation;
  if (readyObservation.status === "ready") sourceOutcomes.observe(spaceId, readyObservation, []);
  else sourceOutcomes.fail(spaceId, payload.surface, `candidate_crm_hh_${readyObservation.status}`);
  return readyObservation;
  } catch (error) {
    signal.throwIfAborted();
    sourceOutcomes.fail(spaceId, payload.surface, errorCode(error));
    throw error;
  }
}

async function forEachConcurrent<T>(
  items: readonly T[],
  limit: number,
  visit: (item: T, workerIndex: number) => Promise<void>,
): Promise<void> {
  let nextIndex = 0;
  let stopped = false;
  const worker = async (workerIndex: number) => {
    while (!stopped && nextIndex < items.length) {
      const itemIndex = nextIndex;
      nextIndex += 1;
      try {
        await visit(items[itemIndex]!, workerIndex);
      } catch (error) {
        stopped = true;
        throw error;
      }
    }
  };
  const results = await Promise.allSettled(Array.from({ length: Math.min(limit, items.length) }, (_, workerIndex) => worker(workerIndex)));
  const failure = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
  if (failure) throw failure.reason;
}

function compareCandidateCrmChatPriority(left: HhChatIndexItem, right: HhChatIndexItem): number {
  const unread = Number(right.unreadCount > 0) - Number(left.unreadCount > 0);
  if (unread !== 0) return unread;
  const leftTime = left.lastMessageAt ? Date.parse(left.lastMessageAt) : Number.NEGATIVE_INFINITY;
  const rightTime = right.lastMessageAt ? Date.parse(right.lastMessageAt) : Number.NEGATIVE_INFINITY;
  const recent = (Number.isFinite(rightTime) ? rightTime : Number.NEGATIVE_INFINITY)
    - (Number.isFinite(leftTime) ? leftTime : Number.NEGATIVE_INFINITY);
  return recent || compareHhProviderIds(left.chatId, right.chatId);
}

function compareCandidateCrmChatCandidate(left: CandidateCrmChatCandidate, right: CandidateCrmChatCandidate): number {
  if (left.reason !== right.reason) return left.reason === "required" ? -1 : 1;
  const unread = Number(right.chat.unreadCount > 0) - Number(left.chat.unreadCount > 0);
  if (unread !== 0) return unread;
  const incomplete = Number(left.historyComplete) - Number(right.historyComplete);
  if (incomplete !== 0) return incomplete;
  const leftCheckedAt = Number.isFinite(left.lastCheckedAt) ? left.lastCheckedAt : Number.NEGATIVE_INFINITY;
  const rightCheckedAt = Number.isFinite(right.lastCheckedAt) ? right.lastCheckedAt : Number.NEGATIVE_INFINITY;
  if (leftCheckedAt !== rightCheckedAt) return leftCheckedAt < rightCheckedAt ? -1 : 1;
  return compareCandidateCrmChatPriority(left.chat, right.chat);
}

function entitiesFromObservation(spaceId: string, observation: HhCandidateCrmObservation, cutoffMs: number): CandidateCrmEntityInput[] {
  const source = { sourceUrl: observation.url, sourceSurface: observation.surface, sourceCompleteness: observation.completeness, parserVersion: observation.schemaVersion };
  const observationDay = observation.observedAt.slice(0, 10);
  const entity = (entityType: CandidateCrmEntityType, id: string, payload: Record<string, unknown>): CandidateCrmEntityInput => ({
    entityKey: entityKey(spaceId, entityType, id),
    entityType,
    accountSpaceId: spaceId,
    observedAt: observation.observedAt,
    payload: { payloadSchemaVersion: 1, ...payload, ...source },
  });
  if (observation.surface === "profile" || observation.surface === "resumes") {
    const resumeEntities = observation.resumes.flatMap((resume) => [
      entity("resume", resume.resumeHash, {
        ...resume,
        providerPresence: "listed",
        providerPresenceObservedAt: observation.observedAt,
        activeOnProvider: true,
        unavailableAt: null,
      }),
      ...resume.metrics.map((metric) => entity("resume_metric_snapshot", `${resume.resumeHash}:${observation.surface}:${observationDay}:${metric.metricWindow}`, {
        resumeHash: resume.resumeHash,
        capturedAt: observation.observedAt,
        metric,
      })),
    ]);
    return observation.surface === "profile"
      ? [entity("profile", "current", observation.profile), ...resumeEntities]
      : resumeEntities;
  }
  // Negotiations are lifetime opportunity state, not a rolling activity feed.
  // The collector deliberately walks every HH state/archive route during a full
  // refresh; applying the message/view lookback here would silently discard old
  // applications on a user's first CRM sync.
  if (observation.surface === "negotiations") return observation.items
    // Vacancy ID is present in both DOM-only and rich initial-state reads. Using
    // it as the durable key lets a later topicId enrich the same application
    // instead of creating a second opportunity beside the fallback row.
    .map((item) => entity("negotiation", item.vacancyId, item));
  if (observation.surface === "resume_history") {
    const metricValues = [
      ...(observation.newViews === null ? [] : [{ metricWindow: "new", views: observation.newViews }]),
      ...(observation.totalViews === null ? [] : [{ metricWindow: "all_time", views: observation.totalViews }]),
    ];
    const views = observation.days.flatMap((day) => {
      if (day.date && Date.parse(day.date) < cutoffMs) return [];
      return day.views.flatMap((view) => {
        const employerKey = view.employerId ?? shortHash(view.employerName);
        const exact = view.times.map((time, index) => entity("resume_view", `${observation.resumeHash}:${day.date ?? day.dateLabel}:${employerKey}:${time}:${index}`, {
          resumeHash: observation.resumeHash,
          date: day.date,
          dateLabel: day.dateLabel,
          precision: "exact",
          view: { ...view, count: 1, time, times: [time] },
        }));
        const remainder = Math.max(0, view.count - view.times.length);
        const groupedCount = exact.length === 0 ? view.count : remainder;
        // Always emit the stable grouped key. A later expansion can disclose all
        // exact times; the zero/retracted row then overwrites and removes the old
        // undisclosed remainder instead of leaving a ghost count behind.
        return [
          ...exact,
          entity("resume_view", `${observation.resumeHash}:${day.date ?? day.dateLabel}:${employerKey}:grouped`, {
            resumeHash: observation.resumeHash,
            date: day.date,
            dateLabel: day.dateLabel,
            precision: "grouped",
            retracted: groupedCount === 0,
            view: { ...view, count: groupedCount, time: null, times: [] },
          }),
        ];
      });
    });
    return [
      ...(metricValues.length ? [entity("resume_metric_snapshot", `${observation.resumeHash}:resume_history:${observationDay}`, {
        resumeHash: observation.resumeHash,
        capturedAt: observation.observedAt,
        metrics: metricValues,
      })] : []),
      ...views,
    ];
  }
  if (observation.surface === "chat_index") return observation.chats.map((chat) => entity("chat_summary", chat.chatId, { ...chat, activeOnProvider: true, unavailableAt: null }));
  if (observation.surface === "employer") return [entity("employer_detail", observation.employerId, observation)];
  if (observation.surface === "employer_vacancies") return [];
  const { messages, ...conversation } = observation;
  return [
    entity("conversation", observation.chatId, { ...conversation, activeOnProvider: true, unavailableAt: null }),
    ...messages.map((message) => entity("message", `${observation.chatId}:${message.messageId}`, message)),
  ];
}

function mergeResumeHistoryMetricsIntoCurrentResume(
  entities: CandidateCrmEntityInput[],
  existingEntities: readonly CandidateCrmEntityInput[],
  spaceId: string,
  observation: Extract<HhCandidateCrmObservation, { surface: "resume_history" }>,
): void {
  const key = entityKey(spaceId, "resume", observation.resumeHash);
  const current = [...entities].reverse().find((entity) => entity.entityKey === key)
    ?? existingEntities.find((entity) => entity.entityKey === key);
  if (!current) return;
  const metrics = new Map<string, Record<string, unknown>>();
  if (Array.isArray(current.payload.metrics)) for (const value of current.payload.metrics) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const metric = value as Record<string, unknown>;
    if (typeof metric.metricWindow === "string") metrics.set(metric.metricWindow, metric);
  }
  if (observation.newViews !== null) metrics.set("new", { metricWindow: "new", impressions: null, views: observation.newViews, invitationsPrimary: null, invitationsSecondary: null, suitableVacancies: null, rawDisplay: null });
  if (observation.totalViews !== null) metrics.set("all_time", { metricWindow: "all_time", impressions: null, views: observation.totalViews, invitationsPrimary: null, invitationsSecondary: null, suitableVacancies: null, rawDisplay: null });
  entities.push({
    ...current,
    observedAt: observation.observedAt,
    payload: { ...current.payload, metrics: [...metrics.values()], resumeHistoryMetricsCapturedAt: observation.observedAt },
  });
}

function resumeHistorySnapshotEntity(
  spaceId: string,
  observation: Extract<HhCandidateCrmObservation, { surface: "resume_history" }>,
  historyTotalViews: number,
  historyObservedViews: number,
): CandidateCrmEntityInput {
  return {
    entityKey: entityKey(spaceId, "resume_metric_snapshot", `${observation.resumeHash}:resume_history_snapshot`),
    entityType: "resume_metric_snapshot",
    accountSpaceId: spaceId,
    observedAt: observation.observedAt,
    payload: {
      payloadSchemaVersion: 1,
      resumeHash: observation.resumeHash,
      capturedAt: observation.observedAt,
      historySnapshotComplete: true,
      historyTotalViews,
      historyObservedViews,
      sourceUrl: observation.url,
      sourceSurface: observation.surface,
      sourceCompleteness: observation.completeness,
      parserVersion: observation.schemaVersion,
    },
  };
}

function resumeViewEntityCount(entity: CandidateCrmEntityInput): number {
  const view = entity.payload.view;
  if (!view || typeof view !== "object" || Array.isArray(view)) return 0;
  const count = Number((view as Record<string, unknown>).count);
  return Number.isSafeInteger(count) && count > 0 ? count : 0;
}

function entityKey(spaceId: string, entityType: CandidateCrmEntityType, id: string): string {
  return `${spaceId}:${entityType}:${id}`;
}

function shortHash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

function mergeCandidateCrmEntities(existing: readonly CandidateCrmEntityInput[], next: readonly CandidateCrmEntityInput[]): CandidateCrmEntityInput[] {
  const merged = new Map(existing.map((entity) => [entity.entityKey, entity]));
  for (const entity of next) merged.set(entity.entityKey, entity);
  return [...merged.values()];
}

function isCandidateCrmProjectionEntity(entity: CandidateCrmEntityInput): entity is CandidateCrmSourceEntity {
  return entity.entityType === "profile" || entity.entityType === "resume" || entity.entityType === "resume_metric_snapshot" || entity.entityType === "negotiation" || entity.entityType === "resume_view"
    || entity.entityType === "chat_summary" || entity.entityType === "conversation" || entity.entityType === "message" || entity.entityType === "conversation_autopilot"
    || entity.entityType === "opportunity_autopilot" || entity.entityType === "questionnaire" || entity.entityType === "vacancy_evaluation"
    || entity.entityType === "employer_detail" || entity.entityType === "company_intelligence";
}

function companyIntelligenceSnapshotEntity(
  spaceId: string,
  employer: HhEmployerObservation,
  vacancies: HhEmployerVacanciesObservation["vacancies"],
  vacanciesTruncated: boolean,
  previous?: CandidateCrmEntityInput,
): CandidateCrmEntityInput {
  const observedAt = employer.observedAt;
  const previousPayload = previous?.payload ?? {};
  const currentVacancies = vacancies.slice(0, 2_500).sort((left, right) => left.vacancyId.localeCompare(right.vacancyId, "en", { numeric: true }));
  const snapshotFacts = {
    name: employer.name,
    descriptionText: employer.descriptionText,
    detailsText: employer.detailsText,
    siteUrl: employer.siteUrl,
    address: employer.address,
    industries: employer.industries,
    category: employer.category,
    rating: employer.rating,
    reviewCount: employer.reviewCount,
    recommendation: employer.recommendation,
    vacancyCount: employer.vacancyCount,
    badges: employer.badges,
    vacancies: currentVacancies,
  };
  const contentHash = `sha256:${createHash("sha256").update(JSON.stringify(snapshotFacts)).digest("hex")}`;
  const history = Array.isArray(previousPayload.snapshotHistory) ? previousPayload.snapshotHistory.filter((item) => item && typeof item === "object").slice(-179) as Record<string, unknown>[] : [];
  if (optionalEntityText(previousPayload.lastSnapshotHash) !== contentHash) {
    const brief = { date: observedAt.slice(0, 10), observedAt, contentHash, vacancyCount: employer.vacancyCount, collectedVacancyCount: currentVacancies.length, rating: employer.rating, siteUrl: employer.siteUrl };
    const sameDay = history.findIndex((item) => item.date === brief.date);
    if (sameDay >= 0) history[sameDay] = brief;
    else history.push(brief);
  }
  const autoWatch = previousPayload.autoWatch === true;
  return {
    entityKey: `${spaceId}:company_intelligence:${employer.employerId}`,
    entityType: "company_intelligence",
    accountSpaceId: spaceId,
    observedAt,
    payload: {
      ...previousPayload,
      schemaVersion: 1,
      employerId: employer.employerId,
      employerName: employer.name ?? optionalEntityText(previousPayload.employerName),
      autoWatch,
      manualRefreshRequestedAt: null,
      firstSnapshotAt: optionalEntityText(previousPayload.firstSnapshotAt) ?? observedAt,
      lastSnapshotAt: observedAt,
      lastSnapshotHash: contentHash,
      nextAutoRefreshAt: autoWatch ? new Date(Date.parse(observedAt) + COMPANY_WATCH_INTERVAL_MS).toISOString() : null,
      nextSnapshotAttemptAt: null,
      currentVacancies,
      currentVacancyCount: currentVacancies.length,
      currentVacanciesTruncated: vacanciesTruncated || vacancies.length > currentVacancies.length,
      snapshotHistory: history,
      lastSnapshotError: null,
      updatedAt: observedAt,
    },
  };
}

function preserveEmployerFields(employer: HhEmployerObservation, previous?: Record<string, unknown>): HhEmployerObservation {
  if (!previous) return employer;
  const descriptionFound = employer.descriptionFound ?? Boolean(employer.descriptionText);
  const detailsFound = employer.detailsFound ?? Boolean(employer.detailsText);
  // HH renders the prose and the company-info panel independently. A lazy or
  // transiently missing half must not erase the last known half of the company
  // record merely because the other half proved that the page itself loaded.
  return {
    ...employer,
    name: employer.name ?? preservedText(previous.name),
    descriptionText: descriptionFound ? employer.descriptionText : preservedText(previous.descriptionText) ?? employer.descriptionText,
    detailsText: detailsFound ? employer.detailsText : preservedText(previous.detailsText) ?? employer.detailsText,
    siteUrl: employer.siteUrl ?? preservedText(previous.siteUrl),
    logoUrl: employer.logoUrl ?? preservedText(previous.logoUrl),
    address: employer.address ?? preservedText(previous.address),
    industries: employer.industries ?? preservedText(previous.industries),
    category: employer.category ?? preservedText(previous.category),
    rating: employer.rating ?? preservedText(previous.rating),
    reviewCount: employer.reviewCount ?? preservedText(previous.reviewCount),
    recommendation: employer.recommendation ?? preservedText(previous.recommendation),
    vacancyCount: employer.vacancyCount ?? (typeof previous.vacancyCount === "number" && Number.isSafeInteger(previous.vacancyCount) ? previous.vacancyCount : null),
    badges: employer.badges.length ? employer.badges : Array.isArray(previous.badges)
      ? previous.badges.filter((badge): badge is string => typeof badge === "string").slice(0, 200)
      : [],
  };
}

function preserveUnobservedCandidateFields(entity: CandidateCrmEntityInput, previous?: CandidateCrmEntityInput): CandidateCrmEntityInput {
  if (!previous) return entity;
  const presence = entity.payload.fieldPresence;
  let payload = entity.payload;
  if (presence && typeof presence === "object" && !Array.isArray(presence)) {
    payload = { ...previous.payload, ...entity.payload };
    for (const [field, observed] of Object.entries(presence as Record<string, unknown>)) {
      if (observed !== true && Object.hasOwn(previous.payload, field)) payload[field] = previous.payload[field];
    }
  }
  if (entity.entityType === "resume") payload = { ...payload, metrics: preserveUnobservedResumeMetrics(payload.metrics, previous.payload.metrics) };
  if (entity.entityType === "resume_metric_snapshot") {
    const metric = candidateMetricRecord(payload.metric);
    const previousMetric = candidateMetricRecord(previous.payload.metric);
    if (metric && previousMetric) payload = { ...payload, metric: preserveUnobservedResumeMetric(metric, previousMetric) };
    if (Array.isArray(payload.metrics) && Array.isArray(previous.payload.metrics)) payload = { ...payload, metrics: preserveUnobservedResumeMetrics(payload.metrics, previous.payload.metrics) };
    if (typeof payload.metricWindow === "string" && typeof previous.payload.metricWindow === "string") payload = preserveUnobservedResumeMetric(payload, previous.payload);
  }
  return { ...entity, payload };
}

const RESUME_METRIC_FIELDS = ["impressions", "views", "invitationsPrimary", "invitationsSecondary", "suitableVacancies", "rawDisplay"] as const;

function preserveUnobservedResumeMetrics(next: unknown, previous: unknown): unknown {
  if (!Array.isArray(next) || !Array.isArray(previous)) return next;
  const byWindow = new Map<string, Record<string, unknown>>();
  for (const candidate of previous) {
    const metric = candidateMetricRecord(candidate);
    if (typeof metric?.metricWindow === "string") byWindow.set(metric.metricWindow, metric);
  }
  for (const candidate of next) {
    const metric = candidateMetricRecord(candidate);
    if (typeof metric?.metricWindow !== "string") continue;
    const prior = byWindow.get(metric.metricWindow);
    byWindow.set(metric.metricWindow, prior ? preserveUnobservedResumeMetric(metric, prior) : metric);
  }
  return [...byWindow.values()];
}

function preserveUnobservedResumeMetric(next: Record<string, unknown>, previous: Record<string, unknown>): Record<string, unknown> {
  const nextPresence = candidateMetricRecord(next.fieldPresence);
  const previousPresence = candidateMetricRecord(previous.fieldPresence);
  const mergedPresence: Record<string, unknown> = { ...previousPresence, ...nextPresence };
  const merged = { ...previous, ...next };
  for (const field of RESUME_METRIC_FIELDS) {
    const nextObserved = nextPresence ? nextPresence[field] === true : next[field] !== null && next[field] !== undefined;
    const previousObserved = previousPresence ? previousPresence[field] === true : previous[field] !== null && previous[field] !== undefined;
    if (nextObserved) merged[field] = Object.hasOwn(next, field) ? next[field] : null;
    else if (Object.hasOwn(previous, field)) merged[field] = previous[field];
    mergedPresence[field] = nextObserved || previousObserved;
  }
  return { ...merged, fieldPresence: mergedPresence };
}

function candidateMetricRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function preservedText(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function companyIntelligenceFailureEntity(
  spaceId: string,
  employerId: string,
  failureCode: string,
  previous?: CandidateCrmEntityInput,
): CandidateCrmEntityInput {
  const observedAt = new Date().toISOString();
  const previousPayload = previous?.payload ?? {};
  const autoWatch = previousPayload.autoWatch === true;
  const retryAt = new Date(Date.parse(observedAt) + COMPANY_WATCH_INTERVAL_MS).toISOString();
  return {
    entityKey: `${spaceId}:company_intelligence:${employerId}`,
    entityType: "company_intelligence",
    accountSpaceId: spaceId,
    observedAt,
    payload: {
      ...previousPayload,
      schemaVersion: 1,
      employerId,
      autoWatch,
      manualRefreshRequestedAt: null,
      nextSnapshotAttemptAt: retryAt,
      nextAutoRefreshAt: autoWatch ? retryAt : null,
      lastSnapshotError: failureCode,
      updatedAt: observedAt,
    },
  };
}

function assertReady(observation: HhCandidateCrmObservation): void {
  if (observation.status !== "ready") throw new Error(`candidate_crm_hh_${observation.status}`);
}

function recordDiagnostics(observation: HhCandidateCrmObservation, errors: string[], spaceId: string): void {
  // Missing optional resource records do not invalidate the chat or its
  // messages. Preserve that warning in the observation payload without making
  // every otherwise healthy full refresh partial forever.
  const fatalDiagnostics = observation.diagnostics.filter((diagnostic) => !ADVISORY_CRM_DIAGNOSTICS.has(diagnostic));
  errors.push(...fatalDiagnostics.map((diagnostic) => stageError(spaceId, observation.surface, new Error(`candidate_crm_${diagnostic}`))));
  if (observation.completeness === "partial"
    && observation.surface !== "employer"
    && observation.surface !== "employer_vacancies"
    && fatalDiagnostics.length === 0
    && !observation.diagnostics.some((diagnostic) => ADVISORY_CRM_DIAGNOSTICS.has(diagnostic))) {
    errors.push(stageError(spaceId, observation.surface, new Error(`candidate_crm_${observation.surface}_partial`)));
  }
}

function stageError(spaceId: string, stage: HhCandidateCrmObservation["surface"] | "network", error: unknown): string {
  return `${spaceId}|${stage}|${errorCode(error)}`;
}

function errorCode(error: unknown): string {
  const networkCode = candidateCrmAutopilotErrorCode(error);
  if (/^err_[a-z0-9_]+$/u.test(networkCode)) return networkCode;
  const message = error instanceof Error ? error.message : "candidate_crm_collection_failed";
  return /^[a-z0-9_]{1,120}$/u.test(message) ? message : "candidate_crm_collection_failed";
}

function strongerReason(current: CandidateCrmRunReason | null, next: CandidateCrmRunReason): CandidateCrmRunReason {
  const rank: Record<CandidateCrmRunReason, number> = { scheduled: 0, resume: 1, manual: 2 };
  return !current || rank[next] > rank[current] ? next : current;
}

function optionalEntityText(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= 512 ? value : null;
}

async function autoApplyOwnsBrowser(runtimeStore?: RuntimeSessionStore): Promise<boolean> {
  if (!runtimeStore) return false;
  const activeSessionId = await runtimeStore.readActiveSessionId();
  if (!activeSessionId) return false;
  const state = await runtimeStore.readSession(activeSessionId);
  if (!state) return false;
  if (state.turboRuntime?.enabled && state.hhVacancyTerminals.length < state.queue.length) return true;
  return state.sessionState !== "planned"
    && state.sessionState !== "start_blocked"
    && state.sessionState !== "paused_by_user"
    && state.sessionState !== "restarted_by_user"
    && state.sessionState !== "done"
    && state.sessionState !== "done_with_unresolved_items"
    && state.sessionState !== "failed_with_unresolved_action";
}

async function candidateCrmDeepSeekSettings(runtimeStore?: RuntimeSessionStore): Promise<DeepSeekSettings> {
  if (!runtimeStore) return DEFAULT_DEEPSEEK_SETTINGS;
  const activeSessionId = await runtimeStore.readActiveSessionId();
  if (!activeSessionId) return DEFAULT_DEEPSEEK_SETTINGS;
  return (await runtimeStore.readSession(activeSessionId))?.sessionSnapshot?.deepSeekSettings ?? DEFAULT_DEEPSEEK_SETTINGS;
}

function candidateCrmSummaryFailureReason(error: unknown): NonNullable<CandidateCrmSummaryGeneration["reason"]> {
  const code = error instanceof Error ? error.message : "candidate_crm_daily_digest_invalid";
  if (code === "browser_execution_busy") return "browser_busy";
  if (code.includes("deepseek_missing")
    || code.includes("deepseek_failed")
    || code.includes("deepseek_document")
    || /^(?:browser_(?:background_work_suspended|terminal_safe_mode|health_inspection_cancelled)|page_agent_(?:unavailable|timeout|renderer_gone|web_contents_destroyed|send_failed)|runtime_(?:page_unavailable|owned_page_missing|target_blocked|target_not_open))$/u.test(code)
    || /\bERR_(?:INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|NETWORK_CHANGED|CONNECTION_[A-Z0-9_]+|PROXY_[A-Z0-9_]+|TUNNEL_[A-Z0-9_]+)\b/u.test(code)) return "deepseek_unavailable";
  return "invalid_response";
}

export async function scheduleNextAutopilotWake(store: CandidateCrmStore, schedule: (delayMs: number) => void, accountSpaceIds?: ReadonlySet<string>): Promise<void> {
  const control = await readCandidateCrmAutopilotControl(store);
  if (!control.enabled || !control.armed) return;
  const [questionnaire, replies] = await Promise.all([
    readCandidateCrmAutopilotSnapshot(store, false, null, accountSpaceIds),
    readCandidateCrmReplyTasks(store, accountSpaceIds),
  ]);
  const candidates = [
    ...questionnaire.tasks.filter((task) => ["detected", "reading", "answering", "filling", "retry_wait"].includes(task.status) || (task.status === "submission_uncertain" && Boolean(task.nextAttemptAt))),
    ...replies.filter((task) => ["detected", "answering", "retry_wait"].includes(task.status)),
  ];
  if (!candidates.length) return;
  const now = Date.now();
  const due = candidates.map((task) => task.nextAttemptAt ? Date.parse(task.nextAttemptAt) : now).filter(Number.isFinite);
  schedule(Math.max(1_000, Math.min(...due) - now));
}
