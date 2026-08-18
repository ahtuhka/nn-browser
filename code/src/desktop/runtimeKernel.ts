import { createInitialRuntimeState } from "../runtime/state/RuntimeState";
import type { RuntimeState } from "../runtime/state/RuntimeState";
import { routeRuntimeCommand } from "../runtime/commands/commandRouter";
import { buildRuntimeHotProjection, runtimeProjectionSnapshotId } from "../runtime/truth/buildRuntimeTruthProjection";
import { buildJournalProjection } from "../runtime/journal/buildJournalProjection";
import { buildResultsProjection } from "../runtime/results/buildResultsProjection";
import { buildJournalTextExportSnapshot } from "../runtime/journal/buildJournalTextExportSnapshot";
import { buildFinalCompanionReportTextExportSnapshot, buildMarketReportTextExportSnapshot } from "../runtime/reports/buildReportTextExportSnapshots";
import { RUNTIME_BRIDGE_KINDS, type RuntimeBridgeRequest, type RuntimeBridgeResponse, type RuntimeDetailResponse, type RuntimeJournalPageResponse, type RuntimeProjectionHead, type RuntimeProjectionHeadResponse, type RuntimeResultsPageResponse } from "./runtimeBridgeMessages";
import type { RuntimeSessionStore } from "../runtime/storage/RuntimeSessionStore";
import type { RuntimeOrchestrator } from "../runtime/orchestrator";
import { DEFAULT_DURABLE_LOOP_MAX_STEPS } from "../runtime/workflow/runDurableLoop";
import { WAKE_REASON_ID_MAP, type WakeReasonId } from "../runtime/contracts/wakeReasons";
import { RUNTIME_COMMAND_ID_MAP, type RuntimeCommandId } from "../runtime/commands/runtimeCommandIds";
import { SerialMutationQueue } from "../desktop/serialMutationQueue";

type ProjectionHeadRequest = Extract<RuntimeBridgeRequest, { kind: typeof RUNTIME_BRIDGE_KINDS.runtimeProjectionHead }>;
type JournalPageRequest = Extract<RuntimeBridgeRequest, { kind: typeof RUNTIME_BRIDGE_KINDS.runtimeJournalPage }>;
type ResultsPageRequest = Extract<RuntimeBridgeRequest, { kind: typeof RUNTIME_BRIDGE_KINDS.runtimeResultsPage }>;
type DetailRequest = JournalPageRequest | ResultsPageRequest;
type FullRuntimeRequest = Exclude<RuntimeBridgeRequest, ProjectionHeadRequest | DetailRequest>;
export type DesktopRuntimeKernel = {
  handle(request: ProjectionHeadRequest): Promise<RuntimeProjectionHeadResponse>;
  handle(request: JournalPageRequest): Promise<RuntimeJournalPageResponse>;
  handle(request: ResultsPageRequest): Promise<RuntimeResultsPageResponse>;
  handle(request: FullRuntimeRequest): Promise<RuntimeBridgeResponse>;
  handle(request: RuntimeBridgeRequest): Promise<RuntimeBridgeResponse | RuntimeDetailResponse | RuntimeProjectionHeadResponse>;
};
export type DesktopRuntimeKernelOptions = { deferDurableWorkflow?: boolean };

export function createDesktopRuntimeKernel(
  sessionId: string,
  store: RuntimeSessionStore,
  orchestrator?: RuntimeOrchestrator,
  commandRunMaxSteps = DEFAULT_DURABLE_LOOP_MAX_STEPS,
  options: DesktopRuntimeKernelOptions = {},
): DesktopRuntimeKernel {
  let currentSessionId = sessionId;
  const commandQueue = new SerialMutationQueue();
  const detailCaches = new Map<string, {
    snapshotId: string;
    state: RuntimeState;
    journal: ReturnType<typeof buildJournalProjection> | null;
    results: ReturnType<typeof buildResultsProjection> | null;
  }>();
  const details = (state: RuntimeState, requestedSnapshotId = runtimeProjectionSnapshotId(state)) => {
    const snapshotId = runtimeProjectionSnapshotId(state);
    const cached = detailCaches.get(requestedSnapshotId);
    if (cached) return cached;
    if (requestedSnapshotId !== snapshotId) throw new Error("runtime_projection_stale");
    const created = { snapshotId, state, journal: null, results: null };
    detailCaches.set(snapshotId, created);
    while (detailCaches.size > 2) {
      const oldestSnapshotId = detailCaches.keys().next().value;
      if (typeof oldestSnapshotId !== "string") break;
      detailCaches.delete(oldestSnapshotId);
    }
    return created;
  };
  const projection = (state: RuntimeState) => {
    details(state);
    return buildRuntimeHotProjection(state, new Date().toISOString());
  };
  return {
    async handle(request) {
      if (request.kind === RUNTIME_BRIDGE_KINDS.runtimeCommand) {
        return commandQueue.run(async () => {
          currentSessionId = request.command.sessionId;
          await store.writeActiveSessionId(currentSessionId);
          let state = await store.readSession(currentSessionId);
          if (!state) {
            state = {
              ...createInitialRuntimeState(currentSessionId),
              responseSubmissionHistory: await store.readResponseSubmissionHistory(),
            };
          }
          state = routeRuntimeCommand(state, request.command);
          const deferred = Boolean(options.deferDurableWorkflow && shouldRunDurableWorkflow(request.command.commandId));
          if (!deferred && orchestrator && request.command.commandId === RUNTIME_COMMAND_ID_MAP.verifyBlockerResolution) {
            state = await orchestrator.wake(state, wakeReasonForOpenParking(state));
            state = await orchestrator.runUntilIdle(state, commandRunMaxSteps);
          } else if (!deferred && orchestrator && shouldRunDurableWorkflow(request.command.commandId)) {
            state = await orchestrator.runUntilIdle(state, commandRunMaxSteps);
          }
          await store.writeSession(state);
          return { ok: true, projection: projection(state) };
        });
      }
      if (request.kind === RUNTIME_BRIDGE_KINDS.journalExport) {
        const state = await readActiveState(store, currentSessionId);
        const snapshot = buildJournalTextExportSnapshot({ sessionId: state.sessionId, generatedAt: new Date().toISOString(), journal: buildJournalProjection(state) });
        return { ok: true, projection: projection(state), journalText: snapshot.content };
      }
      if (request.kind === RUNTIME_BRIDGE_KINDS.reportExport) {
        const state = await readActiveState(store, currentSessionId);
        const generatedAt = new Date().toISOString();
        const snapshot = request.reportKind === "final_companion_report"
          ? await buildFinalCompanionReportTextExportSnapshot({ sessionId: state.sessionId, generatedAt, report: state.companionState.finalSessionReport })
          : state.marketIntelligenceState.report
            ? await buildMarketReportTextExportSnapshot({ sessionId: state.sessionId, generatedAt, report: state.marketIntelligenceState.report })
            : null;
        if (!snapshot) return { ok: false, errorCode: "report_export_not_ready", message: `${request.reportKind} is not ready for export.` };
        return { ok: true, projection: projection(state), reportTextExport: snapshot };
      }
      const state = await readActiveState(store, currentSessionId);
      currentSessionId = state.sessionId;
      if (request.kind === RUNTIME_BRIDGE_KINDS.runtimeProjectionHead) return { ok: true, projectionHead: runtimeProjectionHead(state) };
      if (request.kind === RUNTIME_BRIDGE_KINDS.runtimeJournalPage) {
        const cache = details(state, request.snapshotId);
        const journal = cache.journal ??= buildJournalProjection(cache.state);
        const afterSeq = request.afterSeq ?? -Infinity;
        const limit = request.limit ?? 200;
        const offset = journal.findIndex((event) => event.eventSeq > afterSeq);
        const items = offset < 0 ? [] : journal.slice(offset, offset + limit);
        const last = items.at(-1);
        return {
          ok: true,
          journalPage: {
            snapshotId: cache.snapshotId,
            items,
            total: journal.length,
            nextAfterSeq: offset >= 0 && offset + items.length < journal.length && last ? last.eventSeq : null,
          },
        };
      }
      if (request.kind === RUNTIME_BRIDGE_KINDS.runtimeResultsPage) {
        const cache = details(state, request.snapshotId);
        const results = cache.results ??= buildResultsProjection(cache.state);
        const offset = request.offset ?? 0;
        const limit = request.limit ?? 200;
        const items = results.slice(offset, offset + limit);
        return {
          ok: true,
          resultsPage: {
            snapshotId: cache.snapshotId,
            items,
            total: results.length,
            nextOffset: offset + items.length < results.length ? offset + items.length : null,
          },
        };
      }
      return { ok: true, projection: projection(state) };
    },
  } as DesktopRuntimeKernel;
}

function runtimeProjectionHead(state: RuntimeState): RuntimeProjectionHead {
  const lastEventSeq = state.events.at(-1)?.eventSeq ?? state.events.length;
  return {
    sessionId: state.sessionId,
    snapshotId: runtimeProjectionSnapshotId(state),
    lastEventSeq,
    sessionState: state.sessionState,
    controlEpoch: state.controlEpoch,
  };
}

export function shouldRunDurableWorkflow(commandId: RuntimeCommandId): boolean {
  return commandId === RUNTIME_COMMAND_ID_MAP.startOrResume
    || commandId === RUNTIME_COMMAND_ID_MAP.restartSession
    || commandId === RUNTIME_COMMAND_ID_MAP.verifyBlockerResolution
    || commandId === RUNTIME_COMMAND_ID_MAP.reconnectWorkspace;
}

function wakeReasonForOpenParking(state: RuntimeState): WakeReasonId {
  const record = state.parkingResumeLedger.records.find((candidate) => !candidate.resumedAt);
  if (record?.kind === "scheduled_wait") return WAKE_REASON_ID_MAP.scheduleWindowOpen;
  if (record?.kind === "limit_wait") return WAKE_REASON_ID_MAP.limitWindowClear;
  if (record?.kind === "provider_blocked" || record?.kind === "provider_unavailable_wait") return WAKE_REASON_ID_MAP.providerWaitContinue;
  if (record?.kind === "workspace_blocked" || record?.kind === "permission_blocked") return WAKE_REASON_ID_MAP.sidepanelReconnect;
  if (record?.kind === "network_wait") return WAKE_REASON_ID_MAP.tabReconnect;
  return WAKE_REASON_ID_MAP.adapterRetryDelay;
}

async function readActiveState(store: RuntimeSessionStore, fallbackSessionId: string): Promise<RuntimeState> {
  const activeSessionId = (await store.readActiveSessionId()) ?? fallbackSessionId;
  return (await store.readSession(activeSessionId)) ?? {
    ...createInitialRuntimeState(activeSessionId),
    responseSubmissionHistory: await store.readResponseSubmissionHistory(),
  };
}
