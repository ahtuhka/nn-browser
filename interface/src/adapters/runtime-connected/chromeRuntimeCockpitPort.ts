import type { RuntimeCommandEnvelope } from "../../ports/runtimeCommandEnvelope"
import { RUNTIME_BRIDGE_KIND_MAP } from "../../ports/runtimeBridgeEnvelope"
import type { ReportTextExportKind, ReportTextExportSnapshot } from "../../ports/cockpitController"
import type { RuntimeConnectedCockpitPort } from "./runtimeConnectedCockpitPort"
import { normalizeRuntimeTruthProjection } from "./normalizeRuntimeTruthProjection"
import { normalizeRuntimeJournalEvents } from "./normalizeRuntimeJournalEvents"
import type { ResultsRow } from "../../model/resultsExportSchema"
import type { RuntimeSupportDiagnostics } from "../../../../code/src/desktop/runtimeSupportDiagnostics"

type ChromeRuntime = { runtime?: { sendMessage?: (message: BridgeRequest, callback: (response: BridgeResponse) => void) => void } }
type ChromeHost = ChromeRuntime & {
  chrome?: ChromeRuntime
  nnDesktop?: { runtimeRequest?: (message: BridgeRequest) => Promise<unknown> }
}
type BridgeRequest =
  | { kind: typeof RUNTIME_BRIDGE_KIND_MAP.runtimeProjection }
  | { kind: typeof RUNTIME_BRIDGE_KIND_MAP.runtimeProjectionHead }
  | { kind: typeof RUNTIME_BRIDGE_KIND_MAP.runtimeJournalPage; snapshotId: string; afterSeq?: number; limit?: number }
  | { kind: typeof RUNTIME_BRIDGE_KIND_MAP.runtimeResultsPage; snapshotId: string; offset?: number; limit?: number }
  | { kind: typeof RUNTIME_BRIDGE_KIND_MAP.runtimeDiagnostics }
  | { kind: typeof RUNTIME_BRIDGE_KIND_MAP.runtimeCommand; command: CoreRuntimeCommandEnvelope }
  | { kind: typeof RUNTIME_BRIDGE_KIND_MAP.journalExport }
  | { kind: typeof RUNTIME_BRIDGE_KIND_MAP.reportExport; reportKind: ReportTextExportKind }
  | { kind: typeof RUNTIME_BRIDGE_KIND_MAP.hhInspectCurrentContext; correlationId?: string }
  | { kind: typeof RUNTIME_BRIDGE_KIND_MAP.hhScanResumes; correlationId?: string }
  | { kind: typeof RUNTIME_BRIDGE_KIND_MAP.hhRaiseResume; hhSpaceId?: string; sessionId?: string; correlationId?: string }
type BridgeResponse =
  | { ok: true; projection: unknown; journalText?: string; reportTextExport?: unknown }
  | { ok: true; projectionHead: unknown }
  | { ok: true; journalPage: { snapshotId: string; items: unknown[]; total: number; nextAfterSeq: number | null } }
  | { ok: true; resultsPage: { snapshotId: string; items: unknown[]; total: number; nextOffset: number | null } }
  | { ok: true; diagnostics: unknown }
  | { ok: true; resumeUpkeep: unknown }
  | { ok: false; message: string; errorCode?: string }
type CoreRuntimeCommandEnvelope = { commandId: string; commandInstanceId: string; sessionId: string; issuedAt: string; payload: unknown }

export type ResumeUpkeepBridgeResult =
  | { ok: true; raisedCount: number; cooldownSkippedCount: number; diagnosticCount: number }
  | { ok: false; errorCode?: string; message: string }

const ACTIVE_WATCHDOG_MS = 5_000
const HIDDEN_WATCHDOG_MS = 30_000
const FORCE_FULL_PROJECTION_MS = 60_000

export function hasChromeRuntime(runtime: ChromeHost = globalThis as ChromeHost): boolean {
  return typeof runtime.nnDesktop?.runtimeRequest === "function" || typeof runtimeApi(runtime)?.sendMessage === "function"
}

export async function requestResumeUpkeepRun(
  input: { hhSpaceId: string; sessionId?: string | null },
  runtime: ChromeHost = globalThis as ChromeHost,
): Promise<ResumeUpkeepBridgeResult> {
  const response = asBridgeResponse(await sendRuntimeBridgeMessage({
    kind: RUNTIME_BRIDGE_KIND_MAP.hhRaiseResume,
    hhSpaceId: input.hhSpaceId,
    sessionId: input.sessionId ?? undefined,
    correlationId: `corr_resume_upkeep_${Date.now()}`,
  }, runtime))
  if (response.ok === false) return { ok: false, errorCode: response.errorCode, message: response.message }
  if (!("resumeUpkeep" in response)) return { ok: false, errorCode: "resume_upkeep_response_missing", message: "Resume upkeep response is missing." }
  const upkeep = objectRecord(response.resumeUpkeep)
  return {
    ok: true,
    raisedCount: finiteNumber(upkeep.raisedCount),
    cooldownSkippedCount: finiteNumber(upkeep.cooldownSkippedCount),
    diagnosticCount: finiteNumber(upkeep.diagnosticCount),
  }
}

export function createChromeRuntimeCockpitPort(runtime: ChromeHost = globalThis as ChromeHost): RuntimeConnectedCockpitPort {
  const send = async (message: BridgeRequest) => asBridgeResponse(await sendRuntimeBridgeMessage(message, runtime))
  let lastProjectionKey: string | null = null
  let lastFullProjectionAt = 0
  const readProjection = async () => {
    const projection = normalizeRuntimeTruthProjection(ok(await send({ kind: RUNTIME_BRIDGE_KIND_MAP.runtimeProjection })).projection)
    lastProjectionKey = projectionHeadKey(projection.identity)
    lastFullProjectionAt = monotonicNow()
    return projection
  }
  return {
    projections: {
      read: readProjection,
      subscribe(listener) {
        let stopped = false
        let inFlight = false
        let timer: ReturnType<typeof setTimeout> | null = null
        let consecutiveFailures = 0
        let lastSuccessAt: string | null = null
        const schedule = () => {
          if (stopped) return
          const hidden = typeof document !== "undefined" && document.visibilityState === "hidden"
          timer = setTimeout(tick, hidden ? HIDDEN_WATCHDOG_MS : ACTIVE_WATCHDOG_MS)
        }
        const tick = async () => {
          if (stopped || inFlight) return
          inFlight = true
          try {
            const response = okProjectionHead(await send({ kind: RUNTIME_BRIDGE_KIND_MAP.runtimeProjectionHead }))
            const key = projectionHeadKey(response.projectionHead)
            const now = Date.now()
            const recovering = consecutiveFailures > 0
            if (recovering || key !== lastProjectionKey || monotonicNow() - lastFullProjectionAt >= FORCE_FULL_PROJECTION_MS) {
              const projection = await readProjection()
              if (!stopped) listener({ kind: "snapshot", projection, observedAt: new Date(now).toISOString() })
            }
            consecutiveFailures = 0
            lastSuccessAt = new Date(now).toISOString()
          } catch {
            consecutiveFailures += 1
            if (!stopped) listener({ kind: "connection_error", observedAt: new Date().toISOString(), consecutiveFailures, lastSuccessAt })
          } finally {
            inFlight = false
            schedule()
          }
        }
        schedule()
        return () => {
          stopped = true
          if (timer) clearTimeout(timer)
        }
      },
    },
    commands: {
      async send(command) { return normalizeRuntimeTruthProjection(ok(await send({ kind: RUNTIME_BRIDGE_KIND_MAP.runtimeCommand, command: toCoreCommand(command) })).projection) },
    },
    details: {
      async read(kind, snapshotId) {
        const detail: { snapshotId: string; journalEvents?: ReturnType<typeof normalizeRuntimeJournalEvents>; resultRows?: ResultsRow[]; supportDiagnostics?: RuntimeSupportDiagnostics } = { snapshotId }
        if (kind === "journal" || kind === "all") {
          const items: unknown[] = []
          let afterSeq: number | undefined
          do {
            const response = okJournalPage(await send({ kind: RUNTIME_BRIDGE_KIND_MAP.runtimeJournalPage, snapshotId, afterSeq, limit: 500 }))
            if (response.journalPage.snapshotId !== snapshotId) throw new Error("Runtime journal page is stale")
            items.push(...response.journalPage.items)
            afterSeq = response.journalPage.nextAfterSeq ?? undefined
          } while (afterSeq !== undefined)
          detail.journalEvents = normalizeRuntimeJournalEvents(items)
        }
        if (kind === "results" || kind === "all") {
          const items: ResultsRow[] = []
          let offset: number | undefined
          do {
            const response = okResultsPage(await send({ kind: RUNTIME_BRIDGE_KIND_MAP.runtimeResultsPage, snapshotId, offset, limit: 500 }))
            if (response.resultsPage.snapshotId !== snapshotId) throw new Error("Runtime results page is stale")
            items.push(...response.resultsPage.items as ResultsRow[])
            offset = response.resultsPage.nextOffset ?? undefined
          } while (offset !== undefined)
          detail.resultRows = items
        }
        if (kind === "all") {
          const response = okDiagnostics(await send({ kind: RUNTIME_BRIDGE_KIND_MAP.runtimeDiagnostics }))
          detail.supportDiagnostics = normalizeRuntimeSupportDiagnostics(response.diagnostics)
        }
        return detail
      },
    },
    exports: {
      async reportText(kind) {
        const response = ok(await send({ kind: RUNTIME_BRIDGE_KIND_MAP.reportExport, reportKind: kind }))
        return normalizeReportTextExportSnapshot(response.reportTextExport)
      },
    },
  }
}

function monotonicNow(): number {
  return typeof performance === "undefined" ? Date.now() : performance.now()
}

function projectionHeadKey(value: unknown): string {
  const record = objectRecord(value)
  return [record.sessionId, record.snapshotId, record.lastEventSeq].join("|")
}

function okProjectionHead(response: BridgeResponse): Extract<BridgeResponse, { ok: true; projectionHead: unknown }> {
  if (response.ok === false) throw bridgeError(response)
  if (!("projectionHead" in response)) throw new Error("Runtime projection head response is missing")
  return response
}

function okJournalPage(response: BridgeResponse): Extract<BridgeResponse, { ok: true; journalPage: unknown }> {
  if (response.ok === false) throw bridgeError(response)
  if (!("journalPage" in response)) throw new Error("Runtime journal page response is missing")
  return response
}

function okResultsPage(response: BridgeResponse): Extract<BridgeResponse, { ok: true; resultsPage: unknown }> {
  if (response.ok === false) throw bridgeError(response)
  if (!("resultsPage" in response)) throw new Error("Runtime results page response is missing")
  return response
}

function okDiagnostics(response: BridgeResponse): Extract<BridgeResponse, { ok: true; diagnostics: unknown }> {
  if (response.ok === false) throw bridgeError(response)
  if (!("diagnostics" in response)) throw new Error("Runtime diagnostics response is missing")
  return response
}

function runtimeApi(runtime: ChromeHost): ChromeRuntime["runtime"] | undefined {
  return runtime.chrome?.runtime ?? runtime.runtime
}

export function sendRuntimeBridgeMessage(message: BridgeRequest, runtime: ChromeHost = globalThis as ChromeHost): Promise<unknown> {
  const desktopRequest = runtime.nnDesktop?.runtimeRequest
  if (desktopRequest) {
    return desktopRequest(message).catch(() => ({ ok: false, message: "Desktop runtime unavailable", errorCode: "desktop_runtime_unavailable" }))
  }
  return new Promise((resolve) => {
    const api = runtimeApi(runtime)
    return api?.sendMessage ? api.sendMessage(message, resolve) : resolve({ ok: false, message: "MV3 runtime unavailable", errorCode: "mv3_runtime_unavailable" })
  })
}

function asBridgeResponse(value: unknown): BridgeResponse {
  if (!value || typeof value !== "object" || typeof (value as { ok?: unknown }).ok !== "boolean") {
    return { ok: false, message: "Runtime returned an invalid response", errorCode: "runtime_response_invalid" }
  }
  return value as BridgeResponse
}

function toCoreCommand(command: RuntimeCommandEnvelope): CoreRuntimeCommandEnvelope {
  const sessionId = command.sessionId ?? "interface_session"
  return { commandId: command.commandId, commandInstanceId: `${command.commandId}_${Date.now()}`, sessionId, issuedAt: command.createdAt, payload: command.payload }
}

function ok(response: BridgeResponse): Extract<BridgeResponse, { ok: true; projection: unknown }> {
  if (response.ok === false) throw bridgeError(response)
  if (!("projection" in response)) throw new Error("Runtime projection response is missing")
  return response
}

function bridgeError(response: Extract<BridgeResponse, { ok: false }>): Error & { code?: string } {
  return Object.assign(new Error(response.message), response.errorCode ? { code: response.errorCode } : {})
}

function normalizeReportTextExportSnapshot(raw: unknown): ReportTextExportSnapshot | null {
  const record = objectRecord(raw)
  const exportKind = record.exportKind
  const format = record.format
  if (record.explicitUserExport !== true) return null
  if (format !== "txt") return null
  if (exportKind !== "Final Companion Report" && exportKind !== "Market Intelligence Report") return null
  const exportArtifactId = optionalString(record.exportArtifactId)
  const sourceSnapshotId = optionalString(record.sourceSnapshotId)
  const sourceReportId = optionalString(record.sourceReportId)
  const sourceReportUpdatedAt = optionalString(record.sourceReportUpdatedAt)
  const contentSha256 = optionalString(record.contentSha256)
  const sessionId = optionalString(record.sessionId)
  const generatedAt = optionalString(record.generatedAt)
  const fileName = optionalString(record.fileName)
  const content = optionalString(record.content)
  if (!exportArtifactId || !sourceSnapshotId || !sourceReportId || !sourceReportUpdatedAt || !contentSha256 || !sessionId || !generatedAt || !fileName || !content) return null
  return {
    exportArtifactId,
    sourceSnapshotId,
    sourceReportId,
    sourceReportUpdatedAt,
    contentSha256,
    explicitUserExport: true,
    exportKind,
    sessionId,
    generatedAt,
    fileName,
    format,
    content,
  }
}

function normalizeRuntimeSupportDiagnostics(raw: unknown): RuntimeSupportDiagnostics {
  const record = objectRecord(raw)
  const health = objectRecord(record.traceHealth)
  const status = health.status === "degraded" ? "degraded" : "healthy"
  return {
    generatedAt: optionalString(record.generatedAt) ?? new Date().toISOString(),
    traceHealth: status === "degraded"
      ? {
          status,
          reason: optionalString(health.reason)?.slice(0, 120) ?? "trace_write_failed:UNKNOWN",
          since: optionalString(health.since) ?? new Date().toISOString(),
        }
      : { status },
    runtimeTraceTail: Array.isArray(record.runtimeTraceTail)
      ? record.runtimeTraceTail.slice(-200).flatMap((value) => value && typeof value === "object" && !Array.isArray(value) ? [value as Record<string, unknown>] : [])
      : [],
    errorLogTail: Array.isArray(record.errorLogTail)
      ? record.errorLogTail.slice(-200).flatMap((value) => typeof value === "string" ? [value.slice(0, 1_000)] : [])
      : [],
  }
}

function finiteNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined
}

function objectRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {}
}
