import { HH_COMMAND_IDS } from "../../adapters/hh/contracts/hhCommandIds";
import { DEEPSEEK_COMMAND_IDS } from "../../adapters/deepseek/contracts/deepseekCommandIds";
import { isDeepSeekProviderBusyInstantReason, isDeepSeekProviderRateLimitReason, providerHealthStatusForDeepSeekAdapterFailure, shouldParkDeepSeekProviderInterruptionImmediately } from "../../adapters/deepseek/contracts/deepSeekProviderInterruptionPolicy";
import { buildHhResponseMatrix } from "../../adapters/hh/contracts/HhResponseMatrix";
import { canonicalHhVacancyUrl } from "../../adapters/hh/contracts/hhUrl";
import type { RuntimeEventRecord } from "../contracts/RuntimeEventRecord";
import type { AdapterCommandResult, AdapterDiagnostics } from "../contracts/AdapterCommandResult";
import type { DeepSeekRunStageCommand } from "../../adapters/deepseek/contracts/deepseekCommands";
import type { BoundStableAnswer } from "../../adapters/deepseek/contracts/deepseekObservations";
import type { HhResponseFlowObservation } from "../../adapters/hh/response/HhResponseFlowObservation";
import type { HhNativeTestObservation } from "../../adapters/hh/page-recognition/response-fill/readHhNativeTest";
import type { HhPort } from "../ports/HhPort";
import type { AiProviderPort } from "../ports/AiProviderPort";
import type { RuntimeState } from "../state/RuntimeState";
import type { AiAttemptRecord } from "../ai-queue";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import type { WorkflowEffect } from "./effectTypes";
import { buildResponseSafetyEvidenceChain } from "../response-safety/responseSafetyEvidenceChain";
import { buildBlockedBySafetyLedgerRecord } from "../response-engine/responseLedgerCommitter";
import { buildManualResponseLedgerRecord, buildResponseLedgerRecordFromOutcomeLedgerRecord, type ResponseLedgerOutcome, type ResponseLedgerRecord } from "../ledgers/ResponseLedger";
import type { SubmitEvidenceRecord } from "../response-safety/SubmitEvidenceRecord";
import { acceptCurrentBrowserContextObservation } from "../integration-readiness/CurrentBrowserContextResolution";
import { freezeHhVacancyQueue, type RuntimeHhQueueCandidate } from "../hh-queue/freezeHhVacancyQueue";
import type { HhSearchPageObservation } from "../../adapters/hh/contracts/hhObservations";
import type { VacancyRef } from "../../domain/vacancy/VacancyRef";
import type { VacancySnapshot } from "../../domain/vacancy/VacancySnapshot";
import type { SourceInput } from "../../domain/source/SourceInput";
import type { CandidateKnowledgeFact } from "../../domain/profile/CandidateProfile";
import type { PriorVacancyWork, RouteResponsePolicy } from "../../domain/session/SessionSnapshot";
import type { Stage1RouteFitCapsule } from "../../domain/ai/RouteOutcome";
import type { MarketIntelligenceReport } from "../../domain/market/MarketIntelligenceReport";
import type { CompanionFinalSessionReport } from "../../domain/companion/CompanionFinalSessionReport";
import { DEFAULT_DEEPSEEK_SETTINGS, resolveDeepSeekSettingsForSpace, type DeepSeekSettings } from "../../domain/settings/DeepSeekSettings";
import { acceptHhVacancyObservation } from "../hh-vacancy-processing/acceptHhVacancyObservation";
import { buildHhVacancyTerminalRecord, type HhVacancyTerminalKind } from "../hh-vacancy-processing/markHhVacancyTerminal";
import { selectNextHhVacancyAfterTerminal } from "../hh-vacancy-processing/selectNextHhVacancyAfterTerminal";
import { assertAiAllowedForHhVacancy, acceptAiRouteForHhVacancy } from "../hh-ai-handoff";
import { PROVIDER_BUSY_CURRENT_VACANCY_SKIPPED_REASON, runHhAiFinalLetterStage, runHhAiPromptInjectionSanitizeStage, runHhAiResumeLetterDraftStage, runHhAiRouteStage, runHhNativeTestAnswerStage } from "../hh-ai-stages";
import { detectExplicitAiAssistanceProhibition } from "../../domain/automation/detectExplicitAiAssistanceProhibition";
import { classifyNativeTestQuestionRisk } from "../native-test/resolveNativeTestAnswerPlan";
import { scanVacancyPromptInjectionSignals } from "../hh-ai-stages/promptInjectionSignals";
import { acceptDirectHhVacancySource, acceptHhSearchCollectionPage, allHhRuntimeSourceCandidates, currentHhRuntimeSource, isDirectHhVacancySource } from "../hh-source-collection/advanceHhRuntimeSourceCollection";
import { createHhRuntimeSourceCollection, type HhRuntimeSourceCollectionState } from "../hh-source-collection/HhRuntimeSourceCollectionState";
import { buildFitCapsulesList } from "../market-intelligence/buildFitCapsulesList";
import { createMarketIntelligenceSameChatUnit, type MarketIntelligenceSameChatUnit } from "../market-intelligence/MarketIntelligenceSameChatUnit";
import { acceptMarketFirstPromptProviderContext, acceptMarketSecondPromptTaggedReport } from "../market-intelligence/acceptMarketIntelligenceReport";
import { parseMarketProfileVsMarketReport } from "../market-intelligence/parseMarketIntelligenceReport";
import { acceptCompanionFinalSessionReport } from "../companion/acceptCompanionFinalSessionReport";
import { parseCompanionFinalSessionReport } from "../companion/parseCompanionReport";
import { renderMarketFinalAnalysisPrompt, renderMarketProfileVsMarketPrompt } from "../market-intelligence/renderMarketIntelligencePrompt";
import { renderCompanionFinalSessionReportPrompt } from "../companion/renderCompanionPrompt";
import { runNextHhVacancyUnit } from "../hh-vacancy-processing/runNextHhVacancyUnit";
import { buildHhPacingEvidence, buildHhResponseSubmissionHistory } from "../hh-response-pacing";
import { matchHhSavedFilters } from "../hh-queue/matchHhSavedFilters";
import { buildDeepSeekProviderHealthObservation, countDistinctProviderHealthUnits } from "../provider-health/providerHealthEscalation";
import { eligibleDeepSeekSpaceIds, quarantineDeepSeekSpace } from "../deepseek-space-pool/DeepSeekSpacePool";
import type { ProviderHealthObservationRecord } from "../../domain/blockers/ProviderHealthObservationRecord";
import { buildHhCoverLetterEvidence, buildHhNativeTestEvidence, buildHhResponsePreflightEvidence, buildHhResponseSurfaceGateEvidence, buildHhResumeSelectionEvidence, buildHhSubmitControlEvidence } from "../hh-response-safety";
import type { NativeTestAnswerPlan } from "../native-test/NativeTestRuntimeState";
import { responseTimeVacancyRefreshNeeded } from "./responseTimeVacancyRefresh";
import { WAKE_REASON_ID_MAP } from "../contracts/wakeReasons";
import type { VirtualMutationPlan } from "../response-safety/VirtualMutationPlan";
import type { ResponseSafetyGateEvidence } from "../response-safety/submitGateChecklist";
import { isResponseSubmitCapabilityReady } from "../capability/responseSubmitCapability";
import { isCapabilityEnabled } from "../capability/capabilityFlags";
import { autoRecoverableResumeAfter, isAutoRecoverableRuntimeReason, isHardRuntimeBlockerReason, nextProviderRateLimitRecoveryAttempt } from "../recovery/runtimeRecoveryPolicy";
import { isExactDeepSeekLocalRefusal } from "../hh-ai-stages/deepSeekRefusal";
import { hhVacancySimilarityFingerprint } from "../hh-queue/dedupeHhVacancyCandidates";

type SharedDuplicateResponseArtifact = {
  duplicateGroupId: string;
  representativeVacancyId: string;
  stage1: Stage1RouteFitCapsule;
  stage2PlanningText: string;
  selectedResumeId?: string;
  coverLetterText: string;
  evidenceRefs: readonly string[];
};

type PriorWorkResponseArtifact = {
  sourceEvaluationId: string;
  stage1: Stage1RouteFitCapsule;
  stage2PlanningText?: string;
  selectedResumeId?: string;
  coverLetterText?: string;
  evidenceRefs: readonly string[];
};

export type CandidatePriorWorkPort = {
  readForCandidates(input: {
    hhSpaceId: string;
    hhSubjectKey: string;
    vacancyIds: readonly string[];
    vacancyFingerprints: readonly string[];
    routeResponsePolicy?: RouteResponsePolicy;
    candidateProfileId: string | null;
    confirmedCandidateFacts: readonly CandidateKnowledgeFact[];
    contractRev: number | null;
  }): Promise<PriorVacancyWork[]>;
};

async function inspectCurrentContext(state: RuntimeState, hh: HhPort): Promise<RuntimeEventRecord> {
  const result = await hh.inspectCurrentContext({
    commandId: HH_COMMAND_IDS.inspectCurrentContext,
    operationId: "op_inspect_current_context_1",
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    controlEpoch: state.controlEpoch,
  });
  if (result.kind !== "success") return adapterBlockedEvent(state, result);
  const accepted = acceptCurrentBrowserContextObservation(result.observation);
  if (!accepted.sourceBatch) return event(state, RUNTIME_EVENT_TYPES.runtimeBlocked, { reason: accepted.terminalReason ?? "no_source_available" });
  return event(state, RUNTIME_EVENT_TYPES.hhCurrentBrowserContextResolved, { sourceBatch: accepted.sourceBatch, resolution: accepted.resolution, diagnostics: accepted.diagnostics });
}

function startSourceCollection(state: RuntimeState): RuntimeEventRecord {
  const collection = createHhRuntimeSourceCollection(state.sourceBatch?.sources ?? [], new Date().toISOString());
  return event(state, RUNTIME_EVENT_TYPES.hhSourceCollectionStarted, { collection });
}

async function collectCurrentSource(state: RuntimeState, hh: HhPort): Promise<RuntimeEventRecord> {
  const collection = state.hhSourceCollection;
  const current = collection ? currentHhRuntimeSource(collection) : null;
  if (!collection || !current) return event(state, RUNTIME_EVENT_TYPES.runtimeBlocked, { reason: "source_cursor_out_of_range" });
  const source = current.source;
  if (isDirectHhVacancySource(source)) {
    const candidate = queueCandidateFromDirectVacancySource(source);
    if (!candidate) return event(state, RUNTIME_EVENT_TYPES.runtimeBlocked, { reason: "vacancy_identity_unresolved", sourceId: source.sourceId, url: source.url });
    const next = acceptDirectHhVacancySource(collection, candidate, new Date().toISOString());
    return event(state, RUNTIME_EVENT_TYPES.hhSourceCollectionAdvanced, sourceCollectionAdvancedPayload(collection, next, [candidate], source, undefined));
  }
  const commandBase = { operationId: `op_collect_${source.sourceId}_${current.pageCount + 1}`, sessionId: state.sessionId, correlationId: state.correlationId, controlEpoch: state.controlEpoch, sourceId: source.sourceId, sourceAttributionKey: source.sourceAttributionKey };
  const result = current.pageCount === 0
    ? await hh.collectSearchPage({ ...commandBase, commandId: HH_COMMAND_IDS.collectSearchPage, url: source.url })
    : await hh.collectSearchPagination({ ...commandBase, commandId: HH_COMMAND_IDS.collectSearchPagination, url: current.nextPageUrl ?? source.url, visitedNormalizedPageUrls: [...current.visitedNormalizedPageUrls], lastCompletedPageUrl: current.visitedNormalizedPageUrls.at(-1) });
  if (result.kind !== "success") return adapterBlockedEvent(state, result, { sourceId: source.sourceId, sourceUrl: source.url });
  const pageCandidates = queueCandidatesFromSearchObservation(result.observation);
  const next = acceptHhSearchCollectionPage(collection, result.observation, pageCandidates, new Date().toISOString());
  if (next.status === "blocked" && isRecoverableSourceCollectionBlock(next.blockedReason)) {
    return autoRetryParkingEvent(state, next.blockedReason, {
      sourceId: source.sourceId,
      sourceUrl: source.url,
      pageUrl: result.observation.normalizedPageUrl,
      sourceCollectionReason: next.blockedReason,
    }, result.observation.diagnostics);
  }
  return event(state, RUNTIME_EVENT_TYPES.hhSourceCollectionAdvanced, sourceCollectionAdvancedPayload(collection, next, pageCandidates, source, result.observation.normalizedPageUrl));
}

function sourceCollectionAdvancedPayload(
  previous: HhRuntimeSourceCollectionState,
  next: HhRuntimeSourceCollectionState,
  newCandidates: readonly RuntimeHhQueueCandidate[],
  source: SourceInput,
  pageUrl: string | undefined,
): Record<string, unknown> {
  const sourceCursor = previous.sourceCursor;
  const sourceState = next.sources[sourceCursor];
  return {
    sourceId: source.sourceId,
    sourceType: source.type,
    pageUrl,
    sourceCursor,
    nextSourceCursor: next.sourceCursor,
    collectionStatus: next.status,
    collectionCompletedAt: next.completedAt,
    collectionBlockedReason: next.blockedReason,
    candidateCount: allHhRuntimeSourceCandidates(next).length,
    newCandidateCount: newCandidates.length,
    pageCount: next.sources.reduce((total, source) => total + source.pageCount, 0),
    newCandidates,
    sourceState: sourceState ? {
      status: sourceState.status,
      pageCount: sourceState.pageCount,
      visitedNormalizedPageUrls: sourceState.visitedNormalizedPageUrls,
      nextPageUrl: sourceState.nextPageUrl,
      diagnostics: sourceState.diagnostics,
      terminalOutcome: sourceState.terminalOutcome,
    } : undefined,
  };
}

function sourceCollectionCompletedPayload(collection: HhRuntimeSourceCollectionState | undefined): Record<string, unknown> {
  return {
    candidateCount: collection ? allHhRuntimeSourceCandidates(collection).length : 0,
    collectionStatus: collection?.status,
    collectionCompletedAt: collection?.completedAt,
    sourceCount: collection?.sources.length ?? 0,
    pageCount: collection?.sources.reduce((total, source) => total + source.pageCount, 0) ?? 0,
  };
}

async function freezeHhQueue(state: RuntimeState, priorWorkPort?: CandidatePriorWorkPort): Promise<RuntimeEventRecord> {
  const candidates = state.hhQueueCandidates ?? [];
  const hhSpaceId = state.sessionSnapshot?.hhSpaceId;
  const hhSubjectKey = state.sessionSnapshot?.hhSubjectKey;
  // Candidate ids and stable role fingerprints first become known after HH source
  // collection. Looking history up here lets the desktop SQLite adapter use indexes
  // and keeps only this queue's prior artifacts in durable runtime state.
  const dynamicallyLoadedPriorWork = priorWorkPort && hhSpaceId && hhSubjectKey && candidates.length
    ? await priorWorkPort.readForCandidates({
      hhSpaceId,
      hhSubjectKey,
      vacancyIds: [...new Set(candidates.map((candidate) => candidate.vacancyId).filter(Boolean))],
      vacancyFingerprints: [...new Set(candidates.flatMap((candidate) => {
        const fingerprint = hhVacancySimilarityFingerprint(candidate);
        return fingerprint ? [fingerprint] : [];
      }))],
      routeResponsePolicy: state.routeResponsePolicy,
      candidateProfileId: state.sessionSnapshot?.candidateProfile?.candidateProfileId ?? null,
      confirmedCandidateFacts: state.sessionSnapshot?.confirmedCandidateFacts ?? [],
      contractRev: state.sessionSnapshot?.fitContract?.contractRev ?? null,
    })
    : null;
  const priorVacancyWork = dynamicallyLoadedPriorWork ?? state.sessionSnapshot?.priorVacancyWork;
  const snapshot = freezeHhVacancyQueue({
    sessionId: state.sessionId,
    sourceBatchId: state.sourceBatch?.sourceBatchId ?? null,
    frozenAt: new Date().toISOString(),
    candidates,
    savedFilterSettings: state.sessionSnapshot?.savedFilterSettings,
    duplicateResponsePolicy: state.sessionSnapshot?.duplicateResponsePolicy,
    previouslyProcessedVacancyIds: dynamicallyLoadedPriorWork
      ? dynamicallyLoadedPriorWork.filter((item) => item.disposition === "completed").map((item) => item.vacancyId)
      : state.sessionSnapshot?.previouslyProcessedVacancyIds,
    priorVacancyWork,
  });
  return event(state, RUNTIME_EVENT_TYPES.hhQueueFreezeCompleted, { snapshot });
}

async function scrapeVacancy(state: RuntimeState, hh: HhPort): Promise<RuntimeEventRecord> {
  const queueVacancy = state.queue[state.activeVacancyUnit?.queueCursor ?? -1];
  if (!queueVacancy || queueVacancy.vacancyId !== state.activeVacancyUnit?.vacancyId) return localVacancyPageFailureEvent(state, "active_vacancy_unit_queue_mismatch", []);
  const isResponseRefresh = responseTimeVacancyRefreshNeeded(state);
  const result = await hh.scrapeVacancy({ commandId: HH_COMMAND_IDS.scrapeVacancy, operationId: isResponseRefresh ? "op_scrape_response_preflight_refresh" : "op_scrape_1", sessionId: state.sessionId, correlationId: state.correlationId, controlEpoch: state.controlEpoch, vacancy: queueVacancy });
  if (result.kind !== "success") return adapterBlockedEvent(state, result, { vacancyId: queueVacancy.vacancyId, vacancyUrl: queueVacancy.url });
  const globalBlockerReason = result.observation.observationName === "global_captcha_candidate"
    ? "hh_captcha"
    : result.observation.observationName === "global_login_candidate" ? "hh_global_login" : null;
  if (globalBlockerReason) return hhBlockedParkingEvent(state, globalBlockerReason, result.observation.vacancy.url);
  if (result.observation.vacancy.vacancyId !== queueVacancy.vacancyId) {
    return localVacancyPageFailureEvent(state, "vacancy_observation_identity_mismatch", [
      `expected_vacancy:${queueVacancy.vacancyId}`,
      `observed_vacancy:${result.observation.vacancy.vacancyId}`,
    ]);
  }
  const acceptedDecision = acceptHhVacancyObservation(result.observation);
  const vacancy = result.observation.vacancy;
  const filterMatch = acceptedDecision.kind === "ai_ready" ? matchHhSavedFilters({
    sourceId: vacancy.sourceId,
    sourceAttributionKey: state.queue[state.queueCursor]?.sourceAttributionKey ?? vacancy.sourceId,
    vacancyId: vacancy.vacancyId,
    canonicalUrl: vacancy.url,
    title: vacancy.title,
    company: vacancy.company ?? null,
    address: vacancy.location ?? null,
    descriptionText: vacancy.descriptionText,
    semanticFacts: [vacancy.salary, vacancy.experience, vacancy.employment, vacancy.hiringFormats, vacancy.schedule, vacancy.workingHours, vacancy.workFormat].filter((value): value is string => Boolean(value)),
    actionState: "ordinary_apply",
    queueAdmission: "ai_eligible",
  }, state.sessionSnapshot?.savedFilterSettings) : null;
  const decision = filterMatch ? {
    kind: "terminal" as const,
    vacancyId: vacancy.vacancyId,
    terminalKind: "terminal_before_ai" as const,
    reasonCode: "locally_filtered",
    diagnostics: [`${filterMatch.ruleKind}:${filterMatch.matchedField}:${filterMatch.rule}`],
    evidenceRefs: [filterMatch.evidence],
  } : acceptedDecision;
  const companyContext = !isResponseRefresh && decision.kind === "ai_ready" && state.mode !== "collect"
    ? await collectCompanyContext(state, hh, vacancy)
    : state.currentCompanyContext?.vacancyId === vacancy.vacancyId ? state.currentCompanyContext : undefined;
  const terminalRecord = decision.kind === "terminal" ? terminalRecordFor(state, decision.terminalKind, decision.reasonCode, decision.evidenceRefs, vacancy) : undefined;
  return event(state, RUNTIME_EVENT_TYPES.vacancyObservationReady, { vacancy: result.observation.vacancy, vacancyObservation: result.observation, companyContext, observationName: result.observation.observationName, observationPurpose: isResponseRefresh ? "response_preflight_refresh" : "vacancy_processing", decision, terminalRecord });
}

async function collectCompanyContext(state: RuntimeState, hh: HhPort, vacancy: VacancySnapshot): Promise<RuntimeState["currentCompanyContext"]> {
  const attemptedAt = new Date().toISOString();
  const employerId = vacancy.employerId?.trim() || vacancy.employerUrl?.match(/\/employer\/(\d+)/u)?.[1];
  if (!employerId) return { vacancyId: vacancy.vacancyId, status: "unavailable", reason: "employer_id_missing", attemptedAt };
  if (!hh.collectCompany) return { vacancyId: vacancy.vacancyId, status: "unavailable", reason: "company_collection_unavailable", attemptedAt };
  const result = await hh.collectCompany({
    commandId: HH_COMMAND_IDS.collectCandidateCrm,
    operationId: `op_collect_company_${employerId}_${vacancy.vacancyId.replace(/[^a-zA-Z0-9_]/gu, "_")}`,
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    controlEpoch: state.controlEpoch,
    surface: "employer",
    cutoffAt: new Date(0).toISOString(),
    employerId,
  });
  if (result.kind !== "success") return { vacancyId: vacancy.vacancyId, status: "unavailable", reason: adapterFailureReason(result), attemptedAt };
  const employer = result.observation;
  if (employer.status !== "ready") return { vacancyId: vacancy.vacancyId, status: "unavailable", reason: `company_${employer.status}`, attemptedAt };
  if (employer.completeness === "partial") return { vacancyId: vacancy.vacancyId, status: "unavailable", reason: "company_parse_partial", attemptedAt };
  if (employer.employerId !== employerId) return { vacancyId: vacancy.vacancyId, status: "unavailable", reason: "company_identity_mismatch", attemptedAt };
  return { vacancyId: vacancy.vacancyId, status: "ready", employer };
}

function hhBlockedParkingEvent(state: RuntimeState, reason: "hh_captcha" | "hh_global_login", observedUrl: string): RuntimeEventRecord {
  const parkedAt = new Date().toISOString();
  return event(state, RUNTIME_EVENT_TYPES.sessionParked, {
    record: {
      parkingResumeRecordId: `parking_hh_${state.sessionId}_${parkedAt.replace(/[-:.]/g, "")}`,
      sessionId: state.sessionId,
      kind: "hh_blocked",
      parkedSessionState: "hh_blocked",
      queueCursor: state.queueCursor,
      wakeReasonId: WAKE_REASON_ID_MAP.adapterRetryDelay,
      conditionEvidenceRefs: [observedUrl],
      parkedAt,
      diagnostics: { reason, observedUrl },
    },
  });
}

function startVacancyUnit(state: RuntimeState): RuntimeEventRecord {
  const next = runNextHhVacancyUnit(state);
  if (next.action !== "scrape_next") return event(state, RUNTIME_EVENT_TYPES.runtimeBlocked, { reason: "no_unterminal_vacancy_to_start" });
  const vacancy = state.queue[next.queueCursor];
  const sharedDuplicateArtifact = sharedDuplicateResponseArtifactForVacancy(state, vacancy);
  const priorWorkArtifact = priorWorkResponseArtifactForVacancy(state, vacancy);
  if (isSharedDuplicateMember(vacancy) && !sharedDuplicateArtifact) {
    return localVacancyPageFailureEvent(state, "shared_duplicate_representative_artifact_missing", [
      `duplicate_group:${vacancy.duplicateGroupId ?? "unknown"}`,
    ]);
  }
  return event(state, RUNTIME_EVENT_TYPES.hhVacancyUnitStarted, { vacancyId: vacancy.vacancyId, queueCursor: next.queueCursor, sharedDuplicateArtifact, priorWorkArtifact });
}

async function runStage0(state: RuntimeState, ai: AiProviderPort): Promise<RuntimeEventRecord> {
  if (!aiProcessingEnabled(state)) return aiCapabilityBlockedEvent(state);
  const guard = assertAiAllowedForHhVacancy(state);
  if (guard.decision !== "allow") return event(state, RUNTIME_EVENT_TYPES.runtimeBlocked, { reason: guard.reasonCode });
  if (!state.currentVacancy) return localVacancyPageFailureEvent(state, "vacancy_observation_not_ready", []);
  const scan = scanVacancyPromptInjectionSignals(state.currentVacancy);
  if (!scan.triggered) return localVacancyPageFailureEvent(state, "prompt_injection_sanitize_without_signal", []);
  const result = await runHhAiPromptInjectionSanitizeStage(state, ai);
  if (!result.accepted) return aiStageFailureEvent(state, result);
  const value = result.value as { injectionFound: boolean; sanitizedVacancyText: string; removedInstructions: string };
  return event(state, RUNTIME_EVENT_TYPES.aiStage0Accepted, {
    vacancyId: state.currentVacancy.vacancyId,
    injectionFound: value.injectionFound,
    sanitizedVacancyText: value.sanitizedVacancyText,
    removedInstructions: value.removedInstructions,
    signalIds: scan.matchedSignals.map((signal) => signal.signalId),
    signalPhrases: scan.matchedSignals.map((signal) => signal.phrase),
    answerHash: result.answerHash,
    providerFallbackUsed: result.providerFallbackUsed,
    diagnosticsNotes: result.diagnosticsNotes,
    aiAttemptRecords: result.aiAttemptRecords,
  });
}

async function runStage1(state: RuntimeState, ai: AiProviderPort): Promise<RuntimeEventRecord> {
  if (!aiProcessingEnabled(state)) return aiCapabilityBlockedEvent(state);
  const guard = assertAiAllowedForHhVacancy(state);
  if (guard.decision !== "allow") return event(state, RUNTIME_EVENT_TYPES.runtimeBlocked, { reason: guard.reasonCode });
  const result = await runHhAiRouteStage(state, ai);
  if (!result.accepted) return aiStageFailureEvent(state, result);
  return event(state, RUNTIME_EVENT_TYPES.aiStage1Accepted, { vacancyId: state.currentVacancy?.vacancyId, stage1: result.value as Stage1RouteFitCapsule, answerHash: result.answerHash, providerFallbackUsed: result.providerFallbackUsed, diagnosticsNotes: result.diagnosticsNotes, aiAttemptRecords: result.aiAttemptRecords });
}

async function runStage2(state: RuntimeState, ai: AiProviderPort): Promise<RuntimeEventRecord> {
  if (!aiProcessingEnabled(state)) return aiCapabilityBlockedEvent(state);
  const result = await runHhAiResumeLetterDraftStage(state, ai);
  if (!result.accepted) return aiStageFailureEvent(state, result);
  return event(state, RUNTIME_EVENT_TYPES.aiStage2Accepted, { vacancyId: state.currentVacancy?.vacancyId, planningText: (result.value as { planningText: string }).planningText, selectedResumeId: (result.value as { selectedResumeId?: string }).selectedResumeId, answerHash: result.answerHash, providerFallbackUsed: result.providerFallbackUsed, diagnosticsNotes: result.diagnosticsNotes, aiAttemptRecords: result.aiAttemptRecords });
}

async function runStage3(state: RuntimeState, ai: AiProviderPort): Promise<RuntimeEventRecord> {
  if (!aiProcessingEnabled(state)) return aiCapabilityBlockedEvent(state);
  const result = await runHhAiFinalLetterStage(state, ai);
  if (!result.accepted) return aiStageFailureEvent(state, result);
  const coverLetterText = (result.value as { coverLetterText: string }).coverLetterText;
  return event(state, RUNTIME_EVENT_TYPES.aiStage3Accepted, { vacancyId: state.currentVacancy?.vacancyId, coverLetterText, answerHash: result.answerHash, providerFallbackUsed: result.providerFallbackUsed, diagnosticsNotes: result.diagnosticsNotes, aiAttemptRecords: result.aiAttemptRecords });
}

function aiStageFailureEvent(state: RuntimeState, result: { reason: string; retryable: boolean; retryAt?: string; answerHash?: string; deepSeekSpaceId?: string; providerHealthStatus?: ProviderHealthObservationRecord["status"]; evidenceRefs?: string[]; diagnosticsNotes?: string[]; aiAttemptRecords?: unknown[] }): RuntimeEventRecord {
  if (result.reason.startsWith("missing_author_approved_prompt_text")) return event(state, RUNTIME_EVENT_TYPES.runtimeBlocked, { reason: result.reason, retryable: result.retryable, diagnosticsNotes: result.diagnosticsNotes ?? [], aiAttemptRecords: result.aiAttemptRecords });
  if (isDeepSeekProviderRateLimitReason(result.reason)) {
    return autoRetryParkingEvent(
      state,
      result.reason,
      { deepSeekSpaceId: result.deepSeekSpaceId },
      result.evidenceRefs,
      { aiAttemptRecords: result.aiAttemptRecords },
      nextProviderRateLimitRecoveryAttempt(state.aiAttemptRecords, result.deepSeekSpaceId),
    );
  }
  if (result.providerHealthStatus === "provider_blocked" || result.providerHealthStatus === "provider_unavailable") {
    return providerHealthFailureEvent(state, { reason: result.reason, retryAt: result.retryAt, deepSeekSpaceId: result.deepSeekSpaceId, providerHealthStatus: result.providerHealthStatus, evidenceRefs: result.evidenceRefs, aiAttemptRecords: result.aiAttemptRecords });
  }
  // A DeepSeek page timeout has already exhausted the bounded per-vacancy AI
  // attempts (each in a fresh chat). It is a local vacancy loss, not proof that
  // the whole account or session is unavailable.
  if (isLocalAiVacancyOutcome(result.reason)) {
    return event(state, RUNTIME_EVENT_TYPES.hhVacancyTerminalRecorded, {
      aiAttemptRecords: result.aiAttemptRecords,
      record: terminalRecordFor(state, "local_error_before_submit", result.reason, [result.answerHash, "deepseek_stage_failure"].filter((value): value is string => Boolean(value))),
    });
  }
  if (isAutoRecoverableRuntimeReason(result.reason)) {
    return providerHealthFailureEvent(state, { reason: result.reason, deepSeekSpaceId: result.deepSeekSpaceId, providerHealthStatus: "provider_unavailable", evidenceRefs: result.evidenceRefs, aiAttemptRecords: result.aiAttemptRecords });
  }
  return event(state, RUNTIME_EVENT_TYPES.runtimeBlocked, { reason: result.reason, retryable: result.retryable, diagnosticsNotes: result.diagnosticsNotes ?? [], aiAttemptRecords: result.aiAttemptRecords });
}

function localVacancyPageFailureEvent(state: RuntimeState, reason: string, evidenceRefs: readonly string[]): RuntimeEventRecord {
  return event(state, RUNTIME_EVENT_TYPES.hhVacancyTerminalRecorded, {
    record: terminalRecordFor(state, "local_error_before_submit", reason, [...evidenceRefs, "vacancy_page_outcome"]),
  });
}

function providerHealthFailureEvent(
  state: RuntimeState,
  result: { reason: string; retryAt?: string; deepSeekSpaceId?: string; providerHealthStatus: ProviderHealthObservationRecord["status"]; evidenceRefs?: string[]; aiAttemptRecords?: unknown[] },
): RuntimeEventRecord {
  const observedAt = new Date().toISOString();
  const observation = buildDeepSeekProviderHealthObservation({ state, status: result.providerHealthStatus, reason: result.reason, evidenceRefs: result.evidenceRefs ?? [], observedAt, deepSeekSpaceId: result.deepSeekSpaceId });
  if (result.deepSeekSpaceId && state.deepSeekSpacePool.spaceIds.includes(result.deepSeekSpaceId)) {
    const status = result.reason === "login_gate" ? "login_required" : result.providerHealthStatus === "provider_unavailable" ? "unavailable" : "cooldown";
    /*
      Срок возврата обязателен для всего, кроме входа: без него аккаунт выпадает
      из пула навсегда. Композер не успел появиться, идёт генерация, кнопка
      отправки моргнула — это наблюдения о странице, а не приговор аккаунту, и
      через две минуты его надо пробовать снова. Логин временем не лечится:
      туда `retryAt` не ставим, аккаунт ждёт человека.
    */
    const retryAt = result.retryAt
      ?? (status === "login_required" ? undefined : new Date(Date.parse(observedAt) + TRANSIENT_PROVIDER_RETRY_MS).toISOString());
    const nextPool = quarantineDeepSeekSpace(state.deepSeekSpacePool, result.deepSeekSpaceId, result.reason, observedAt, status, retryAt);
    if (eligibleDeepSeekSpaceIds(nextPool).length > 0) {
      return event(state, RUNTIME_EVENT_TYPES.deepSeekSpaceQuarantined, {
        aiAttemptRecords: result.aiAttemptRecords,
        deepSeekSpaceId: result.deepSeekSpaceId,
        providerHealthObservation: observation,
        reason: result.reason,
        status,
        /* Тот же срок, что записан в пул выше: иначе редьюсер восстановит
           состояние без срока и аккаунт снова застрянет навсегда. */
        retryAt,
      });
    }
  }
  const nextRecords = [...state.providerHealthObservations, observation];
  const strikeCount = countDistinctProviderHealthUnits(nextRecords, result.providerHealthStatus);
  const immediatePark = shouldParkDeepSeekProviderInterruptionImmediately(result.reason);
  const recoverableWait = isAutoRecoverableRuntimeReason(result.reason);
  const hardProviderBlocker = isHardRuntimeBlockerReason(result.reason);
  if (recoverableWait || hardProviderBlocker || strikeCount >= 3 || immediatePark) {
    return event(state, RUNTIME_EVENT_TYPES.sessionParked, {
      aiAttemptRecords: result.aiAttemptRecords,
      deepSeekSpaceId: result.deepSeekSpaceId,
      deepSeekSpaceStatus: result.reason === "login_gate" ? "login_required" : result.providerHealthStatus === "provider_unavailable" ? "unavailable" : "cooldown",
      deepSeekSpaceReason: result.reason,
      deepSeekSpaceRetryAt: result.retryAt,
      providerHealthObservation: observation,
      record: {
        parkingResumeRecordId: `parking_provider_${state.sessionId}_${observedAt.replace(/[-:.]/g, "")}`,
        sessionId: state.sessionId,
        kind: result.providerHealthStatus === "provider_blocked" ? "provider_blocked" : "provider_unavailable_wait",
        parkedSessionState: result.providerHealthStatus === "provider_blocked" ? "provider_blocked" : "provider_unavailable_wait",
        queueCursor: state.queueCursor,
        wakeReasonId: WAKE_REASON_ID_MAP.providerWaitContinue,
        conditionEvidenceRefs: [observation.providerHealthObservationRecordId],
        parkedAt: observedAt,
        resumeAfter: result.retryAt ?? autoRecoverableResumeAfter(result.reason, observedAt),
        diagnostics: { provider: "deepseek_web", providerHealthStatus: result.providerHealthStatus, strikeCount, immediatePark, recoverableWait, hardProviderBlocker, reason: result.reason },
      },
      resetCurrentVacancyAiWork: Boolean(result.deepSeekSpaceId) || shouldResetCurrentVacancyAiWorkAfterDeepSeekInterruption(result.reason, result.aiAttemptRecords),
    });
  }
  return event(state, RUNTIME_EVENT_TYPES.hhVacancyTerminalRecorded, {
    aiAttemptRecords: result.aiAttemptRecords,
    providerHealthObservation: observation,
    record: terminalRecordFor(state, "local_error_before_submit", `${result.providerHealthStatus}:${result.reason}`, [observation.providerHealthObservationRecordId]),
  });
}

function shouldResetCurrentVacancyAiWorkAfterDeepSeekInterruption(reason: string, aiAttemptRecords?: unknown[]): boolean {
  if (!unsafeDeepSeekContextReason(reason)) return false;
  return aiAttemptRecords?.some((record) => {
    if (!isRecord(record)) return false;
    return record.stage === "stage1_route_fit_capsule"
      || record.stage === "stage2_response_plan"
      || record.stage === "stage3_cover_letter"
      || record.stage === "stage0_prompt_injection_sanitize";
  }) ?? false;
}

function unsafeDeepSeekContextReason(reason: string): boolean {
  return reason === "deepseek_tab_not_found"
    || reason === "deepseek_content_bridge_timeout"
    || reason === "deepseek_content_bridge_invalid_response"
    || reason === "deepseek_content_script_unavailable"
    || reason === "composer_unavailable"
    || reason === "composer_missing"
    || reason === "deepseek_document_unavailable"
    || reason === "fresh_chat_unavailable"
    || reason === "fresh_chat_not_ready_after_new_chat"
    || reason === "provider_settings_unverified"
    || reason === "send_button_disabled"
    || reason === "send_button_missing"
    || reason === "send_button_unavailable"
    || reason === "technical_error";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/*
  Страница вернула не то, чего ждали: пришла чужая вакансия, наблюдение не
  собралось, представитель группы дублей потерялся. Это неудача одной вакансии,
  а не приговор сессии.

  Раньше такие случаи останавливали всё: сессия уходила в состояние «продолжить
  нельзя», записи парковки при этом не появлялось — и снять остановку не мог ни
  человек кнопкой, ни автоматическая проверка, потому что снимать было нечего.
  Планировщик видел нерабочее состояние и вставал, оставив всю остальную очередь
  необработанной. Теперь такая вакансия закрывается локально, а очередь идёт
  дальше.
*/
function isLocalVacancyPageOutcome(reason: string): boolean {
  return reason === "vacancy_observation_identity_mismatch"
    || reason === "vacancy_observation_not_ready"
    || reason === "vacancy_identity_unresolved"
    || reason === "active_vacancy_unit_queue_mismatch"
    || reason === "prompt_injection_sanitize_without_signal"
    || reason === "shared_duplicate_representative_artifact_missing";
}

export function localVacancyPageOutcomeReasons(): readonly string[] {
  return [
    "vacancy_observation_identity_mismatch",
    "vacancy_observation_not_ready",
    "vacancy_identity_unresolved",
    "active_vacancy_unit_queue_mismatch",
    "prompt_injection_sanitize_without_signal",
    "shared_duplicate_representative_artifact_missing",
  ];
}

function isLocalAiVacancyOutcome(reason: string): boolean {
  return reason === "provider_refusal_local"
    || reason === "page_agent_timeout"
    || reason === "ai_stage_attempt_budget_exhausted"
    || reason === PROVIDER_BUSY_CURRENT_VACANCY_SKIPPED_REASON
    || reason === "expected_exactly_one_prompt_injection_sanitize_block"
    || reason === "prompt_injection_sanitize_markers_wrong_order"
    || reason === "expected_exactly_one_sanitized_vacancy_text_block"
    || reason === "sanitized_vacancy_text_markers_wrong_order"
    || reason === "expected_exactly_one_removed_instructions_block"
    || reason === "removed_instructions_markers_wrong_order"
    || reason === "expected_exactly_one_injection_found_flag"
    || reason === "injection_found_flag_wrong_order"
    || reason === "source_vacancy_text_missing"
    || reason === "no_injection_vacancy_text_changed"
    || reason === "no_injection_removed_instructions_not_none"
    || reason === "sanitized_vacancy_text_empty"
    || reason === "sanitized_vacancy_text_still_contains_prompt_injection"
    || reason.startsWith("sanitized_vacancy_text_lost_")
    || reason === "expected_exactly_one_route_phrase"
    || reason === "resume_choice_forbidden_in_fixed_mode"
    || reason === "expected_exactly_one_resume_choice_block"
    || reason === "resume_choice_block_missing"
    || reason === "expected_exactly_one_resume_choice_key_and_title"
    || reason === "resume_choice_key_or_title_missing"
    || reason === "resume_choice_key_not_allowed"
    || reason === "resume_choice_title_mismatch"
    || reason === "cover_letter_forbidden_in_stage2"
    || reason === "expected_exactly_one_cover_letter_block"
    || reason === "cover_letter_markers_wrong_order"
    || reason === "semantic_resume_options_missing"
    || reason === "semantic_resume_instruction_missing"
    || reason === "semantic_default_resume_missing";
}

function createPlannedAction(state: RuntimeState): RuntimeEventRecord {
  const vacancyId = state.currentVacancy?.vacancyId ?? "unknown_vacancy";
  const queueVacancy = state.queue[state.queueCursor];
  return event(state, RUNTIME_EVENT_TYPES.plannedHhResponseActionCreated, {
    action: {
      actionId: `planned_hh_response_${state.sessionId}_${vacancyId}`,
      type: "planned_hh_response_action",
      vacancyId,
      coverLetterText: state.coverLetterText ?? "",
      createdAt: new Date().toISOString(),
      submitAllowed: isResponseSubmitCapabilityReady(state),
      selectedResumeId: selectedResumeIdForCurrentResponse(state),
      duplicateGroupId: queueVacancy?.duplicateGroupId,
      duplicateRepresentativeVacancyId: queueVacancy?.duplicateRepresentativeVacancyId,
    },
  });
}

async function readNativeTest(state: RuntimeState, hh: HhPort): Promise<RuntimeEventRecord> {
  const pacingBlock = responsePacingBlockBeforeResponseBridge(state);
  if (pacingBlock) return pacingBlock;
  const vacancy = state.currentVacancy;
  const responseUrl = responseUrlForCurrentVacancy(state);
  if (!vacancy || !responseUrl) return event(state, RUNTIME_EVENT_TYPES.runtimeBlocked, { reason: "native_test_response_url_missing" });
  if (state.currentVacancyObservation?.hasNativeTest === true) {
    return event(state, RUNTIME_EVENT_TYPES.nativeTestRead, {
      vacancyId: vacancy.vacancyId,
      policyMode: nativeTestPolicyMode(state),
      nativeTest: {
        vacancyId: vacancy.vacancyId,
        responseUrl,
        status: "manual_required",
        attemptCount: 0,
        manualReasonCode: "native_test_response_navigation_not_authorized",
        manualReason: "Opening the response surface can mutate an immediate-send vacancy before final authorization.",
      },
      evidenceRefs: ["response_surface_navigation:blocked_before_authorization"],
    });
  }
  if (!hh.readNativeTest) return event(state, RUNTIME_EVENT_TYPES.runtimeBlocked, { reason: "read_native_test_port_missing" });
  const result = await hh.readNativeTest({
    commandId: HH_COMMAND_IDS.readNativeTest,
    operationId: `op_read_native_test_${state.sessionId}_${vacancy.vacancyId}`,
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    controlEpoch: state.controlEpoch,
    vacancyId: vacancy.vacancyId,
    canonicalUrl: vacancy.url,
    responseUrl,
    responseAttemptId: `hh_native_test_${state.sessionId}_${vacancy.vacancyId}`,
    allowResponseSurfaceNavigation: false,
  });
  if (result.kind !== "success") return adapterBlockedEvent(state, result, { vacancyId: vacancy.vacancyId, responseUrl });
  return nativeTestReadEvent(state, vacancy.vacancyId, responseUrl, result.observation);
}

function nativeTestReadEvent(state: RuntimeState, vacancyId: string, responseUrl: string, observation: HhNativeTestObservation): RuntimeEventRecord {
  const policyMode = nativeTestPolicyMode(state);
  const automationCapabilityEnabled = isCapabilityEnabled(state.capabilityFlags, "cap.native_test_answering.enabled");
  const status = observation.support === "absent"
    ? "absent"
    : observation.support !== "supported"
      ? "manual_required"
      : policyMode === "answer_supported_tests" && automationCapabilityEnabled ? "observed" : "manual_required";
  const manualReasonCode = observation.support === "unsupported" ? "native_test_unsupported" : observation.support === "supported" && (policyMode === "disabled" || !automationCapabilityEnabled) ? "native_test_disabled" : undefined;
  return event(state, RUNTIME_EVENT_TYPES.nativeTestRead, {
    vacancyId,
    policyMode,
    observation,
    nativeTest: {
      vacancyId,
      responseUrl,
      status,
      attemptCount: 0,
      observation,
      manualReasonCode,
      manualReason: manualReasonCode,
    },
  });
}

async function runNativeTestAnswer(state: RuntimeState, ai: AiProviderPort): Promise<RuntimeEventRecord> {
  const current = state.currentNativeTest;
  if (!current || current.status !== "observed" || !current.observation || !state.currentVacancy) return event(state, RUNTIME_EVENT_TYPES.runtimeBlocked, { reason: "native_test_answer_without_observation" });
  if (detectExplicitAiAssistanceProhibition(...(current.observation.instructions ?? []), ...current.observation.questions.flatMap((question) => [question.questionText, ...question.options.map((option) => option.label)]))) {
    return event(state, RUNTIME_EVENT_TYPES.nativeTestAnswerAccepted, {
      vacancyId: state.currentVacancy.vacancyId,
      nativeTest: { ...current, status: "manual_required", manualReasonCode: "native_test_ai_assistance_prohibited", manualReason: "Работодатель явно требует выполнить задание без ИИ." },
    });
  }
  const nativeTestQuestionRisk = classifyNativeTestQuestionRisk(current.observation);
  if (nativeTestQuestionRisk) {
    return event(state, RUNTIME_EVENT_TYPES.nativeTestAnswerAccepted, {
      vacancyId: state.currentVacancy.vacancyId,
      nativeTest: { ...current, status: "manual_required", manualReasonCode: nativeTestQuestionRisk, manualReason: "Вопрос требует личного решения или содержит чувствительные данные. NN не будет отвечать за вас." },
    });
  }
  if (!aiProcessingEnabled(state)) return aiCapabilityBlockedEvent(state);
  if (!isCapabilityEnabled(state.capabilityFlags, "cap.native_test_answering.enabled")) {
    return event(state, RUNTIME_EVENT_TYPES.nativeTestAnswerAccepted, {
      vacancyId: state.currentVacancy.vacancyId,
      nativeTest: {
        ...current,
        status: "manual_required",
        manualReasonCode: "native_test_disabled",
        manualReason: "native_test_disabled",
      },
    });
  }
  const result = await runHhNativeTestAnswerStage(state, ai);
  const nextAttemptCount = current.attemptCount + 1;
  if (!result.accepted) {
    if (result.providerHealthStatus === "provider_blocked" || result.providerHealthStatus === "provider_unavailable") {
      return providerHealthFailureEvent(state, { reason: result.reason, deepSeekSpaceId: result.deepSeekSpaceId, providerHealthStatus: result.providerHealthStatus, evidenceRefs: result.evidenceRefs, aiAttemptRecords: result.aiAttemptRecords });
    }
    const retryable = result.retryable && nextAttemptCount < 2;
    return event(state, retryable ? RUNTIME_EVENT_TYPES.nativeTestAnswerRejected : RUNTIME_EVENT_TYPES.nativeTestAnswerAccepted, {
      vacancyId: state.currentVacancy.vacancyId,
      reason: result.reason,
      answerHash: result.answerHash,
      aiAttemptRecords: result.aiAttemptRecords,
      nativeTest: {
        ...current,
        status: retryable ? "observed" : "manual_required",
        attemptCount: nextAttemptCount,
        retryContext: retryable ? `previous native-test answer was rejected: ${result.reason}` : current.retryContext,
        manualReasonCode: retryable ? undefined : "native_test_unanswerable_no_facts",
        manualReason: retryable ? undefined : result.reason,
      },
    });
  }
  const value = result.value as { kind: "manual"; reasonCode: string; reason: string } | { kind: "answer_plan"; plan: NativeTestAnswerPlan };
  if (value.kind === "manual") {
    return event(state, RUNTIME_EVENT_TYPES.nativeTestAnswerAccepted, {
      vacancyId: state.currentVacancy.vacancyId,
      answerHash: result.answerHash,
      aiAttemptRecords: result.aiAttemptRecords,
      nativeTest: {
        ...current,
        status: "manual_required",
        attemptCount: nextAttemptCount,
        manualReasonCode: "native_test_unanswerable_no_facts",
        manualReason: `${value.reasonCode}: ${value.reason}`,
      },
    });
  }
  return event(state, RUNTIME_EVENT_TYPES.nativeTestAnswerAccepted, {
    vacancyId: state.currentVacancy.vacancyId,
    answerHash: result.answerHash,
    providerFallbackUsed: result.providerFallbackUsed,
    diagnosticsNotes: result.diagnosticsNotes,
    aiAttemptRecords: result.aiAttemptRecords,
    nativeTest: {
      ...current,
      status: "answer_accepted",
      attemptCount: nextAttemptCount,
      answerPlan: value.plan,
      retryContext: undefined,
      manualReasonCode: undefined,
      manualReason: undefined,
    },
  });
}

async function fillNativeTestAnswers(state: RuntimeState, hh: HhPort): Promise<RuntimeEventRecord> {
  const pacingBlock = responsePacingBlockBeforeResponseBridge(state);
  if (pacingBlock) return pacingBlock;
  const current = state.currentNativeTest;
  const vacancy = state.currentVacancy;
  if (!current || current.status !== "answer_accepted" || !current.observation || !current.answerPlan || !vacancy) return event(state, RUNTIME_EVENT_TYPES.runtimeBlocked, { reason: "native_test_fill_without_answer_plan" });
  if (!isCapabilityEnabled(state.capabilityFlags, "cap.native_test_answering.enabled")) {
    return event(state, RUNTIME_EVENT_TYPES.nativeTestFillCompleted, {
      vacancyId: vacancy.vacancyId,
      nativeTest: {
        ...current,
        status: "manual_required",
        answerPlan: undefined,
        manualReasonCode: "native_test_disabled",
        manualReason: "native_test_disabled",
      },
    });
  }
  if (!hh.fillNativeTestAnswers) return event(state, RUNTIME_EVENT_TYPES.runtimeBlocked, { reason: "fill_native_test_answers_port_missing" });
  const result = await hh.fillNativeTestAnswers({
    commandId: HH_COMMAND_IDS.fillNativeTestAnswers,
    operationId: `op_fill_native_test_${state.sessionId}_${vacancy.vacancyId}_${current.attemptCount}`,
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    controlEpoch: state.controlEpoch,
    vacancyId: vacancy.vacancyId,
    canonicalUrl: vacancy.url,
    responseUrl: current.responseUrl,
    responseAttemptId: `hh_native_test_${state.sessionId}_${vacancy.vacancyId}`,
    virtualMutationPlanId: `native_test_plan_${state.sessionId}_${vacancy.vacancyId}`,
    responseFormSnapshotId: current.observation.responseFormSnapshotId ?? "missing",
    acceptedAnswerSetId: current.answerPlan.acceptedAnswerSetId,
    nativeTestAutomationPolicyId: nativeTestPolicyId(state),
    nativeTestAutomationMode: "answer_supported_tests",
    answers: current.answerPlan.answers,
  });
  if (result.kind !== "success") return adapterBlockedEvent(state, result, { vacancyId: vacancy.vacancyId, responseUrl: current.responseUrl });
  const fill = result.observation;
  const verified = fill.status === "verified";
  const retryable = !verified && current.attemptCount < 2;
  return event(state, RUNTIME_EVENT_TYPES.nativeTestFillCompleted, {
    vacancyId: vacancy.vacancyId,
    fillObservation: fill,
    nativeTest: {
      ...current,
      status: verified ? "filled" : retryable ? "observed" : "manual_required",
      fillObservation: fill,
      answerPlan: verified ? current.answerPlan : undefined,
      retryContext: retryable ? `previous native-test answers were not applied: ${fill.diagnostics.join(",") || fill.status}` : current.retryContext,
      manualReasonCode: verified || retryable ? undefined : "native_test_answer_unapplied",
      manualReason: verified || retryable ? undefined : fill.diagnostics.join(",") || fill.status,
    },
  });
}

function commitNativeTestManualResponse(state: RuntimeState): RuntimeEventRecord {
  const vacancy = state.currentVacancy;
  const current = state.currentNativeTest;
  const recordedAt = new Date().toISOString();
  if (!vacancy || !current) return event(state, RUNTIME_EVENT_TYPES.runtimeBlocked, { reason: "native_test_manual_without_current_vacancy" });
  return event(state, RUNTIME_EVENT_TYPES.responseLedgerCommitted, {
    record: {
      ...buildManualResponseLedgerRecord({
      sessionId: state.sessionId,
      vacancyId: vacancy.vacancyId,
      recordedAt,
      reasonCode: current.manualReasonCode ?? "native_test_needs_human",
      evidenceRefs: uniqueEvidenceRefs(["native_test:manual_required", ...(current.observation?.evidenceRefs ?? []), ...(current.fillObservation?.evidenceRefs ?? [])]),
      manualResponseContext: nativeTestManualContext(current),
      }),
    },
  });
}

async function executeResponseFlow(state: RuntimeState, hh: HhPort): Promise<RuntimeEventRecord> {
  const recordedAt = new Date().toISOString();
  const vacancy = state.currentVacancy;
  const gate = latestResponseGateForCurrentVacancy(state);
  const responseUrl = responseUrlForCurrentVacancy(state);
  if (!vacancy || !gate || !responseUrl) return event(state, RUNTIME_EVENT_TYPES.runtimeBlocked, { reason: "response_flow_without_authoritative_gate" });
  const priorSubmitUncertainty = priorSubmitUncertaintyFor(state, vacancy.vacancyId);
  if (priorSubmitUncertainty) {
    return event(state, RUNTIME_EVENT_TYPES.responseLedgerCommitted, {
      record: buildSubmitBoundaryLedgerRecord(state, {
        gate,
        recordedAt,
        outcome: "manual_response",
        reasonCode: priorSubmitUncertainty.reasonCode,
        evidenceRefs: [priorSubmitUncertainty.record.responseLedgerRecordId, `uncertain_vacancy:${priorSubmitUncertainty.record.vacancyId}`],
      }),
    });
  }
  const authoritative = state.responseSafetyLedger.responseGateRecords.some((record) => record.responseGateRecordId === gate.responseGateRecordId);
  const reasonCodes = [
    authoritative ? null : "response_gate_not_authoritative",
    gate.allowed ? null : gate.finalReasonCode,
    gate.sessionId === state.sessionId && gate.vacancyId === vacancy.vacancyId ? null : "response_gate_binding_mismatch",
    isResponseSubmitCapabilityReady(state) ? null : "cap_response_submit_not_enabled",
    state.coverLetterText?.trim() ? null : "empty_cover_letter",
  ].filter((reason): reason is string => Boolean(reason));
  const authorization = {
    authority: "capital_runtime" as const,
    decision: reasonCodes.length ? "deny" as const : "allow" as const,
    authorizationId: `hh_response_flow_authorization_${state.sessionId}_${vacancy.vacancyId}_${Date.parse(recordedAt) || 0}`,
    sessionId: state.sessionId,
    vacancyId: vacancy.vacancyId,
    canonicalUrl: vacancy.url,
    responseUrl,
    responseGateRecordId: gate.responseGateRecordId,
    capabilityFlag: "cap.response_submit.enabled" as const,
    issuedAt: recordedAt,
    reasonCodes,
  };
  if (authorization.decision !== "allow" || !hh.executeResponseFlow) {
    return event(state, RUNTIME_EVENT_TYPES.responseLedgerCommitted, {
      record: buildSubmitBoundaryLedgerRecord(state, {
        gate,
        recordedAt,
        outcome: "local_error_before_submit",
        reasonCode: reasonCodes[0] ?? "execute_response_flow_port_missing",
        evidenceRefs: [`authorization:${authorization.authorizationId}`, ...reasonCodes],
      }),
    });
  }

  const attemptNumber = nextSubmitAttemptNumber(state, vacancy.vacancyId);
  const nativeTest = state.currentNativeTest?.vacancyId === vacancy.vacancyId ? state.currentNativeTest : undefined;
  const result = await hh.executeResponseFlow({
    commandId: HH_COMMAND_IDS.executeResponseFlow,
    operationId: `op_execute_response_flow_${state.sessionId}_${vacancy.vacancyId}_${attemptNumber}`,
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    controlEpoch: state.controlEpoch,
    vacancyId: vacancy.vacancyId,
    canonicalUrl: vacancy.url,
    responseUrl,
    responseAttemptId: `hh_response_flow_${state.sessionId}_${vacancy.vacancyId}_${attemptNumber}`,
    finalCoverLetterText: state.coverLetterText ?? "",
    attemptNumber,
    selectedResumeId: selectedResumeIdForCurrentResponse(state),
    confirmRelocationWarning: true,
    nativeTestGatePassed: nativeTest?.status === "filled",
    nativeTestResponseFormSnapshotId: nativeTest?.fillObservation?.responseFormSnapshotId ?? null,
    authorization,
  });
  if (result.kind !== "success") {
    return event(state, RUNTIME_EVENT_TYPES.responseLedgerCommitted, {
      record: buildSubmitBoundaryLedgerRecord(state, {
        gate,
        recordedAt,
        outcome: result.kind === "manual_response_candidate" ? "manual_response" : "local_error_before_submit",
        reasonCode: adapterFailureReason(result),
        evidenceRefs: [`authorization:${authorization.authorizationId}`, ...adapterFailureEvidenceRefs(result)],
      }),
    });
  }

  const observation = result.observation;
  if (observation.nativeTestObservation) {
    return nativeTestReadEvent(state, vacancy.vacancyId, responseUrl, observation.nativeTestObservation);
  }
  const submitEvidenceRecord = submitEvidenceFromResponseFlow(observation, recordedAt);
  const resumeResolutionGateRecord = buildHhResumeSelectionEvidence({
    sessionId: state.sessionId,
    vacancyId: vacancy.vacancyId,
    checkedAt: recordedAt,
    observation: observation.resumeSelectionObservation,
    substitutionAllowed: false,
  });
  const coverLetterGateRecord = buildHhCoverLetterEvidence({
    sessionId: state.sessionId,
    vacancyId: vacancy.vacancyId,
    checkedAt: recordedAt,
    expectedFinalLetter: state.coverLetterText ?? "",
    observation: observation.coverLetterFillObservation,
    followupAttachmentVerified: observation.followupLetterAttached,
    followupAttachmentReasonCode: observation.reasonCode,
  });
  return event(state, RUNTIME_EVENT_TYPES.responseLedgerCommitted, {
    record: buildSubmitBoundaryLedgerRecord(state, {
      gate,
      recordedAt,
      outcome: observation.flowOutcome,
      reasonCode: observation.reasonCode,
      evidenceRefs: [`authorization:${authorization.authorizationId}`, ...observation.evidenceRefs, ...(result.diagnostics.evidenceRefs ?? [])],
      submitEvidenceRecordId: submitEvidenceRecord?.submitEvidenceRecordId,
      conservativeLimitAccounting: observation.flowOutcome === "ambiguous_after_click" || observation.flowOutcome === "local_error_after_submit",
    }),
    submitEvidenceRecord,
    resumeResolutionGateRecord,
    coverLetterGateRecord,
  });
}

function submitEvidenceFromResponseFlow(observation: HhResponseFlowObservation, recordedAt: string): SubmitEvidenceRecord | undefined {
  const clicked = observation.clickStatus === "acknowledged" || observation.clickStatus === "confirmation_timeout";
  if (!clicked) return undefined;
  const evidenceKind = observation.flowOutcome === "sent_confirmed" || observation.flowOutcome === "sent_confirmed_without_letter"
    ? "direct_confirmation" as const
    : observation.flowOutcome === "local_error_after_submit"
      ? "explicit_submit_error" as const
      : "unresolved" as const;
  return {
    submitEvidenceRecordId: `submit_evidence_${observation.attemptId}_${Date.parse(recordedAt) || 0}`,
    attemptId: observation.attemptId,
    vacancyId: observation.vacancyId,
    canonicalUrl: observation.canonicalUrl,
    attemptNumber: observation.attemptNumber,
    clickConfidence: "known",
    evidenceKind,
    selectorEvidenceRefs: observation.evidenceRefs,
    textEvidenceRefs: observation.evidenceRefs,
    scopedExcludedControlDiagnostics: observation.diagnostics,
    clickTimestamp: observation.clickTimestamp ?? recordedAt,
    evidenceTimestamp: recordedAt,
    conservativeLimitAccounting: evidenceKind !== "direct_confirmation",
  };
}

function responseUrlForCurrentVacancy(state: RuntimeState): string | null {
  const path = state.currentVacancyObservation?.ordinaryResponsePath;
  if (path?.present === true && path.href && path.vacancyIdMatches !== false && path.scopedToMainActionZone !== false) return path.href;
  return state.currentVacancy?.url ?? null;
}

function nativeTestPolicyMode(state: RuntimeState): "disabled" | "answer_supported_tests" {
  return state.sessionSnapshot?.nativeTestAutomationPolicy?.mode ?? "disabled";
}

function nativeTestPolicyId(state: RuntimeState): string {
  return state.sessionSnapshot?.nativeTestAutomationPolicy?.nativeTestAutomationPolicyId ?? `native_test_policy_${state.sessionId}`;
}

function selectedResumeIdForCurrentResponse(state: RuntimeState): string | undefined {
  if (state.stage2SelectedResumeId) return state.stage2SelectedResumeId;
  const policy = state.sessionSnapshot?.resumePolicySnapshot;
  if (policy?.resumeUsageMode === "single_selected_resume" && policy.selectedResumeIds.length === 1) return policy.selectedResumeIds[0];
  return undefined;
}

function nativeTestManualContext(nativeTest: NonNullable<RuntimeState["currentNativeTest"]>): string {
  const questions = nativeTest.observation?.questions.map((question) => [
    `${question.questionKey}: ${question.questionText}`,
    `type=${question.fieldType}; required=${question.required}`,
    question.options.length ? `options=${question.options.map((option) => `${option.optionKey}:${option.label}`).join(" | ")}` : "",
  ].filter(Boolean).join("; ")).join("\n") ?? "native test observation missing";
  return [
    `reason=${nativeTest.manualReasonCode ?? "native_test_needs_human"}`,
    nativeTest.manualReason ? `details=${nativeTest.manualReason}` : "",
    `attempts=${nativeTest.attemptCount}`,
    questions,
  ].filter(Boolean).join("\n");
}

function latestResponseGateForCurrentVacancy(state: RuntimeState): RuntimeState["responseSafetyLedger"]["responseGateRecords"][number] | undefined {
  return [...state.responseSafetyLedger.responseGateRecords].reverse().find((record) => record.vacancyId === state.currentVacancy?.vacancyId);
}

/*
  Сколько неподтверждённых отправок в сессии считать системной поломкой.

  Одна такая отправка — это сбой отдельной страницы. Три подряд означают, что
  ломается сама отправка, и продолжать здесь уже опасно: каждая следующая может
  оказаться настоящим откликом, которого пользователь не видит.
*/
const MAX_UNRESOLVED_SUBMIT_UNCERTAINTIES = 3;

/* Через сколько пробовать аккаунт DeepSeek снова после временного сбоя
   страницы. Столько же держится остывание по «Messages too frequent». */
const TRANSIENT_PROVIDER_RETRY_MS = 2 * 60_000;

type SubmitUncertaintyBlock = { record: ResponseLedgerRecord; reasonCode: string };

/*
  Неподтверждённая отправка всегда закрывает повтор по СВОЕЙ вакансии: только
  там повтор стал бы вторым откликом на то же место, а это необратимо.

  Раньше в обычном режиме одна такая запись закрывала отправку по всей сессии
  до конца — узкая, повакансионная проверка работала только в Turbo. Полевой
  прогон 01–02.08.2026 показал цену: единственная ошибка загрузки страницы
  (ERR_FAILED -2) на вакансии 135560695 перевела в ручной режим все следующие
  26 откликов. За 4 часа 41 минуту сессия обработала 122 вакансии, подготовила
  27 писем силами DeepSeek и отправила ноль.

  Session-wide остановка сохранена, но как предохранитель от системной поломки:
  она включается с третьей неподтверждённой отправки, а не с первой.
*/
function priorSubmitUncertaintyFor(state: RuntimeState, vacancyId: string): SubmitUncertaintyBlock | undefined {
  const unresolved = state.responseLedger.records.filter((record) => record.conservativeAmbiguityCount);
  const sameVacancy = unresolved.find((record) => record.vacancyId === vacancyId);
  if (sameVacancy) return { record: sameVacancy, reasonCode: "prior_submit_uncertainty_requires_reconciliation" };
  const systemic = unresolved.length >= MAX_UNRESOLVED_SUBMIT_UNCERTAINTIES ? unresolved[0] : undefined;
  return systemic ? { record: systemic, reasonCode: "repeated_submit_uncertainty_requires_reconciliation" } : undefined;
}

function nextSubmitAttemptNumber(state: RuntimeState, vacancyId: string): number {
  return state.responseLedger.records.filter((record) => record.vacancyId === vacancyId).length + 1;
}

function buildSubmitBoundaryLedgerRecord(state: RuntimeState, input: {
  gate: RuntimeState["responseSafetyLedger"]["responseGateRecords"][number];
  recordedAt: string;
  outcome: ResponseLedgerOutcome;
  reasonCode: string;
  evidenceRefs: readonly string[];
  conservativeLimitAccounting?: boolean;
  submitEvidenceRecordId?: string;
}): ResponseLedgerRecord {
  const outcomeLedgerRecord = input.gate.responseOutcomeLedgerRecord;
  return buildResponseLedgerRecordFromOutcomeLedgerRecord({
    sessionId: state.sessionId,
    vacancyId: input.gate.vacancyId,
    recordedAt: input.recordedAt,
    outcome: input.outcome,
    reasonCode: input.reasonCode,
    evidenceRefs: uniqueEvidenceRefs([
      input.gate.responseGateRecordId,
      ...(outcomeLedgerRecord ? [outcomeLedgerRecord.responseOutcomeLedgerRecordId] : []),
      ...input.evidenceRefs,
      input.submitEvidenceRecordId ?? "",
    ]),
    responseGateRecordId: input.gate.responseGateRecordId,
    responseOutcomeLedgerRecordId: outcomeLedgerRecord?.responseOutcomeLedgerRecordId,
    submitEvidenceRecordId: input.submitEvidenceRecordId,
    anomalyClass: input.outcome === "ambiguous_after_click" || input.outcome === "local_error_after_submit" ? "submit_uncertainty" : outcomeLedgerRecord?.anomalyClass,
    conservativeLimitAccounting: input.conservativeLimitAccounting,
  });
}

function adapterFailureReason(result: { kind: string; reason?: string; operation?: string; blockerClass?: string }): string {
  return result.reason ?? result.blockerClass ?? result.operation ?? result.kind;
}

function adapterFailureEvidenceRefs(result: unknown): string[] {
  const value = result as { diagnostics?: { evidenceRefs?: string[] }; confidenceEvidence?: { evidenceRefs?: string[] } };
  return value.diagnostics?.evidenceRefs ?? value.confidenceEvidence?.evidenceRefs ?? [];
}

function adapterBlockedEvent(
  state: RuntimeState,
  result: { kind: string; reason?: string; operation?: string; blockerClass?: string; diagnostics?: { evidenceRefs?: string[]; notes?: string[] }; confidenceEvidence?: { evidenceRefs?: string[]; notes?: string[] } },
  extra: Record<string, unknown> = {},
): RuntimeEventRecord {
  const reason = adapterFailureReason(result);
  if (isAutoRecoverableRuntimeReason(reason)) {
    return autoRetryParkingEvent(state, reason, {
      adapterKind: result.kind,
      diagnosticsNotes: result.diagnostics?.notes ?? result.confidenceEvidence?.notes ?? [],
      ...extra,
    }, adapterFailureEvidenceRefs(result));
  }
  return event(state, RUNTIME_EVENT_TYPES.runtimeBlocked, {
    reason,
    adapterKind: result.kind,
    evidenceRefs: adapterFailureEvidenceRefs(result),
    diagnosticsNotes: result.diagnostics?.notes ?? result.confidenceEvidence?.notes ?? [],
    ...extra,
  });
}

function autoRetryParkingEvent(
  state: RuntimeState,
  reason: string | undefined,
  diagnostics: Record<string, unknown> = {},
  conditionEvidenceRefs: readonly string[] = [],
  extraPayload: Record<string, unknown> = {},
  recoveryAttempt = 1,
): RuntimeEventRecord {
  const parkedAt = new Date().toISOString();
  return event(state, RUNTIME_EVENT_TYPES.sessionParked, {
    ...extraPayload,
    record: {
      parkingResumeRecordId: `parking_adapter_${state.sessionId}_${parkedAt.replace(/[-:.]/g, "")}`,
      sessionId: state.sessionId,
      kind: "adapter_retry_delay",
      parkedSessionState: "processing",
      queueCursor: state.queueCursor,
      wakeReasonId: WAKE_REASON_ID_MAP.adapterRetryDelay,
      conditionEvidenceRefs: [...conditionEvidenceRefs],
      parkedAt,
      resumeAfter: autoRecoverableResumeAfter(reason, parkedAt, recoveryAttempt),
      diagnostics: { reason, ...diagnostics },
    },
  });
}

function isRecoverableSourceCollectionBlock(reason: string | undefined): reason is string {
  return reason === "search_not_fully_hydrated" || reason === "search_pagination_not_observed";
}

function uniqueEvidenceRefs(refs: readonly string[]): string[] {
  return [...new Set(refs.filter(Boolean))];
}

function toQueueCandidates(candidates: readonly VacancyRef[]): RuntimeHhQueueCandidate[] {
  return candidates.map((candidate) => ({
    sourceId: candidate.sourceId,
    sourceAttributionKey: candidate.sourceAttributionKey,
    vacancyId: candidate.vacancyId,
    canonicalUrl: candidate.url,
    title: candidate.title ?? null,
    company: candidate.company ?? null,
    actionState: "ordinary_apply",
    queueAdmission: "ai_eligible",
    diagnostics: [],
  }));
}

function queueCandidatesFromSearchObservation(observation: HhSearchPageObservation): RuntimeHhQueueCandidate[] {
  const queue = observation.queueCandidates?.length ? observation.queueCandidates.map((candidate) => ({ ...candidate })) : toQueueCandidates(observation.candidates);
  const seen = new Set(queue.map((candidate) => candidate.vacancyId));
  const ignored = observation.ignoredCandidates
    .filter((candidate) => candidate.vacancyId && !seen.has(candidate.vacancyId))
    .map((candidate): RuntimeHhQueueCandidate => ({
      sourceId: observation.candidates[0]?.sourceId ?? "unknown_source",
      sourceAttributionKey: observation.candidates[0]?.sourceAttributionKey ?? "unknown_source",
      vacancyId: candidate.vacancyId ?? "",
      canonicalUrl: canonicalHhVacancyUrl(candidate.vacancyId ?? ""),
      title: null,
      company: null,
      actionState: toRuntimeActionState(candidate.reason),
      queueAdmission: "diagnostic_only",
      diagnostics: [candidate.reason],
    }));
  return [...queue, ...ignored];
}

function toRuntimeActionState(reason: string): RuntimeHhQueueCandidate["actionState"] {
  return reason === "already_applied" || reason === "discard_or_rejected" || reason === "invited" || reason === "chat_or_contacts_only" || reason === "ordinary_apply" ? reason : "unknown";
}

function queueCandidateFromDirectVacancySource(source: SourceInput): RuntimeHhQueueCandidate | null {
  if (!source.vacancyId) return null;
  return { sourceId: source.sourceId, sourceAttributionKey: source.sourceAttributionKey, vacancyId: source.vacancyId, canonicalUrl: source.url, title: null, company: null, actionState: "ordinary_apply", queueAdmission: "ai_eligible", diagnostics: [] };
}

function markVacancyTerminal(state: RuntimeState): RuntimeEventRecord {
  if (!state.currentVacancy) return event(state, RUNTIME_EVENT_TYPES.runtimeBlocked, { reason: "vacancy_observation_not_ready" });
  if (state.mode === "collect") {
    return event(state, RUNTIME_EVENT_TYPES.hhVacancyTerminalRecorded, {
      record: terminalRecordFor(state, "terminal_before_ai", "collected_read_only", ["runtime_collect_read_only"]),
    });
  }
  if (state.mode === "collect_plus_process_plus_respond") {
    const ledger = latestResponseLedgerRecordForCurrentVacancy(state);
    if (ledger) {
      return event(state, RUNTIME_EVENT_TYPES.hhVacancyTerminalRecorded, {
        record: terminalRecordFor(state, terminalKindFromResponseLedgerOutcome(ledger.outcome), ledger.reasonCode, uniqueEvidenceRefs([ledger.responseLedgerRecordId, ...ledger.evidenceRefs])),
      });
    }
  }
  if (state.mode === "collect_plus_process_plus_respond" && state.responseAttemptState === "preflight_blocked") {
    const gate = [...state.responseSafetyLedger.responseGateRecords].reverse().find((record) => record.vacancyId === state.currentVacancy?.vacancyId);
    return event(state, RUNTIME_EVENT_TYPES.hhVacancyTerminalRecorded, {
      record: terminalRecordFor(state, "local_error_before_submit", gate?.finalReasonCode ?? "response_preflight_blocked", gate ? [gate.responseGateRecordId] : []),
    });
  }
  const routeDecision = state.stage1 ? acceptAiRouteForHhVacancy(state, state.stage1) : null;
  const kind = state.coverLetterText ? "letter_ready" : routeDecision?.action === "terminal" ? routeDecision.terminalKind : "terminal_before_ai";
  const reasonCode = state.coverLetterText ? "letter_ready" : routeDecision?.action === "terminal" ? routeDecision.reasonCode : "terminal_before_ai";
  return event(state, RUNTIME_EVENT_TYPES.hhVacancyTerminalRecorded, { record: terminalRecordFor(state, kind, reasonCode, ["runtime_collect_plus_process"]) });
}

function latestResponseLedgerRecordForCurrentVacancy(state: RuntimeState): ResponseLedgerRecord | undefined {
  return [...state.responseLedger.records].reverse().find((record) => record.vacancyId === state.currentVacancy?.vacancyId);
}

function terminalKindFromResponseLedgerOutcome(outcome: ResponseLedgerOutcome): HhVacancyTerminalKind {
  switch (outcome) {
    case "sent_confirmed": return "sent_confirmed";
    case "sent_confirmed_without_letter": return "sent_confirmed_without_letter";
    case "manual_response":
    case "manually_sendable": return "manually_sendable";
    case "impossible_to_send": return "impossible_to_send";
    case "already_applied": return "already_applied";
    case "ambiguous_after_click":
    case "local_error_after_submit": return "local_error_after_submit";
    default: return "local_error_before_submit";
  }
}

function startNextVacancyOrFinish(state: RuntimeState): RuntimeEventRecord {
  const next = selectNextHhVacancyAfterTerminal(state.queue, state.hhVacancyTerminals, state.currentVacancy?.vacancyId);
  return next
    ? event(state, RUNTIME_EVENT_TYPES.hhNextVacancySelected, { queueCursor: next.queueCursor, vacancyId: next.vacancy.vacancyId })
    : postSessionAnalysisStartOrDone(state);
}

function sessionDonePayload(state: RuntimeState): Record<string, unknown> {
  return {
    terminalVacancyCount: state.hhVacancyTerminals.length,
    fitCapsuleCount: buildFitCapsulesList(state, new Date().toISOString()).items.length,
  };
}

function postSessionAnalysisStartOrDone(state: RuntimeState): RuntimeEventRecord {
  if (!shouldRunPostSessionAnalysis(state) || state.marketIntelligenceState.terminalProcessingRequested) {
    return event(state, RUNTIME_EVENT_TYPES.sessionDone, sessionDonePayload(state));
  }
  const createdAt = new Date().toISOString();
  const fitCapsulesList = buildFitCapsulesList(state, createdAt);
  const sameChatUnit = queuedMarketSameChatUnit(state.sessionId, createdAt);
  return event(state, RUNTIME_EVENT_TYPES.postSessionAnalysisStarted, {
    fitCapsulesList,
    fitCapsuleCount: fitCapsulesList.items.length,
    marketSameChatUnit: sameChatUnit,
    companionFinalSessionReportStatus: "queued",
  });
}

function shouldRunPostSessionAnalysis(state: RuntimeState): boolean {
  return state.mode !== "collect"
    && state.externalAiConsentAccepted
    && state.hhVacancyTerminals.length > 0
    && isCapabilityEnabled(state.capabilityFlags, "cap.ai_processing.enabled")
    && isCapabilityEnabled(state.capabilityFlags, "cap.market_intelligence.enabled")
    && isCapabilityEnabled(state.capabilityFlags, "cap.companion_ai.enabled");
}

function queuedMarketSameChatUnit(sessionId: string, createdAt: string): MarketIntelligenceSameChatUnit {
  const unit = createMarketIntelligenceSameChatUnit(sessionId, createdAt);
  return {
    ...unit,
    status: "queued",
    finalMarketAnalysisTaskId: `${unit.sameChatUnitId}_market.final_market_analysis`,
    profileVsMarketTaskId: `${unit.sameChatUnitId}_market.profile_vs_market`,
  };
}

async function runMarketIntelligenceReport(state: RuntimeState, ai: AiProviderPort): Promise<RuntimeEventRecord> {
  if (!aiProcessingEnabled(state)) return aiCapabilityBlockedEvent(state);
  if (!isCapabilityEnabled(state.capabilityFlags, "cap.market_intelligence.enabled")) return capabilityBlockedEvent(state, "cap_market_intelligence_not_enabled");
  const acceptedAt = currentEffectCreatedAt(state, "RUN_MARKET_INTELLIGENCE_REPORT");
  const unit = state.marketIntelligenceState.sameChatUnit ?? queuedMarketSameChatUnit(state.sessionId, acceptedAt);
  const fitCapsuleCount = (state.marketIntelligenceState.fitCapsulesList ?? buildFitCapsulesList(state, acceptedAt)).items.length;
  const firstPrompt = await renderMarketFinalAnalysisPrompt(state);
  if (firstPrompt.disabledReason) return marketReportEvent(state, failedMarketUnit(unit, firstPrompt.disabledReason, acceptedAt), failedMarketReport(state, unit, firstPrompt.disabledReason, acceptedAt), fitCapsuleCount);

  const deepSeekSpaceIds = eligibleDeepSeekSpaceIds(state.deepSeekSpacePool);
  if (!deepSeekSpaceIds.length) {
    const reason = "deepseek_space_pool_exhausted";
    return marketReportEvent(state, failedMarketUnit(unit, reason, acceptedAt), failedMarketReport(state, unit, reason, acceptedAt), fitCapsuleCount);
  }
  const firstTaskId = unit.finalMarketAnalysisTaskId ?? `${unit.sameChatUnitId}_market.final_market_analysis`;
  const secondTaskId = unit.profileVsMarketTaskId ?? `${unit.sameChatUnitId}_market.profile_vs_market`;
  const aiAttemptRecords: AiAttemptRecord[] = [];
  const secondPrompt = await renderMarketProfileVsMarketPrompt(state);
  if (secondPrompt.disabledReason) return marketReportEvent(state, failedMarketUnit(unit, secondPrompt.disabledReason, acceptedAt), failedMarketReport(state, unit, secondPrompt.disabledReason, acceptedAt), fitCapsuleCount);
  let lastReason = "market_report_attempt_budget_exhausted";
  let lastFirstAnswerHash: string | undefined;
  let lastSecondAnswerHash: string | undefined;
  let retrySettings: DeepSeekSettings | undefined;
  let secondAttemptNumber = 0;

  marketUnitAttempts:
  for (let unitAttemptNumber = 1; unitAttemptNumber <= DEEPSEEK_REPORT_MAX_ATTEMPTS; unitAttemptNumber += 1) {
    const suffix = reportAttemptSuffix(unitAttemptNumber);
    const deepSeekSpaceId = deepSeekSpaceIds[(unitAttemptNumber - 1) % deepSeekSpaceIds.length]!;
    const configuredSettings = resolveDeepSeekSettingsForSpace(state.sessionSnapshot?.deepSeekSettingsBySpaceId, deepSeekSpaceId, state.sessionSnapshot?.deepSeekSettings ?? DEFAULT_DEEPSEEK_SETTINGS);
    const settings = retrySettings ?? configuredSettings;
    const firstCommand: DeepSeekRunStageCommand = {
      commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
      operationId: `op_market_final_analysis_${state.sessionId}${suffix}`,
      sessionId: state.sessionId,
      correlationId: state.correlationId,
      controlEpoch: state.controlEpoch,
      aiTaskId: firstTaskId,
      deepSeekSpaceId,
      stage: "market_final_market_analysis",
      promptText: firstPrompt.text,
      promptHash: firstPrompt.promptHash,
      settings,
      timeoutMs: 300000,
      attemptNumber: unitAttemptNumber,
      preSubmitAssistantCount: 0,
    };
    const setup = await ai.prepareFreshChat({
      commandId: unitAttemptNumber === 1 ? DEEPSEEK_COMMAND_IDS.createFreshChat : DEEPSEEK_COMMAND_IDS.resetWithFreshChat,
      operationId: `op_market_intelligence_fresh_chat_${state.sessionId}${suffix}`,
      sessionId: state.sessionId,
      correlationId: state.correlationId,
      controlEpoch: state.controlEpoch,
      aiTaskId: firstTaskId,
      deepSeekSpaceId,
      settings,
      timeoutMs: 120000,
    });
    if (setup.kind !== "success") {
      lastReason = adapterFailureReason(setup);
      aiAttemptRecords.push(aiAttemptRecordForPreSubmitFailure(state, firstCommand, setup, acceptedAt));
      if (shouldRetryDeepSeekReportFailure(setup, unitAttemptNumber)) {
        retrySettings = reportRetrySettings(settings, setup);
        await reportRetryDelay(unitAttemptNumber);
        continue;
      }
      return marketReportEvent(state, failedMarketUnit(unit, lastReason, acceptedAt), failedMarketReport(state, unit, lastReason, acceptedAt), fitCapsuleCount, lastFirstAnswerHash, lastSecondAnswerHash, aiAttemptRecords);
    }

    const firstStartedAt = new Date().toISOString();
    const first = await runReportStage(ai, firstCommand);
    const firstFinishedAt = new Date().toISOString();
    if (first.kind !== "success") {
      lastReason = adapterFailureReason(first);
      aiAttemptRecords.push(aiAttemptRecordForAdapterResult(state, firstCommand, first, firstStartedAt, firstFinishedAt));
      if (shouldRetryDeepSeekReportFailure(first, unitAttemptNumber)) {
        retrySettings = reportRetrySettings(settings, first);
        await reportRetryDelay(unitAttemptNumber);
        continue;
      }
      return marketReportEvent(state, failedMarketUnit(unit, lastReason, acceptedAt), failedMarketReport(state, unit, lastReason, acceptedAt), fitCapsuleCount, lastFirstAnswerHash, lastSecondAnswerHash, aiAttemptRecords);
    }

    lastFirstAnswerHash = first.observation.answerHash;
    const firstText = first.observation.text.trim();
    const firstAccepted = acceptMarketFirstPromptProviderContext({ unit: { ...unit, status: "queued" }, boundStableNonRefusalAnswerObserved: Boolean(firstText) && !isExactDeepSeekLocalRefusal(firstText), acceptedAt });
    aiAttemptRecords.push(aiAttemptRecordForSuccess(state, firstCommand, first, firstStartedAt, firstFinishedAt, firstAccepted.accepted ? { accepted: true } : { accepted: false, reason: firstAccepted.reason }));
    if (!firstAccepted.accepted) return marketReportEvent(state, firstAccepted.unit, failedMarketReport(state, unit, firstAccepted.reason, acceptedAt), fitCapsuleCount, lastFirstAnswerHash, undefined, aiAttemptRecords);
    let secondPreSubmitAssistantCount = first.observation.bindingEvidence.assistantAnswerIndex;
    let secondPreSubmitLatestAssistantHash: string | undefined = first.observation.answerHash;

    for (let sameChatAttempt = 1; sameChatAttempt <= DEEPSEEK_REPORT_MAX_ATTEMPTS; sameChatAttempt += 1) {
      secondAttemptNumber += 1;
      const secondSuffix = reportAttemptSuffix(secondAttemptNumber);
      const secondCommand: DeepSeekRunStageCommand = {
        commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
        operationId: `op_market_profile_vs_market_${state.sessionId}${secondSuffix}`,
        sessionId: state.sessionId,
        correlationId: state.correlationId,
        controlEpoch: state.controlEpoch,
        aiTaskId: secondTaskId,
        deepSeekSpaceId,
        stage: "market_profile_vs_market",
        promptText: secondPrompt.text,
        promptHash: secondPrompt.promptHash,
        settings,
        timeoutMs: 300000,
        attemptNumber: secondAttemptNumber,
        preSubmitAssistantCount: secondPreSubmitAssistantCount,
        preSubmitLatestAssistantHash: secondPreSubmitLatestAssistantHash,
      };
      const secondStartedAt = new Date().toISOString();
      const second = await runReportStage(ai, secondCommand);
      const secondFinishedAt = new Date().toISOString();
      if (second.kind !== "success") {
        lastReason = adapterFailureReason(second);
        aiAttemptRecords.push(aiAttemptRecordForAdapterResult(state, secondCommand, second, secondStartedAt, secondFinishedAt));
        if (second.kind === "retryable_infrastructure_error" && isDeepSeekProviderBusyInstantReason(second.reason)) {
          if (unitAttemptNumber < DEEPSEEK_REPORT_MAX_ATTEMPTS) {
            retrySettings = reportRetrySettings(settings, second);
            await reportRetryDelay(unitAttemptNumber);
            continue marketUnitAttempts;
          }
          return marketReportEvent(state, failedMarketUnit(firstAccepted.unit, lastReason, acceptedAt), failedMarketReport(state, unit, lastReason, acceptedAt), fitCapsuleCount, lastFirstAnswerHash, undefined, aiAttemptRecords);
        }
        if (shouldRetryDeepSeekReportFailure(second, sameChatAttempt)) {
          await reportRetryDelay(sameChatAttempt);
          continue;
        }
        return marketReportEvent(state, failedMarketUnit(firstAccepted.unit, lastReason, acceptedAt), failedMarketReport(state, unit, lastReason, acceptedAt), fitCapsuleCount, lastFirstAnswerHash, undefined, aiAttemptRecords);
      }

      lastSecondAnswerHash = second.observation.answerHash;
      secondPreSubmitAssistantCount = second.observation.bindingEvidence.assistantAnswerIndex;
      secondPreSubmitLatestAssistantHash = second.observation.answerHash;
      const parsed = parseMarketProfileVsMarketReport(second.observation.text);
      aiAttemptRecords.push(aiAttemptRecordForSuccess(state, secondCommand, second, secondStartedAt, secondFinishedAt, parsed.accepted ? { accepted: true } : { accepted: false, reason: parsed.reason }));
      if (!parsed.accepted) {
        lastReason = parsed.reason;
        if (sameChatAttempt < DEEPSEEK_REPORT_MAX_ATTEMPTS) {
          await reportRetryDelay(sameChatAttempt);
          continue;
        }
        return marketReportEvent(state, failedMarketUnit(firstAccepted.unit, lastReason, acceptedAt), failedMarketReport(state, unit, lastReason, acceptedAt), fitCapsuleCount, lastFirstAnswerHash, lastSecondAnswerHash, aiAttemptRecords);
      }
      const accepted = acceptMarketSecondPromptTaggedReport({ unit: firstAccepted.unit, parsedTaggedAnswer: parsed.parsedTaggedAnswer, acceptedAt });
      return marketReportEvent(state, { ...accepted.unit, finalMarketAnalysisTaskId: firstTaskId, profileVsMarketTaskId: secondTaskId }, accepted.report, fitCapsuleCount, lastFirstAnswerHash, lastSecondAnswerHash, aiAttemptRecords);
    }
  }
  return marketReportEvent(state, failedMarketUnit(unit, lastReason, acceptedAt), failedMarketReport(state, unit, lastReason, acceptedAt), fitCapsuleCount, lastFirstAnswerHash, lastSecondAnswerHash, aiAttemptRecords);
}

async function runCompanionFinalSessionReport(state: RuntimeState, ai: AiProviderPort): Promise<RuntimeEventRecord> {
  if (!aiProcessingEnabled(state)) return aiCapabilityBlockedEvent(state);
  if (!isCapabilityEnabled(state.capabilityFlags, "cap.companion_ai.enabled")) return capabilityBlockedEvent(state, "cap_companion_ai_not_enabled");
  const acceptedAt = currentEffectCreatedAt(state, "RUN_COMPANION_FINAL_SESSION_REPORT");
  const prompt = await renderCompanionFinalSessionReportPrompt(state, acceptedAt);
  if (prompt.disabledReason) return companionReportEvent(state, failedCompanionReport(state, prompt.disabledReason, acceptedAt));
  const aiTaskId = `companion.final_session_report_${state.sessionId}`;
  const deepSeekSpaceIds = eligibleDeepSeekSpaceIds(state.deepSeekSpacePool);
  if (!deepSeekSpaceIds.length) return companionReportEvent(state, failedCompanionReport(state, "deepseek_space_pool_exhausted", acceptedAt));
  const aiAttemptRecords: AiAttemptRecord[] = [];
  let lastReason = "companion_report_attempt_budget_exhausted";
  let lastAnswerHash: string | undefined;
  let retrySettings: DeepSeekSettings | undefined;
  for (let attemptNumber = 1; attemptNumber <= DEEPSEEK_REPORT_MAX_ATTEMPTS; attemptNumber += 1) {
    const suffix = reportAttemptSuffix(attemptNumber);
    const deepSeekSpaceId = deepSeekSpaceIds[(attemptNumber - 1) % deepSeekSpaceIds.length]!;
    const configuredSettings = resolveDeepSeekSettingsForSpace(state.sessionSnapshot?.deepSeekSettingsBySpaceId, deepSeekSpaceId, state.sessionSnapshot?.deepSeekSettings ?? DEFAULT_DEEPSEEK_SETTINGS);
    const settings = retrySettings ?? configuredSettings;
    const command: DeepSeekRunStageCommand = {
      commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
      operationId: `op_companion_final_session_report_${state.sessionId}${suffix}`,
      sessionId: state.sessionId,
      correlationId: state.correlationId,
      controlEpoch: state.controlEpoch,
      aiTaskId,
      deepSeekSpaceId,
      stage: "companion_final_session_report",
      promptText: prompt.text,
      promptHash: prompt.promptHash,
      settings,
      timeoutMs: 300000,
      attemptNumber,
      preSubmitAssistantCount: 0,
    };
    const setup = await ai.prepareFreshChat({
      commandId: attemptNumber === 1 ? DEEPSEEK_COMMAND_IDS.createFreshChat : DEEPSEEK_COMMAND_IDS.resetWithFreshChat,
      operationId: `op_companion_final_session_fresh_chat_${state.sessionId}${suffix}`,
      sessionId: state.sessionId,
      correlationId: state.correlationId,
      controlEpoch: state.controlEpoch,
      aiTaskId,
      deepSeekSpaceId,
      settings,
      timeoutMs: 120000,
    });
    if (setup.kind !== "success") {
      lastReason = adapterFailureReason(setup);
      aiAttemptRecords.push(aiAttemptRecordForPreSubmitFailure(state, command, setup, acceptedAt));
      if (shouldRetryDeepSeekReportFailure(setup, attemptNumber)) {
        retrySettings = reportRetrySettings(settings, setup);
        await reportRetryDelay(attemptNumber);
        continue;
      }
      return companionReportEvent(state, failedCompanionReport(state, lastReason, acceptedAt), lastAnswerHash, aiAttemptRecords);
    }
    const startedAt = new Date().toISOString();
    const answer = await runReportStage(ai, command);
    const finishedAt = new Date().toISOString();
    if (answer.kind !== "success") {
      lastReason = adapterFailureReason(answer);
      aiAttemptRecords.push(aiAttemptRecordForAdapterResult(state, command, answer, startedAt, finishedAt));
      if (shouldRetryDeepSeekReportFailure(answer, attemptNumber)) {
        retrySettings = reportRetrySettings(settings, answer);
        await reportRetryDelay(attemptNumber);
        continue;
      }
      return companionReportEvent(state, failedCompanionReport(state, lastReason, acceptedAt), lastAnswerHash, aiAttemptRecords);
    }
    lastAnswerHash = answer.observation.answerHash;
    const parsed = parseCompanionFinalSessionReport(answer.observation.text);
    aiAttemptRecords.push(aiAttemptRecordForSuccess(state, command, answer, startedAt, finishedAt, parsed.accepted ? { accepted: true } : { accepted: false, reason: parsed.reason }));
    if (!parsed.accepted) {
      lastReason = parsed.reason;
      if (attemptNumber < DEEPSEEK_REPORT_MAX_ATTEMPTS) {
        await reportRetryDelay(attemptNumber);
        continue;
      }
      return companionReportEvent(state, failedCompanionReport(state, lastReason, acceptedAt), lastAnswerHash, aiAttemptRecords);
    }
    return companionReportEvent(state, acceptCompanionFinalSessionReport({ sessionId: state.sessionId, parsedReport: parsed.parsedReport, acceptedAt }), lastAnswerHash, aiAttemptRecords);
  }
  return companionReportEvent(state, failedCompanionReport(state, lastReason, acceptedAt), lastAnswerHash, aiAttemptRecords);
}

const DEEPSEEK_REPORT_MAX_ATTEMPTS = 3;
const DEEPSEEK_REPORT_RETRY_DELAY_MS = 250;

function reportAttemptSuffix(attemptNumber: number): string {
  return attemptNumber === 1 ? "" : `_retry_${attemptNumber}`;
}

function shouldRetryDeepSeekReportFailure(result: Exclude<AdapterCommandResult<unknown>, { kind: "success" }>, attemptNumber: number): boolean {
  if (attemptNumber >= DEEPSEEK_REPORT_MAX_ATTEMPTS) return false;
  if (adapterFailureReason(result) === "generation_in_progress" || reportPromptWasSubmitted(result)) return false;
  if (result.kind === "timeout" || result.kind === "provider_or_runtime_error") return true;
  if (result.kind === "local_blocker") return result.reason === "technical_error";
  if (result.kind !== "retryable_infrastructure_error") return false;
  return !isDeepSeekProviderRateLimitReason(result.reason);
}

function reportRetrySettings(current: DeepSeekSettings, result: Exclude<AdapterCommandResult<unknown>, { kind: "success" }>): DeepSeekSettings {
  return result.kind === "retryable_infrastructure_error" && isDeepSeekProviderBusyInstantReason(result.reason)
    ? { responseMode: "instant", deepThinkEnabled: false, searchEnabled: false }
    : current;
}

async function runReportStage(ai: AiProviderPort, command: DeepSeekRunStageCommand): Promise<AdapterCommandResult<BoundStableAnswer>> {
  let result = await ai.runStage(command);
  for (let waitNumber = 0; waitNumber < DEEPSEEK_REPORT_MAX_ATTEMPTS && shouldResumeReportGeneration(result); waitNumber += 1) {
    result = await ai.runStage({ ...command, resumeWaitingOnly: true });
  }
  return result;
}

function shouldResumeReportGeneration(result: AdapterCommandResult<BoundStableAnswer>): boolean {
  if (result.kind === "retryable_infrastructure_error" && result.reason === "generation_in_progress") return true;
  return result.kind === "timeout"
    && result.operation === "deepseek_wait_for_bound_answer"
    && reportPromptWasSubmitted(result);
}

function reportPromptWasSubmitted(result: Exclude<AdapterCommandResult<unknown>, { kind: "success" }>): boolean {
  const diagnostics = adapterDiagnostics(result).deepSeek;
  return diagnostics?.promptInsertedExact === true || diagnostics?.resumeWaitingOnly === true;
}

async function reportRetryDelay(attemptNumber: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, Math.min(1_000, DEEPSEEK_REPORT_RETRY_DELAY_MS * attemptNumber)));
}

function marketReportEvent(
  state: RuntimeState,
  unit: MarketIntelligenceSameChatUnit,
  report: MarketIntelligenceReport,
  fitCapsuleCount: number,
  firstAnswerHash?: string,
  secondAnswerHash?: string,
  aiAttemptRecords?: AiAttemptRecord[],
): RuntimeEventRecord {
  return event(state, RUNTIME_EVENT_TYPES.marketIntelligenceReportAccepted, { unit, report, fitCapsuleCount, firstAnswerHash, secondAnswerHash, aiAttemptRecords });
}

function companionReportEvent(state: RuntimeState, report: CompanionFinalSessionReport, answerHash?: string, aiAttemptRecords?: AiAttemptRecord[]): RuntimeEventRecord {
  return event(state, RUNTIME_EVENT_TYPES.companionFinalSessionReportAccepted, { report, answerHash, aiAttemptRecords });
}

function aiAttemptRecordForPreSubmitFailure(
  state: RuntimeState,
  command: DeepSeekRunStageCommand,
  result: Exclude<AdapterCommandResult<unknown>, { kind: "success" }>,
  at: string,
): AiAttemptRecord {
  return aiAttemptRecordForAdapterResult(state, command, result, at, at);
}

function aiAttemptRecordForAdapterResult(
  state: RuntimeState,
  command: DeepSeekRunStageCommand,
  result: Exclude<AdapterCommandResult<unknown>, { kind: "success" }>,
  startedAt: string,
  finishedAt: string,
): AiAttemptRecord {
  const reason = adapterFailureReason(result);
  const diagnostics = adapterDiagnostics(result);
  const providerHealthStatus = providerHealthStatusForDeepSeekAdapterFailure(result, reason) ?? undefined;
  return {
    aiAttemptId: `ai_attempt_${command.aiTaskId}_${command.attemptNumber}`,
    aiTaskId: command.aiTaskId,
    sessionId: state.sessionId,
    vacancyId: state.currentVacancy?.vacancyId,
    deepSeekSpaceId: command.deepSeekSpaceId,
    stage: command.stage,
    operationId: command.operationId,
    attemptNumber: command.attemptNumber,
    status: result.kind === "timeout" ? "timed_out" : providerHealthStatus ? "provider_health_observed" : "local_ai_error",
    promptHash: command.promptHash,
    promptInputSnapshotId: `${command.aiTaskId}:${command.promptHash}`,
    timeoutMs: command.timeoutMs,
    attemptDeadlineAt: new Date(Date.parse(startedAt) + command.timeoutMs).toISOString(),
    providerSettingsVerified: diagnostics.deepSeek?.settingsVerified,
    promptInsertedExact: diagnostics.deepSeek?.promptInsertedExact,
    sendReadinessObserved: diagnostics.deepSeek?.submitControlState === "enabled",
    validatorOutcome: { accepted: false, reason },
    providerHealthStatus,
    createdAt: startedAt,
    updatedAt: finishedAt,
    evidenceRefs: aiAttemptEvidenceRefs(command.promptHash, undefined, diagnostics),
  };
}

function aiAttemptRecordForSuccess(
  state: RuntimeState,
  command: DeepSeekRunStageCommand,
  result: Extract<AdapterCommandResult<BoundStableAnswer>, { kind: "success" }>,
  startedAt: string,
  finishedAt: string,
  validatorOutcome: NonNullable<AiAttemptRecord["validatorOutcome"]>,
): AiAttemptRecord {
  return {
    aiAttemptId: `ai_attempt_${command.aiTaskId}_${command.attemptNumber}`,
    aiTaskId: command.aiTaskId,
    sessionId: state.sessionId,
    vacancyId: state.currentVacancy?.vacancyId,
    deepSeekSpaceId: command.deepSeekSpaceId,
    stage: command.stage,
    operationId: command.operationId,
    attemptNumber: command.attemptNumber,
    status: validatorOutcome.accepted ? "accepted" : "local_ai_error",
    promptHash: command.promptHash,
    promptInputSnapshotId: `${command.aiTaskId}:${command.promptHash}`,
    answerHash: result.observation.answerHash,
    timeoutMs: command.timeoutMs,
    attemptDeadlineAt: new Date(Date.parse(startedAt) + command.timeoutMs).toISOString(),
    providerSettingsVerified: result.diagnostics.deepSeek?.settingsVerified,
    promptInsertedExact: result.diagnostics.deepSeek?.promptInsertedExact,
    sendReadinessObserved: result.diagnostics.deepSeek?.submitControlState === "enabled",
    bindingEvidence: {
      promptHash: result.observation.bindingEvidence.promptHash,
      submittedPromptHash: result.observation.bindingEvidence.submittedPromptHash,
      assistantAnswerIndex: result.observation.bindingEvidence.assistantAnswerIndex,
      preSubmitAssistantCount: result.observation.bindingEvidence.preSubmitAssistantCount,
      preSubmitLatestAssistantHash: result.observation.bindingEvidence.preSubmitLatestAssistantHash,
      answerSourceMode: result.observation.bindingEvidence.answerSourceMode,
      stable: result.observation.bindingEvidence.stable,
    },
    validatorOutcome,
    createdAt: startedAt,
    updatedAt: finishedAt,
    evidenceRefs: aiAttemptEvidenceRefs(command.promptHash, result.observation.answerHash, result.diagnostics),
  };
}

function currentEffectCreatedAt(state: RuntimeState, effectType: WorkflowEffect["type"], fallback = new Date().toISOString()): string {
  return [...state.durableUnits].reverse().find((unit) =>
    unit.effect.type === effectType &&
    (unit.status === "effect_in_flight" || unit.status === "persisted_before_effect" || unit.status === "planned")
  )?.createdAt ?? fallback;
}

function adapterDiagnostics(result: Exclude<AdapterCommandResult<unknown>, { kind: "success" }>): AdapterDiagnostics {
  return result.kind === "global_blocker_candidate" ? result.confidenceEvidence : result.diagnostics;
}

function aiAttemptEvidenceRefs(promptHash: string, answerHash: string | undefined, diagnostics: AdapterDiagnostics): string[] {
  return [
    `prompt_hash:${promptHash}`,
    answerHash ? `answer_hash:${answerHash}` : "",
    ...(diagnostics.evidenceRefs ?? []),
    ...(diagnostics.deepSeek?.submitControlEvidence ?? []),
    ...(diagnostics.deepSeek?.providerIdleEvidence ?? []),
    ...(diagnostics.deepSeek?.blockerEvidence ?? []),
  ].filter((value): value is string => Boolean(value));
}

function failedMarketUnit(unit: MarketIntelligenceSameChatUnit, reason: string, updatedAt: string): MarketIntelligenceSameChatUnit {
  return { ...unit, status: "failed", failureReason: reason, updatedAt };
}

function failedMarketReport(state: RuntimeState, unit: MarketIntelligenceSameChatUnit, reason: string, at: string): MarketIntelligenceReport {
  return {
    marketIntelligenceReportId: `market_report_${state.sessionId}`,
    sessionId: state.sessionId,
    status: "failed",
    sameChatUnitId: unit.sameChatUnitId,
    failureReason: reason,
    createdAt: at,
    updatedAt: at,
  };
}

function failedCompanionReport(state: RuntimeState, reason: string, at: string): CompanionFinalSessionReport {
  return {
    companionFinalSessionReportId: `companion_final_session_report_${state.sessionId}`,
    sessionId: state.sessionId,
    status: "failed",
    failureReason: reason,
    createdAt: at,
    updatedAt: at,
  };
}

function terminalRecordFor(state: RuntimeState, terminalKind: HhVacancyTerminalKind, reasonCode: string, evidenceRefs: readonly string[], vacancySnapshot: VacancySnapshot | undefined = state.currentVacancy) {
  const queueVacancy = state.queue[state.queueCursor];
  return buildHhVacancyTerminalRecord({
    sessionId: state.sessionId,
    vacancyId: state.currentVacancy?.vacancyId ?? queueVacancy?.vacancyId ?? "unknown_vacancy",
    terminalKind,
    reasonCode,
    recordedAt: new Date().toISOString(),
    evidenceRefs: uniqueEvidenceRefs([...evidenceRefs, ...priorWorkEvidenceRefsForCurrentVacancy(state)]),
    route: state.stage1?.route,
    fitCapsule: state.stage1?.fitCapsule,
    stage1: state.stage1,
    companySnapshot: state.currentCompanyContext?.status === "ready" ? state.currentCompanyContext.employer : undefined,
    vacancySnapshot,
    coverLetterText: state.coverLetterText,
    stage2PlanningText: state.stage2PlanningText,
    selectedResumeId: selectedResumeIdForCurrentResponse(state),
    duplicateGroupId: queueVacancy?.duplicateGroupId,
    duplicateRepresentativeVacancyId: queueVacancy?.duplicateRepresentativeVacancyId,
  });
}

function priorWorkResponseArtifactForVacancy(state: RuntimeState, vacancy: VacancyRef | undefined): PriorWorkResponseArtifact | undefined {
  if (!vacancy || state.mode === "collect") return undefined;
  const prior = (state.queueFreeze?.priorVacancyWork ?? state.sessionSnapshot?.priorVacancyWork)?.find((item) => item.vacancyId === vacancy.vacancyId);
  if (!prior || (prior.disposition !== "reusable" && prior.disposition !== "retryable") || !prior.artifacts?.route) return undefined;
  const currentProfileId = state.sessionSnapshot?.candidateProfile?.candidateProfileId;
  if (prior.candidateProfileId && currentProfileId && prior.candidateProfileId !== currentProfileId) return undefined;
  const currentContractRev = state.sessionSnapshot?.fitContract?.contractRev;
  if (prior.contractRev !== undefined && currentContractRev !== undefined && prior.contractRev !== currentContractRev) return undefined;
  if ((prior.contractRev === undefined) !== (currentContractRev === undefined)) return undefined;
  if (candidateContextChangedAfter(state, prior.recordedAt, Boolean(prior.candidateProfileId && currentProfileId))) return undefined;
  return {
    sourceEvaluationId: prior.sourceEvaluationId,
    stage1: {
      route: prior.artifacts.route,
      fitCapsule: prior.artifacts.fitCapsule,
      pay: prior.artifacts.pay,
      facts: prior.artifacts.facts,
      fitDetail: prior.artifacts.fitDetail,
      fitContractDetail: prior.artifacts.fitContractDetail,
      derivedRoute: prior.artifacts.derivedRoute,
      diagnostics: prior.artifacts.diagnostics,
      vacancyTextHash: prior.artifacts.vacancyTextHash,
    },
    stage2PlanningText: prior.artifacts.stage2PlanningText,
    selectedResumeId: prior.artifacts.selectedResumeId,
    coverLetterText: prior.artifacts.coverLetterText,
    evidenceRefs: uniqueEvidenceRefs([prior.sourceEvaluationId, `prior_vacancy_work:${prior.vacancyId}`, `prior_disposition:${prior.disposition}`]),
  };
}

function candidateContextChangedAfter(state: RuntimeState, recordedAt: string, profileRevisionBound: boolean): boolean {
  const cutoff = Date.parse(recordedAt);
  if (!Number.isFinite(cutoff)) return true;
  const candidateContextTimestamps = [
    ...(profileRevisionBound ? [] : [state.sessionSnapshot?.candidateProfile?.updatedAt]),
    ...(state.sessionSnapshot?.confirmedCandidateFacts?.map((fact) => fact.updatedAt) ?? []),
  ];
  return candidateContextTimestamps.some((value) => typeof value === "string" && Number.isFinite(Date.parse(value)) && Date.parse(value) > cutoff);
}

function priorWorkEvidenceRefsForCurrentVacancy(state: RuntimeState): readonly string[] {
  const vacancyId = state.currentVacancy?.vacancyId ?? state.activeVacancyUnit?.vacancyId;
  const start = [...state.events].reverse().find((item) => item.type === RUNTIME_EVENT_TYPES.hhVacancyUnitStarted && item.payload.vacancyId === vacancyId);
  const artifact = start?.payload.priorWorkArtifact as PriorWorkResponseArtifact | undefined;
  return artifact?.evidenceRefs ?? [];
}

function sharedDuplicateResponseArtifactForVacancy(state: RuntimeState, vacancy: VacancyRef | undefined): SharedDuplicateResponseArtifact | undefined {
  if (!isSharedDuplicateMember(vacancy)) return undefined;
  const representativeVacancyId = vacancy.duplicateRepresentativeVacancyId;
  const representative = [...state.hhVacancyTerminals].reverse().find((record) => record.vacancyId === representativeVacancyId && record.coverLetterText?.trim());
  if (!representative?.route || !representative.coverLetterText?.trim()) return undefined;
  const duplicateGroupId = vacancy.duplicateGroupId ?? "unknown_duplicate_group";
  return {
    duplicateGroupId,
    representativeVacancyId,
    stage1: representative.stage1 ?? { route: representative.route, fitCapsule: representative.fitCapsule },
    stage2PlanningText: representative.stage2PlanningText?.trim() || `Shared duplicate response plan reused from representative vacancy ${representativeVacancyId}.`,
    selectedResumeId: representative.selectedResumeId,
    coverLetterText: representative.coverLetterText,
    evidenceRefs: uniqueEvidenceRefs([representative.terminalRecordId, duplicateGroupId, `representative:${representativeVacancyId}`]),
  };
}

function isSharedDuplicateMember(vacancy: VacancyRef | undefined): vacancy is VacancyRef & { duplicatePolicyRole: "shared_letter_member"; duplicateRepresentativeVacancyId: string } {
  return vacancy?.duplicatePolicyRole === "shared_letter_member" && Boolean(vacancy.duplicateRepresentativeVacancyId);
}

function checkResponseSafety(state: RuntimeState): RuntimeEventRecord {
  const checkedAt = new Date().toISOString();
  const { pacingEvidence, chain } = responseSafetyPreflightChain(state, checkedAt);
  if (pacingEvidence.decision === "park") return responsePacingParkedEvent(state, checkedAt, pacingEvidence, chain);
  return event(state, RUNTIME_EVENT_TYPES.responseSafetyChecked, { allowed: chain.responseGateRecord.allowed, gate: chain.responseGateRecord, responseOutcomeLedgerRecord: chain.responseOutcomeLedgerRecord });
}

function responsePacingBlockBeforeResponseBridge(state: RuntimeState): RuntimeEventRecord | null {
  const checkedAt = new Date().toISOString();
  const { pacingEvidence, chain } = responseSafetyPreflightChain(state, checkedAt);
  return pacingEvidence.decision === "park"
    ? responsePacingParkedEvent(state, checkedAt, pacingEvidence, chain)
    : null;
}

function responseSafetyPreflightChain(state: RuntimeState, checkedAt: string): {
  plan: VirtualMutationPlan | undefined;
  pacingEvidence: ReturnType<typeof buildHhPacingEvidence>;
  preflight: ResponseSafetyGateEvidence["responsePreflightGateRecord"];
  chain: ReturnType<typeof buildResponseSafetyEvidenceChain>;
} {
  const snapshot = state.sessionSnapshot;
  const plan = currentResponseMutationPlan(state, checkedAt);
  const pacingEvidence = buildHhPacingEvidence({
    history: buildHhResponseSubmissionHistory(state),
    sessionId: state.sessionId,
    checkedAt,
    sessionLimit: snapshot?.sessionResponseLimit ?? snapshot?.dailyResponseLimit,
    rolling24hLimit: snapshot?.dailyResponseLimit,
    schedulePolicy: snapshot?.schedulePolicy,
    responsePacingPolicy: snapshot?.responsePacingPolicy,
  });
  const preflight = buildHhResponsePreflightEvidence({ state, checkedAt, plan, pacingEvidence, vacancyObservation: state.currentVacancyObservation });
  const chain = buildResponseSafetyEvidenceChain({ state, checkedAt, scope: "response_flow_preflight", plan, pacingEvidence, evidence: responsePreflightEvidence(state, checkedAt, preflight) });
  return { plan, pacingEvidence, preflight, chain };
}

function responsePreflightEvidence(
  state: RuntimeState,
  checkedAt: string,
  responsePreflightGateRecord: ResponseSafetyGateEvidence["responsePreflightGateRecord"],
): ResponseSafetyGateEvidence {
  const vacancyId = state.currentVacancy?.vacancyId;
  const nativeTest = vacancyId && state.currentNativeTest?.vacancyId === vacancyId ? state.currentNativeTest : undefined;
  const responseSurfaceObservation = nativeTest?.observation?.responseSurfaceObservation;
  const matrix = responseSurfaceObservation ? buildHhResponseMatrix(responseSurfaceObservation) : undefined;
  return {
    responsePreflightGateRecord,
    responseSurfaceGateRecord: vacancyId && matrix
      ? buildHhResponseSurfaceGateEvidence({ sessionId: state.sessionId, vacancyId, checkedAt, matrix })
      : undefined,
    nativeTestGateRecord: vacancyId && nativeTest?.observation
      ? buildHhNativeTestEvidence({
        sessionId: state.sessionId,
        vacancyId,
        checkedAt,
        policyMode: nativeTestPolicyMode(state),
        observation: nativeTest.observation,
        fillObservation: nativeTest.fillObservation,
        parserOutcome: nativeTest.status === "absent" ? "not_applicable" : nativeTest.status === "filled" ? "accepted" : undefined,
      })
      : undefined,
    submitControlGateRecord: vacancyId && matrix
      ? buildHhSubmitControlEvidence({ sessionId: state.sessionId, vacancyId, checkedAt, matrix })
      : undefined,
  };
}

function currentResponseMutationPlan(state: RuntimeState, checkedAt: string): VirtualMutationPlan | undefined {
  const vacancyId = state.currentVacancy?.vacancyId;
  const action = vacancyId ? [...state.plannedActions].reverse().find((item) => item.vacancyId === vacancyId) : undefined;
  if (!vacancyId || !action) return undefined;
  return {
    virtualMutationPlanId: `virtual_response_plan_${action.actionId}`,
    sessionId: state.sessionId,
    vacancyId,
    intendedMutation: HH_COMMAND_IDS.submitResponseAttempt,
    supportingEvidenceRefs: uniqueEvidenceRefs([
      `planned_action:${action.actionId}`,
      state.currentVacancyObservation ? `hh_vacancy:${state.currentVacancyObservation.vacancy.vacancyId}:${state.currentVacancyObservation.vacancy.observedAt}` : "",
      state.stage1 ? `stage1_route:${state.stage1.route}` : "",
      state.coverLetterText?.trim() ? "stage3_cover_letter:present" : "",
    ]),
    requiredCapabilities: ["cap.response_submit.enabled"],
    postClickEvidenceExpectations: ["direct_confirmation", "post_click_applied_state", "followup_letter_attachment"],
    createdAt: action.createdAt || checkedAt,
  };
}

function responsePacingParkedEvent(
  state: RuntimeState,
  checkedAt: string,
  pacingEvidence: ReturnType<typeof buildHhPacingEvidence>,
  chain: ReturnType<typeof buildResponseSafetyEvidenceChain>,
): RuntimeEventRecord {
  const kind = pacingEvidence.reasonCode === "schedule_wait"
    ? "scheduled_wait"
    : pacingEvidence.reasonCode === "session_limit" || pacingEvidence.reasonCode === "rolling_24h_limit"
      ? "limit_wait"
      : "adapter_retry_delay";
  return event(state, RUNTIME_EVENT_TYPES.sessionParked, {
    gate: chain.responseGateRecord,
    responseOutcomeLedgerRecord: chain.responseOutcomeLedgerRecord,
    record: {
      parkingResumeRecordId: `parking_response_${state.sessionId}_${checkedAt.replace(/[-:.]/g, "")}`,
      sessionId: state.sessionId,
      kind,
      parkedSessionState: kind,
      queueCursor: state.queueCursor,
      wakeReasonId: kind === "scheduled_wait"
        ? WAKE_REASON_ID_MAP.scheduleWindowOpen
        : kind === "limit_wait" ? WAKE_REASON_ID_MAP.limitWindowClear : WAKE_REASON_ID_MAP.adapterRetryDelay,
      conditionEvidenceRefs: [...pacingEvidence.evidenceRefs, pacingEvidence.reasonCode],
      parkedAt: checkedAt,
      resumeAfter: pacingEvidence.nextEligibleAt ?? undefined,
      diagnostics: { responsePacingReasonCode: pacingEvidence.reasonCode, vacancyId: state.currentVacancy?.vacancyId },
    },
  });
}

function commitResponseLedger(state: RuntimeState): RuntimeEventRecord {
  const checkedAt = new Date().toISOString();
  const gate = state.responseSafetyLedger.responseGateRecords.at(-1) ?? buildResponseSafetyEvidenceChain({ state, checkedAt }).responseGateRecord;
  const record = buildBlockedBySafetyLedgerRecord(state, gate, checkedAt);
  return event(state, RUNTIME_EVENT_TYPES.responseLedgerCommitted, { record });
}

function aiProcessingEnabled(state: RuntimeState): boolean {
  return isCapabilityEnabled(state.capabilityFlags, "cap.ai_processing.enabled");
}

async function aiCapabilityBlockedEvent(state: RuntimeState): Promise<RuntimeEventRecord> {
  return capabilityBlockedEvent(state, "cap_ai_processing_not_enabled");
}

function capabilityBlockedEvent(state: RuntimeState, reason: string): RuntimeEventRecord {
  return event(state, RUNTIME_EVENT_TYPES.runtimeBlocked, { reason });
}

export const hhCollectionEffects = {
  collectCurrentSource,
  freezeHhQueue,
  inspectCurrentContext,
  markVacancyTerminal,
  scrapeVacancy,
  sessionDonePayload,
  sourceCollectionCompletedPayload,
  startNextVacancyOrFinish,
  startSourceCollection,
  startVacancyUnit,
} as const;

export const hhAiStageEffects = { runStage0, runStage1, runStage2, runStage3 } as const;

export const hhResponseEffects = {
  checkResponseSafety,
  commitNativeTestManualResponse,
  commitResponseLedger,
  createPlannedAction,
  executeResponseFlow,
  fillNativeTestAnswers,
  readNativeTest,
  runNativeTestAnswer,
} as const;

export const sessionReportEffects = { runCompanionFinalSessionReport, runMarketIntelligenceReport } as const;

export function effectEvent(state: RuntimeState, type: string, payload: Record<string, unknown>): RuntimeEventRecord {
  const eventSeq = state.events.length + 1;
  return { eventId: `${type}_${eventSeq}`, eventSeq, sessionId: state.sessionId, correlationId: state.correlationId, type, occurredAt: new Date().toISOString(), payload };
}

const event = effectEvent;
