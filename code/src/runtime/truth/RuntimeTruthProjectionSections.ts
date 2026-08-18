import type { CapabilityFlagState } from "../capability/CapabilityFlagState";
import type { ReleaseVerdict } from "../capability/releaseVerdict";
import type { IntegrationReadinessReport } from "../integration-readiness/IntegrationReadinessReport";
import type { SessionState } from "../../domain/session/SessionState";

export type RuntimeTruthIdentity = {
  sessionId: string;
  mode: string;
  snapshotId: string;
  projectionGeneratedAt: string;
  lastEventSeq: number;
  isStale: boolean;
};

export type RuntimeTruthSourceSummary = {
  totalSources: number;
  enabledSources: number;
  invalidSources: number;
  sourceErrors: number;
  discoveredVacancies: number;
  sourceAttributionStats: Record<string, number>;
};

export type RuntimeTruthCollection = {
  collectedCandidates: number;
  uniqueVacancyIdentities: number;
  locallyFiltered: number;
  alreadyProcessed: number;
  terminalBeforeAi: number;
  duplicateGroups: number;
  duplicateVacancies: number;
  duplicateSkippedByPolicy: number;
  duplicateSharedLetterResponses: number;
};

export type RuntimeTruthCollectionDiagnostics = {
  pagesVisited: number;
  cardsObserved: number;
  queuedActionable: number;
  diagnosticAlreadyApplied: number;
  diagnosticRejected: number;
  diagnosticInvited: number;
  diagnosticChatContactOnly: number;
  paginationDiscovered: number;
  emptyResultSources: number;
  zeroActionableSourcesByReason: Record<string, number>;
  localSourceErrors: number;
};

export type RuntimeTruthAnalytics = {
  aiEligibleTotal: number;
  currentAiEligibleIndex: number;
  completedAiProcessingCount: number;
  remainingAiEligibleCount: number;
  routeGoodCount: number;
  routeMehCount: number;
  routeBadCount: number;
  routeErrorCount: number;
  fitCapsuleAvailability: number;
  lettersReady: number;
};

export type RuntimeTruthResponses = {
  sentAutomaticTotal: number;
  sentClean: number;
  sentWithNuance: number;
  sentWithoutLetterAnomaly: number;
  manualQueue: number;
  impossibleToSend: number;
  alreadyApplied: number;
  notSentByRule: number;
  localErrorBeforeSubmit: number;
  localErrorAfterSubmit: number;
};

export type RuntimeTruthResponseSafety = {
  responseGateRecords: number;
  responsePreflightGateRecords: number;
  responseSurfaceGateRecords: number;
  resumeResolutionGateRecords: number;
  coverLetterGateRecords: number;
  nativeTestGateRecords: number;
  submitControlGateRecords: number;
  submitEvidenceGateRecords: number;
  responseOutcomeLedgerRecords: number;
  submitEvidenceRecords: number;
  responseGateFailCount: number;
  submitEvidenceUnresolvedCount: number;
  conservativeLimitAccountingCount: number;
};

export type RuntimeTruthLedgers = {
  rolling24hSentCount: number;
  sessionSentCount: number;
  remainingRollingLimit: number | "unknown";
  remainingSessionLimit: number | "unknown";
  conservativeAmbiguousClickCount: number;
};

export type RuntimeTruthStatus = {
  mascotState: "idle" | "working" | "waiting" | "blocked" | "done";
  stateLabel: SessionState;
  stageLabel: string;
  waitProblemCategory?: RuntimeTruthWaitProblemCategory;
  waitProblemCause?: string;
  currentDurableUnitId?: string;
  nextWakeReasonId?: string;
  limitCoolingUntil?: string;
  providerHealth: "unknown" | "healthy" | "degraded" | "blocked";
  hhHealth: "unknown" | "healthy" | "captcha" | "login" | "blocked";
  workspaceHealth: "unknown" | "connected" | "reconnect_required" | "blocked";
  permissionHealth: "unknown" | "granted" | "blocked";
};

export type RuntimeTruthTiming = {
  sessionStartedAt?: string;
  completedVacancyCount: number;
  averageVacancyMs?: number;
  estimatedRemainingMs?: number;
};

export type RuntimeTruthWaitProblemCategory =
  | "deepseek_rate_limit"
  | "provider_blocker"
  | "provider_unavailable"
  | "hh_blocker"
  | "workspace_blocker"
  | "permission_blocker"
  | "network_wait"
  | "schedule_wait"
  | "limit_wait"
  | "unknown_blocker";

export type RuntimeTruthReportCompanion = {
  finalCompanionReportStatus: "not_started" | "queued" | "ready" | "failed";
  marketIntelligenceStatus: "not_started" | "queued" | "processing" | "ready" | "failed";
  reportExportReadiness: "not_ready" | "ready";
  lastSuccessfulCompanionText?: string;
  finalReportFailureFlag: boolean;
};

export type RuntimeTruthReadiness = {
  capabilityFlags: CapabilityFlagState[];
  releaseVerdict: ReleaseVerdict;
  disabledCapabilityReasons: Record<string, string>;
  integrationReadiness: IntegrationReadinessReport;
};

export type RuntimeTruthControls = {
  canStartFresh: boolean;
  canResume: boolean;
  canPause: boolean;
  canRestart: boolean;
  disabledReason?: string;
  pendingCommand?: string | null;
};

export type RuntimeTruthDeepSeekPool = {
  currentSpaceId?: string;
  accounts: Array<{
    spaceId: string;
    state: "ready" | "login_required" | "cooldown" | "unavailable" | "quarantined";
    reason?: string;
    changedAt?: string;
    processedVacancies: number;
  }>;
};
