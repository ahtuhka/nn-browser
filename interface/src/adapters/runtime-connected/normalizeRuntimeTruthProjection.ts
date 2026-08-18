import type { RuntimeStatusDetails, RuntimeTruthProjection } from "../../ports/runtimeTruthProjection"
import type { ReleaseVerdict, ReleaseVerdictLevel } from "../../model/readiness"
import type { ResultsExportReadiness } from "../../model/resultsExportSchema"
import { normalizeRuntimeJournalEvents } from "./normalizeRuntimeJournalEvents"

type NormalizedCompanionReport = NonNullable<RuntimeTruthProjection["companion"]>
type NormalizedMarketIntelligence = NonNullable<RuntimeTruthProjection["marketIntelligence"]>

const REQUIRED_RUNTIME_TRUTH_OBJECT_SECTIONS = [
  "sourceSummary",
  "collection",
  "collectionDiagnostics",
  "analytics",
  "responses",
  "ledgers",
  "responseSafety",
  "statusDetails",
  "reportCompanion",
  "marketIntelligence",
  "companion",
  "resumeUpkeep",
  "readiness",
  "controls",
  "exportReadiness",
  "queue",
  "counters",
] as const
const REQUIRED_RUNTIME_TRUTH_ARRAY_SECTIONS = [
  "plannedActions",
  "responseLedger",
  "marketLedger",
  "journalEvents",
  "resultRows",
  "manualResponseRows",
] as const
const REQUIRED_RUNTIME_TRUTH_NUMBER_FIELDS = {
  collection: [
    "collectedCandidates",
    "duplicateGroups",
    "duplicateVacancies",
    "duplicateSkippedByPolicy",
    "alreadyProcessed",
  ],
  analytics: [
    "aiEligibleTotal",
    "currentAiEligibleIndex",
    "completedAiProcessingCount",
    "routeGoodCount",
    "routeMehCount",
    "routeBadCount",
    "routeErrorCount",
    "lettersReady",
  ],
  responses: [
    "sentAutomaticTotal",
    "sentClean",
    "sentWithNuance",
    "manualQueue",
    "impossibleToSend",
    "notSentByRule",
    "alreadyApplied",
  ],
  ledgers: ["rolling24hSentCount"],
} as const

export function normalizeRuntimeTruthProjection(raw: unknown): RuntimeTruthProjection {
  const p = objectRecord(raw)
  const missingReason = runtimeProjectionMissingReason(p)
  if (missingReason) return unavailableRuntimeTruthProjection(missingReason)
  const identity = objectRecord(p.identity)
  const readiness = objectRecord(p.readiness)
  const resultRows = p.resultRows as RuntimeTruthProjection["resultRows"]
  const manualResponseRows = p.manualResponseRows as RuntimeTruthProjection["manualResponseRows"]
  const statusDetails = normalizeStatusDetails(p.statusDetails, p.status)
  const sessionState = normalizeSessionState(p.status)
  const companion = normalizeCompanionReport(p.companion)
  const marketIntelligence = normalizeMarketIntelligence(p.marketIntelligence)
  const controls = normalizeControls(p.controls, sessionState)
  return {
    identity: {
      isStale: Boolean(identity.isStale),
      lastEventSeq: Number(identity.lastEventSeq ?? 0),
      projectionGeneratedAt: String(identity.projectionGeneratedAt ?? new Date().toISOString()),
      runMode: normalizeRunMode(identity.mode ?? identity.runMode),
      sessionId: optionalString(identity.sessionId) ?? null,
      snapshotId: String(identity.snapshotId ?? "runtime_unavailable"),
    },
    readiness: { releaseVerdict: normalizeReleaseVerdict(readiness.releaseVerdict) },
    controls,
    capabilityFlagStates: Array.isArray(p.capabilityFlags) ? p.capabilityFlags : readiness.capabilityFlags as RuntimeTruthProjection["capabilityFlagStates"],
    journalEvents: normalizeRuntimeJournalEvents(p.journalEvents),
    resultRows,
    manualResponseRows,
    sessionState,
    statusDetails,
    timing: normalizeTiming(p.timing),
    resumeUpkeep: normalizeResumeUpkeep(p.resumeUpkeep),
    exportReadiness: normalizeExportReadiness(p.exportReadiness),
    counters: normalizeCanonicalCounters(p),
    companionStatus: {
      title: String(statusDetails.stageLabel ?? sessionState),
      text: companion.sessionHealthShortPreview ?? companion.deterministicCollectSummary ?? String(statusDetails.stateLabel ?? sessionState),
      market: marketIntelligence.marketShortPreview,
    },
    companion,
    marketIntelligence,
    deepSeekPool: normalizeDeepSeekPool(p.deepSeekPool),
  }
}

function normalizeDeepSeekPool(raw: unknown): RuntimeTruthProjection["deepSeekPool"] {
  const record = objectRecord(raw)
  const allowedStates = new Set(["ready", "login_required", "cooldown", "unavailable", "quarantined"])
  const accounts = Array.isArray(record.accounts) ? record.accounts.flatMap((value) => {
    const account = objectRecord(value)
    const state = String(account.state ?? "unavailable")
    const spaceId = optionalString(account.spaceId)
    if (!spaceId || !allowedStates.has(state)) return []
    return [{
      spaceId,
      state: state as "ready" | "login_required" | "cooldown" | "unavailable" | "quarantined",
      reason: optionalString(account.reason),
      changedAt: optionalString(account.changedAt),
      processedVacancies: finiteNumber(account.processedVacancies),
    }]
  }) : []
  return { currentSpaceId: optionalString(record.currentSpaceId), accounts }
}

function normalizeResumeUpkeep(raw: unknown): RuntimeTruthProjection["resumeUpkeep"] {
  const record = objectRecord(raw)
  return {
    status: String(record.status ?? "not_started"),
    raisedCount: finiteNumber(record.raisedCount),
    cooldownSkippedCount: finiteNumber(record.cooldownSkippedCount),
    diagnosticCount: finiteNumber(record.diagnosticCount),
    ledgerRecords: finiteNumber(record.ledgerRecords),
    lastRunAt: optionalString(record.lastRunAt),
  }
}

function normalizeTiming(raw: unknown): RuntimeTruthProjection["timing"] {
  const record = objectRecord(raw)
  return {
    sessionStartedAt: optionalString(record.sessionStartedAt),
    completedVacancyCount: finiteNumber(record.completedVacancyCount),
    averageVacancyMs: optionalFiniteNumber(record.averageVacancyMs),
    estimatedRemainingMs: optionalFiniteNumber(record.estimatedRemainingMs),
  }
}

function runtimeProjectionMissingReason(p: Record<string, unknown>): string | null {
  if (!isRecord(p.identity)) return "runtime_projection_missing_identity"
  const identity = objectRecord(p.identity)
  if (!optionalString(identity.snapshotId)) return "runtime_projection_missing_identity_snapshot"
  if (!optionalString(identity.projectionGeneratedAt)) return "runtime_projection_missing_identity_generated_at"
  if (!optionalString(identity.mode)) return "runtime_projection_missing_identity_mode"
  if (!sessionStates.has(String(p.status))) return "runtime_projection_missing_status"
  if (!isRecord(p.readiness) || !isRecord(objectRecord(p.readiness).releaseVerdict)) return "runtime_projection_missing_release_verdict"
  if (!Array.isArray(p.capabilityFlags) && !Array.isArray(objectRecord(p.readiness).capabilityFlags)) return "runtime_projection_missing_capability_flags"
  for (const section of REQUIRED_RUNTIME_TRUTH_OBJECT_SECTIONS) {
    if (!isRecord(p[section])) return `runtime_projection_missing_${section}`
  }
  for (const section of REQUIRED_RUNTIME_TRUTH_ARRAY_SECTIONS) {
    if (!Array.isArray(p[section])) return `runtime_projection_missing_${section}`
  }
  for (const [section, fields] of Object.entries(REQUIRED_RUNTIME_TRUTH_NUMBER_FIELDS)) {
    const record = objectRecord(p[section])
    for (const field of fields) {
      if (typeof record[field] !== "number" || !Number.isFinite(record[field])) return `runtime_projection_missing_${section}_${field}`
    }
  }
  return null
}

function unavailableRuntimeTruthProjection(reason: string): RuntimeTruthProjection {
  const now = new Date().toISOString()
  return {
    identity: {
      isStale: true,
      lastEventSeq: 0,
      projectionGeneratedAt: now,
      runMode: "collect",
      sessionId: null,
      snapshotId: "runtime_projection_unavailable",
    },
    readiness: {
      releaseVerdict: {
        verdict: "not_ready",
        blockingReasons: ["runtime_projection_unavailable", reason],
        limitedScopeReasons: [],
        evidenceRefs: [],
      },
    },
    controls: { canStartFresh: false, canResume: false, canPause: false, canRestart: false, disabledReason: reason, pendingCommand: null },
    capabilityFlagStates: [],
    journalEvents: [],
    resultRows: [],
    manualResponseRows: [],
    sessionState: "start_blocked",
    statusDetails: {
      mascotState: "blocked",
      stateLabel: "start_blocked",
      stageLabel: "runtime_projection_unavailable",
      waitProblemCategory: "unknown_blocker",
      waitProblemCause: reason,
      currentWorkWindow: "unknown",
    },
    exportReadiness: {
      ready: false,
      reason: "Состояние NN пока недоступно или неполно.",
      finalReportReady: false,
      finalReportReason: "Итоговый отчет пока недоступен.",
      marketAnalysisReady: false,
      marketAnalysisReason: "Анализ рынка пока недоступен.",
    },
    counters: {
      collection: { found: 0, aiEligible: 0, duplicateGroups: 0, duplicateVacancies: 0, duplicateSkipped: 0 },
      analytics: { done: 0, current: 0, total: 0, good: 0, meh: 0, bad: 0, errors: 0, letters: 0 },
      responses: { sent24h: 0, dailyResponseLimit: 0, sent: 0, clean: 0, nuance: 0, manual: 0, impossible: 0, ruleSkipped: 0, already: 0 },
    },
    companionStatus: {
      title: "Связь с NN восстанавливается",
      text: "Интерфейс ждет полное состояние сессии.",
    },
    companion: {},
    marketIntelligence: {},
    deepSeekPool: { accounts: [] },
  }
}

function normalizeControls(raw: unknown, sessionState: RuntimeTruthProjection["sessionState"]): RuntimeTruthProjection["controls"] {
  const record = objectRecord(raw)
  return {
    canStartFresh: Boolean(record.canStartFresh),
    canResume: Boolean(record.canResume),
    canPause: Boolean(record.canPause),
    canRestart: Boolean(record.canRestart),
    disabledReason: optionalString(record.disabledReason) ?? defaultControlDisabledReason(sessionState),
    pendingCommand: optionalString(record.pendingCommand) ?? null,
  }
}

function defaultControlDisabledReason(sessionState: RuntimeTruthProjection["sessionState"]): string | undefined {
  if (sessionState === "planned" || sessionState === "start_blocked") return "Сначала завершите подготовку запуска."
  if (sessionState === "done" || sessionState === "done_with_unresolved_items") return "Сессия уже завершена."
  if (sessionState === "restarted_by_user") return "Сессия уже сброшена."
  return undefined
}

function normalizeCanonicalCounters(p: Record<string, unknown>): NonNullable<RuntimeTruthProjection["counters"]> {
  const collection = objectRecord(p.collection)
  const analytics = objectRecord(p.analytics)
  const responses = objectRecord(p.responses)
  const ledgers = objectRecord(p.ledgers)
  return {
    collection: {
      found: finiteNumber(collection.collectedCandidates),
      aiEligible: finiteNumber(analytics.aiEligibleTotal),
      duplicateGroups: finiteNumber(collection.duplicateGroups),
      duplicateVacancies: finiteNumber(collection.duplicateVacancies),
      duplicateSkipped: finiteNumber(collection.duplicateSkippedByPolicy),
      alreadyProcessed: finiteNumber(collection.alreadyProcessed),
    },
    analytics: {
      done: finiteNumber(analytics.completedAiProcessingCount),
      current: finiteNumber(analytics.currentAiEligibleIndex),
      total: finiteNumber(analytics.aiEligibleTotal),
      good: finiteNumber(analytics.routeGoodCount),
      meh: finiteNumber(analytics.routeMehCount),
      bad: finiteNumber(analytics.routeBadCount),
      errors: finiteNumber(analytics.routeErrorCount),
      letters: finiteNumber(analytics.lettersReady),
    },
    responses: {
      sent24h: finiteNumber(ledgers.rolling24hSentCount),
      dailyResponseLimit: 0,
      sent: finiteNumber(responses.sentAutomaticTotal),
      clean: finiteNumber(responses.sentClean),
      nuance: finiteNumber(responses.sentWithNuance),
      manual: finiteNumber(responses.manualQueue),
      impossible: finiteNumber(responses.impossibleToSend),
      ruleSkipped: finiteNumber(responses.notSentByRule),
      already: finiteNumber(responses.alreadyApplied),
    },
  }
}

function finiteNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0
}

function optionalFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function normalizeRunMode(value: unknown): RuntimeTruthProjection["identity"]["runMode"] {
  if (value === "collect_plus_process" || value === "collect_plus_process_plus_respond") return value
  return "collect"
}

const sessionStates = new Set([
  "planned",
  "start_blocked",
  "checking_resumes",
  "collecting",
  "processing",
  "scheduled_wait",
  "limit_wait",
  "network_wait",
  "provider_unavailable_wait",
  "provider_blocked",
  "hh_blocked",
  "workspace_blocked",
  "permission_blocked",
  "parked_by_blocker",
  "paused_by_user",
  "restarted_by_user",
  "done",
  "done_with_unresolved_items",
  "failed_with_unresolved_action",
])

function normalizeSessionState(value: unknown): RuntimeTruthProjection["sessionState"] {
  return typeof value === "string" && sessionStates.has(value) ? value as RuntimeTruthProjection["sessionState"] : "planned"
}

function normalizeStatusDetails(raw: unknown, status: unknown): RuntimeStatusDetails {
  const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : {}
  const stateLabel = typeof record.stateLabel === "string" ? record.stateLabel : typeof status === "string" ? status : "planned"
  return {
    mascotState: normalizeMascotState(record.mascotState),
    stateLabel,
    stageLabel: typeof record.stageLabel === "string" ? record.stageLabel : stateLabel,
    waitProblemCategory: optionalString(record.waitProblemCategory),
    waitProblemCause: optionalString(record.waitProblemCause),
    currentDurableUnitId: optionalString(record.currentDurableUnitId),
    nextWakeReasonId: optionalString(record.nextWakeReasonId),
    currentWorkWindow: optionalString(record.currentWorkWindow),
    limitCoolingUntil: optionalString(record.limitCoolingUntil),
    providerHealth: optionalString(record.providerHealth),
    hhHealth: optionalString(record.hhHealth),
    workspaceHealth: optionalString(record.workspaceHealth),
    permissionHealth: optionalString(record.permissionHealth),
  }
}

function normalizeMascotState(value: unknown): RuntimeStatusDetails["mascotState"] {
  return value === "idle" || value === "working" || value === "waiting" || value === "blocked" || value === "done" ? value : undefined
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined
}

function normalizeCompanionReport(raw: unknown): NormalizedCompanionReport {
  const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : {}
  const status = record.finalSessionReportStatus
  return {
    finalSessionReportStatus: status === "not_started" || status === "queued" || status === "ready" || status === "failed" ? status : undefined,
    deterministicCollectSummary: optionalString(record.deterministicCollectSummary),
    sessionHealthDetailed: optionalString(record.sessionHealthDetailed),
    sessionHealthSections: normalizeStructuredReportSections(record.sessionHealthSections),
    sessionHealthShortPreview: optionalString(record.sessionHealthShortPreview),
    failureReason: optionalString(record.failureReason),
  }
}

function normalizeMarketIntelligence(raw: unknown): NormalizedMarketIntelligence {
  const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : {}
  const status = record.status
  return {
    status: status === "not_started" || status === "queued" || status === "processing" || status === "ready" || status === "failed" ? status : undefined,
    marketDetailedAnalysis: optionalString(record.marketDetailedAnalysis),
    marketReportSections: normalizeStructuredReportSections(record.marketReportSections),
    marketShortPreview: optionalString(record.marketShortPreview),
    profileVsMarketRecommendationTexts: stringArray(record.profileVsMarketRecommendationTexts),
    failureReason: optionalString(record.failureReason),
  }
}

function normalizeStructuredReportSections(raw: unknown) {
  if (!Array.isArray(raw)) return undefined
  const sections = raw.flatMap((value) => {
    const record = objectRecord(value)
    const key = optionalString(record.key)
    const title = optionalString(record.title)
    if (!key || !title) return []
    return [{ key, title, paragraphs: stringArray(record.paragraphs), items: stringArray(record.items) }]
  })
  return sections.length ? sections : undefined
}

const releaseVerdicts = new Set<ReleaseVerdictLevel>(["not_ready", "ready_for_collect", "ready_for_ai_processing", "ready_for_full_response", "ready_with_limited_scope"])

function normalizeReleaseVerdict(raw: unknown): ReleaseVerdict {
  const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : {}
  const verdict = typeof record.verdict === "string" && releaseVerdicts.has(record.verdict as ReleaseVerdictLevel)
    ? record.verdict as ReleaseVerdictLevel
    : "not_ready"
  return {
    verdict,
    blockingReasons: stringArray(record.blockingReasons, verdict === "not_ready" ? ["runtime_projection_unavailable"] : []),
    limitedScopeReasons: stringArray(record.limitedScopeReasons),
    evidenceRefs: stringArray(record.evidenceRefs),
  }
}

function stringArray(value: unknown, fallback: string[] = []): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : fallback
}

function normalizeExportReadiness(raw: unknown): ResultsExportReadiness {
  const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : {}
  const resultsReady = typeof record.ready === "boolean"
    ? record.ready
    : record.resultsExportReadiness === "ready"
      ? true
      : record.resultsExportReadiness === "not_ready"
        ? false
        : false;
  const finalReportReady = record.finalReportExportReadiness === "ready";
  const marketAnalysisReady = record.marketAnalysisExportReadiness === "ready";
  return {
    ready: resultsReady,
    reason: resultsReady ? null : optionalString(record.reason) ?? "Результаты появятся после завершения сессии.",
    finalReportReady,
    finalReportReason: finalReportReady ? null : "Итоговый отчет появится после принятого Companion-отчета.",
    marketAnalysisReady,
    marketAnalysisReason: marketAnalysisReady ? null : "Анализ рынка появится после принятого market report.",
  }
}

function objectRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {}
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
