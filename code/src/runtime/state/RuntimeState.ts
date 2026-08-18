import type { RunMode } from "../../domain/product/runModes";
import type { SessionState } from "../../domain/session/SessionState";
import type { VacancyRef } from "../../domain/vacancy/VacancyRef";
import type { SourceBatch } from "../../domain/source/SourceBatch";
import type { VacancySnapshot } from "../../domain/vacancy/VacancySnapshot";
import type { VacancyUnitState } from "../../domain/vacancy/VacancyUnitState";
import type { Stage1RouteFitCapsule } from "../../domain/ai/RouteOutcome";
import type { PlannedHhResponseAction } from "../../domain/response/PlannedHhResponseAction";
import type { ResponseAttemptState } from "../../domain/response/ResponseAttemptState";
import type { CompanionReportState } from "../../domain/reports/CompanionReportState";
import type { FinalReportState } from "../../domain/reports/FinalReportState";
import type { MarketReportState } from "../../domain/reports/MarketReportState";
import type { ResumeUpkeepRunState } from "../../domain/resume-upkeep/ResumeUpkeepRunState";
import type { RuntimeEventRecord } from "../contracts/RuntimeEventRecord";
import { WAKE_REASON_ID_MAP, type WakeReasonId } from "../contracts/wakeReasons";
import type { DurableUnitRecord } from "../contracts/DurableUnitRecord";
import type { CapabilityFlagState } from "../capability/CapabilityFlagState";
import { createRuntimeCapabilityFlags } from "../capability/capabilityFlags";
import { createResponseLedger, type ResponseLedger } from "../ledgers/ResponseLedger";
import { createMarketLedger, type MarketLedger } from "../ledgers/MarketLedger";
import { createJournalLedger, type JournalLedger } from "../ledgers/JournalLedger";
import { createWorkspaceArtifactIndex, type WorkspaceArtifactIndex } from "../artifacts/WorkspaceArtifactIndex";
import { createAcceptanceEvidenceIndex, type AcceptanceEvidenceIndex } from "../artifacts/AcceptanceEvidenceIndex";
import { createBridgeJobLedger, type BridgeJobLedger } from "../bridge/BridgeJobLedger";
import { createManualAttentionQueue, type ManualAttentionQueue } from "../manual-attention/ManualAttentionQueue";
import { createParkingResumeLedger, type ParkingResumeLedger } from "../parking/ParkingResumeLedger";
import { createResponseSafetyLedger, type ResponseSafetyLedger } from "../response-safety/ResponseSafetyLedger";
import { createMarketIntelligenceState, type MarketIntelligenceState } from "../market-intelligence/MarketIntelligenceState";
import { createCompanionState, type CompanionState } from "../companion/CompanionState";
import { createResumeUpkeepLedger, type ResumeUpkeepLedger } from "../resume-upkeep/ResumeUpkeepLedger";
import { createResumeUpkeepRunState } from "../resume-upkeep/ResumeUpkeepState";
import type { AiAttemptRecord } from "../ai-queue";
import type { HhFrozenQueueSnapshot, RuntimeHhQueueCandidate } from "../hh-queue/freezeHhVacancyQueue";
import type { HhVacancyTerminalRecord } from "../hh-vacancy-processing/markHhVacancyTerminal";
import type { RouteResponsePolicy, SessionSnapshot } from "../../domain/session/SessionSnapshot";
import type { HhRuntimeSourceCollectionState } from "../hh-source-collection/HhRuntimeSourceCollectionState";
import type { ProviderHealthObservationRecord } from "../../domain/blockers/ProviderHealthObservationRecord";
import type { PromptInjectionSanitizationRecord } from "../hh-ai-stages/promptInjectionSignals";
import type { HhVacancyObservation } from "../../adapters/hh/contracts/hhObservations";
import type { HhEmployerObservation } from "../../adapters/hh/candidate-crm/HhCandidateCrmObservation";
import type { CurrentNativeTestRuntimeState } from "../native-test/NativeTestRuntimeState";
import type { HhResponseSubmissionHistory } from "../hh-response-pacing/HhResponseSubmissionHistory";
import { createDeepSeekSpacePool, type DeepSeekSpacePoolState } from "../deepseek-space-pool/DeepSeekSpacePool";
import type { TurboRuntimeState } from "../turbo/TurboRuntime";

export type RuntimeCompanyContext =
  | { vacancyId: string; status: "ready"; employer: HhEmployerObservation }
  | { vacancyId: string; status: "unavailable"; reason: string; attemptedAt: string };

export type RuntimeState = {
  sessionId: string;
  mode: RunMode;
  sessionState: SessionState;
  correlationId: string;
  controlEpoch: number;
  currentWakeReasonId?: WakeReasonId;
  externalAiConsentAccepted: boolean;
  candidateProfileContextAccepted: boolean;
  routeResponsePolicy: RouteResponsePolicy;
  sessionSnapshot?: SessionSnapshot;
  hhConveyorViolation?: string;
  events: RuntimeEventRecord[];
  sourceBatch?: SourceBatch;
  hhSourceCollection?: HhRuntimeSourceCollectionState;
  hhQueueCandidates?: readonly RuntimeHhQueueCandidate[];
  queueFreeze?: HhFrozenQueueSnapshot;
  queue: readonly VacancyRef[];
  queueCursor: number;
  activeVacancyUnit?: { vacancyId: string; queueCursor: number; startedAt: string };
  currentVacancy?: VacancySnapshot;
  currentVacancyObservation?: HhVacancyObservation;
  currentCompanyContext?: RuntimeCompanyContext;
  hhVacancyTerminals: readonly HhVacancyTerminalRecord[];
  vacancyUnitState?: VacancyUnitState;
  responseAttemptState?: ResponseAttemptState;
  currentNativeTest?: CurrentNativeTestRuntimeState;
  stage0PromptInjectionSanitization?: PromptInjectionSanitizationRecord;
  stage1?: Stage1RouteFitCapsule;
  stage2PlanningText?: string;
  stage2SelectedResumeId?: string;
  coverLetterText?: string;
  plannedActions: PlannedHhResponseAction[];
  releaseCapabilityFlags: CapabilityFlagState[];
  capabilityFlags: CapabilityFlagState[];
  durableUnits: DurableUnitRecord[];
  bridgeJobLedger: BridgeJobLedger;
  manualAttentionQueue: ManualAttentionQueue;
  parkingResumeLedger: ParkingResumeLedger;
  responseLedger: ResponseLedger;
  responseSubmissionHistory: HhResponseSubmissionHistory;
  responseSafetyLedger: ResponseSafetyLedger;
  marketLedger: MarketLedger;
  marketIntelligenceState: MarketIntelligenceState;
  marketReportState: MarketReportState;
  companionState: CompanionState;
  companionReportState: CompanionReportState;
  finalReportState: FinalReportState;
  resumeUpkeepLedger: ResumeUpkeepLedger;
  resumeUpkeepRunState: ResumeUpkeepRunState;
  aiAttemptRecords: readonly AiAttemptRecord[];
  providerHealthObservations: ProviderHealthObservationRecord[];
  deepSeekSpacePool: DeepSeekSpacePoolState;
  turboRuntime?: TurboRuntimeState;
  journalLedger: JournalLedger;
  workspaceArtifactIndex: WorkspaceArtifactIndex;
  acceptanceEvidenceIndex: AcceptanceEvidenceIndex;
};

export function createInitialRuntimeState(sessionId: string, createdAt = new Date().toISOString()): RuntimeState {
  const releaseCapabilityFlags = createRuntimeCapabilityFlags(createdAt);
  return {
    sessionId,
    mode: "collect_plus_process",
    sessionState: "planned",
    correlationId: `corr_${sessionId}`,
    controlEpoch: 0,
    currentWakeReasonId: WAKE_REASON_ID_MAP.startCommand,
    externalAiConsentAccepted: false,
    candidateProfileContextAccepted: false,
    routeResponsePolicy: "respond_good_only",
    events: [],
    queue: [],
    queueCursor: 0,
    hhVacancyTerminals: [],
    plannedActions: [],
    releaseCapabilityFlags,
    capabilityFlags: releaseCapabilityFlags,
    durableUnits: [],
    bridgeJobLedger: createBridgeJobLedger(),
    manualAttentionQueue: createManualAttentionQueue(),
    parkingResumeLedger: createParkingResumeLedger(),
    responseLedger: createResponseLedger(sessionId),
    responseSubmissionHistory: { source: "response_ledger", records: [] },
    responseSafetyLedger: createResponseSafetyLedger(),
    marketLedger: createMarketLedger(sessionId),
    marketIntelligenceState: createMarketIntelligenceState(),
    marketReportState: { status: "not_started" },
    companionState: createCompanionState(sessionId, createdAt),
    companionReportState: { finalSessionReportStatus: "not_started" },
    finalReportState: { status: "not_started" },
    resumeUpkeepLedger: createResumeUpkeepLedger(sessionId),
    resumeUpkeepRunState: createResumeUpkeepRunState(),
    aiAttemptRecords: [],
    providerHealthObservations: [],
    deepSeekSpacePool: createDeepSeekSpacePool(),
    journalLedger: createJournalLedger(sessionId),
    workspaceArtifactIndex: createWorkspaceArtifactIndex(),
    acceptanceEvidenceIndex: createAcceptanceEvidenceIndex(),
  };
}
