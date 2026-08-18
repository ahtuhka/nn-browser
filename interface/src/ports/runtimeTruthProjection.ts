import type { CapabilityFlagState } from "../model/capabilities"
import type { ReleaseVerdict } from "../model/readiness"
import type { RunMode, SessionState } from "../model/cockpitRuntimeViewProjection"
import type { ResultsExportReadiness, ResultsRow } from "../model/resultsExportSchema"
import type { RuntimeEvent } from "@journal-surface-v2/model"

export type RuntimeStatusDetails = {
  mascotState?: "idle" | "working" | "waiting" | "blocked" | "done"
  stateLabel?: SessionState | string
  stageLabel?: string
  waitProblemCategory?: RuntimeWaitProblemCategory
  waitProblemCause?: string
  currentDurableUnitId?: string
  nextWakeReasonId?: string
  currentWorkWindow?: "unknown" | "open" | "closed" | string
  limitCoolingUntil?: string
  providerHealth?: "unknown" | "healthy" | "degraded" | "blocked" | string
  hhHealth?: "unknown" | "healthy" | "captcha" | "login" | "blocked" | string
  workspaceHealth?: "unknown" | "connected" | "reconnect_required" | "blocked" | string
  permissionHealth?: "unknown" | "granted" | "blocked" | string
}

export type RuntimeTruthTiming = {
  sessionStartedAt?: string
  completedVacancyCount?: number
  averageVacancyMs?: number
  estimatedRemainingMs?: number
}

export type RuntimeTruthResumeUpkeep = {
  status: "not_started" | "queued" | "processing" | "ready" | "failed" | "blocked" | string
  raisedCount: number
  cooldownSkippedCount: number
  diagnosticCount: number
  ledgerRecords: number
  lastRunAt?: string
}

export type RuntimeTruthStructuredReportSection = {
  items: string[]
  key: string
  paragraphs: string[]
  title: string
}

export type RuntimeTruthControls = {
  canStartFresh: boolean
  canResume: boolean
  canPause: boolean
  canRestart: boolean
  disabledReason?: string
  pendingCommand?: string | null
}

export type RuntimeWaitProblemCategory =
  | "deepseek_rate_limit"
  | "provider_blocker"
  | "provider_unavailable"
  | "hh_blocker"
  | "workspace_blocker"
  | "permission_blocker"
  | "network_wait"
  | "schedule_wait"
  | "limit_wait"
  | "unknown_blocker"
  | string

export type RuntimeTruthProjection = {
  identity: {
    isStale: boolean
    lastEventSeq: number
    projectionGeneratedAt: string
    runMode: RunMode
    sessionId: string | null
    snapshotId: string
  }
  readiness: { releaseVerdict: ReleaseVerdict }
  controls: RuntimeTruthControls
  capabilityFlagStates: readonly CapabilityFlagState[]
  journalEvents: RuntimeEvent[]
  resultRows: ResultsRow[]
  manualResponseRows: ResultsRow[]
  sessionState: SessionState
  statusDetails?: RuntimeStatusDetails
  timing?: RuntimeTruthTiming
  resumeUpkeep?: RuntimeTruthResumeUpkeep
  exportReadiness: ResultsExportReadiness
  counters: {
    collection: { found: number; aiEligible: number; duplicateGroups: number; duplicateVacancies: number; duplicateSkipped: number; alreadyProcessed?: number }
    analytics: { done: number; current: number; total: number; good: number; meh: number; bad: number; errors: number; letters: number }
    responses: { sent24h: number; dailyResponseLimit: number; sent: number; clean: number; nuance: number; manual: number; impossible: number; ruleSkipped: number; already: number }
  }
  companionStatus?: { title: string; text: string; time?: string; market?: string }
  companion?: {
    finalSessionReportStatus?: "not_started" | "queued" | "ready" | "failed"
    deterministicCollectSummary?: string
    sessionHealthDetailed?: string
    sessionHealthSections?: RuntimeTruthStructuredReportSection[]
    sessionHealthShortPreview?: string
    failureReason?: string
  }
  marketIntelligence?: {
    status?: "not_started" | "queued" | "processing" | "ready" | "failed"
    marketDetailedAnalysis?: string
    marketReportSections?: RuntimeTruthStructuredReportSection[]
    marketShortPreview?: string
    profileVsMarketRecommendationTexts?: string[]
    failureReason?: string
  }
  deepSeekPool: {
    currentSpaceId?: string
    accounts: Array<{
      spaceId: string
      state: "ready" | "login_required" | "cooldown" | "unavailable" | "quarantined"
      reason?: string
      changedAt?: string
      processedVacancies: number
    }>
  }
}
