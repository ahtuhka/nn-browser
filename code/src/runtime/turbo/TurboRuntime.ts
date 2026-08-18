import { setImmediate as yieldToEventLoop } from "node:timers/promises";
import type { VacancyRef } from "../../domain/vacancy/VacancyRef";
import { createBridgeJobLedger } from "../bridge/BridgeJobLedger";
import { createDeepSeekSpacePool } from "../deepseek-space-pool/DeepSeekSpacePool";
import { WAKE_REASON_ID_MAP } from "../contracts/wakeReasons";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import { buildHhVacancyTerminalRecord } from "../hh-vacancy-processing/markHhVacancyTerminal";
import { findOpenParkingResumeRecord } from "../parking/ParkingResumeLedger";
import { runParkingResumeCheck } from "../orchestrator/parkingResumeRunner";
import type { RuntimeState } from "../state/RuntimeState";
import type { RuntimeSessionStore } from "../storage/RuntimeSessionStore";
import { runDurableLoop } from "../workflow/runDurableLoop";
import type { RuntimePorts, RuntimeTraceRecord } from "../workflow/executeEffect";
import type { WorkflowEffect } from "../workflow/effectTypes";
import { planNextEffect } from "../workflow/planner";

export type TurboLaneStatus = "idle" | "running" | "disabled";

export type TurboLaneRecord = {
  laneId: string;
  deepSeekSpaceId: string;
  status: TurboLaneStatus;
  vacancyId?: string;
  queueIndex?: number;
  runtime?: RuntimeState;
  committedEventCount: number;
};

export type TurboMutationLease = {
  laneId: string;
  vacancyId?: string;
  effectType: WorkflowEffect["type"];
  acquiredAt: string;
};

export type TurboRuntimeState = {
  enabled: true;
  startedAt: string;
  lanes: TurboLaneRecord[];
  nextMutationLaneIndex: number;
  mutationLease?: TurboMutationLease;
};

export type TurboLaneWork = {
  laneId: string;
  effect: WorkflowEffect;
  requiresResponseMutationLease: boolean;
};

export type TurboRuntimeHooks = {
  onTerminalParentCommit?(state: RuntimeState): void;
};

type TurboInFlightEntry = {
  work: TurboLaneWork;
  outcome: Promise<PromiseSettledResult<RuntimeState>>;
  startedAt: number;
  correlationId: string;
  deepSeekSpaceId?: string;
  vacancyId?: string;
};

const TRANSIENT_HH_SCRAPE_RETRY_LIMIT = 3;

export function initializeTurboRuntime(state: RuntimeState, startedAt: string): TurboRuntimeState {
  return {
    enabled: true,
    startedAt,
    lanes: state.deepSeekSpacePool.spaceIds.map((deepSeekSpaceId) => ({
      laneId: `turbo_lane_${safeId(deepSeekSpaceId)}`,
      deepSeekSpaceId,
      status: state.deepSeekSpacePool.statuses[deepSeekSpaceId]?.state === "ready" ? "idle" : "disabled",
      committedEventCount: state.events.length,
    })),
    nextMutationLaneIndex: 0,
  };
}

export function prepareTurboAssignments(state: RuntimeState, now: string): RuntimeState {
  if (!turboRequested(state)) return state;
  state = terminalizeResolvedDuplicatesWithoutArtifact(state, now);
  let turboRuntime = state.turboRuntime ?? initializeTurboRuntime(state, now);
  const terminals = new Set(state.hhVacancyTerminals.map((record) => record.vacancyId));
  let lanes = mapPreservingReferences(turboRuntime.lanes, (lane) => {
    if (!lane.runtime) return lane;
    const runtime = resumeDueTurboLaneParking(compactTurboLaneRuntime(lane.runtime, lane), state, now);
    return runtime === lane.runtime && lane.committedEventCount === runtime.events.length
      ? lane
      : { ...lane, runtime, committedEventCount: runtime.events.length };
  });
  if (lanes !== turboRuntime.lanes) turboRuntime = { ...turboRuntime, lanes };
  lanes = mapPreservingReferences(turboRuntime.lanes, (lane) => lane.status === "running" && lane.vacancyId && terminals.has(lane.vacancyId)
      ? { ...lane, status: "idle", vacancyId: undefined, queueIndex: undefined, runtime: undefined }
      : lane);
  if (lanes !== turboRuntime.lanes) turboRuntime = { ...turboRuntime, lanes };
  const activeVacancies = new Set(turboRuntime.lanes.flatMap((lane) => lane.vacancyId ? [lane.vacancyId] : []));

  lanes = mapPreservingReferences(turboRuntime.lanes, (lane) => {
    if (lane.status === "running") return lane;
    const ready = state.deepSeekSpacePool.statuses[lane.deepSeekSpaceId]?.state === "ready";
    if (!ready) return lane.status === "disabled" && lane.vacancyId === undefined && lane.queueIndex === undefined && lane.runtime === undefined
      ? lane
      : { ...lane, status: "disabled" as const, vacancyId: undefined, queueIndex: undefined, runtime: undefined };
    const queueIndex = state.queue.findIndex((vacancy) =>
      !terminals.has(vacancy.vacancyId)
      && !activeVacancies.has(vacancy.vacancyId)
      && duplicateDependencyReady(vacancy, state),
    );
    if (queueIndex < 0) return lane.status === "idle" && lane.vacancyId === undefined && lane.queueIndex === undefined && lane.runtime === undefined
      ? lane
      : { ...lane, status: "idle" as const, vacancyId: undefined, queueIndex: undefined, runtime: undefined };
    const vacancy = state.queue[queueIndex]!;
    activeVacancies.add(vacancy.vacancyId);
    const runtime = createLaneRuntime(state, lane, vacancy);
    return {
      ...lane,
      status: "running" as const,
      vacancyId: vacancy.vacancyId,
      queueIndex,
      runtime,
      committedEventCount: runtime.events.length,
    };
  });
  if (lanes !== turboRuntime.lanes) turboRuntime = { ...turboRuntime, lanes };
  const lease = turboRuntime.mutationLease;
  if (lease) {
    const lane = lanes.find((candidate) => candidate.laneId === lease.laneId);
    if (lane?.status !== "running" || lane.vacancyId !== lease.vacancyId) {
      turboRuntime = { ...turboRuntime, mutationLease: undefined };
    }
  }
  const hasRunningLane = lanes.some((lane) => lane.status === "running");
  const sessionState = hasRunningLane && (state.sessionState === "collecting" || state.sessionState === "checking_resumes") ? "processing" : state.sessionState;
  if (sessionState === state.sessionState && turboRuntime === state.turboRuntime) return state;
  return { ...state, sessionState, turboRuntime };
}

export function selectTurboLaneWork(state: RuntimeState): TurboLaneWork[] {
  const turbo = state.turboRuntime;
  if (!turbo) return [];
  const candidates = turbo.lanes.flatMap((lane): TurboLaneWork[] => {
    if (lane.status !== "running" || !lane.runtime) return [];
    if (findOpenParkingResumeRecord(lane.runtime.parkingResumeLedger)) return [];
    const effect = planNextEffect(lane.runtime);
    return effect ? [{ laneId: lane.laneId, effect, requiresResponseMutationLease: requiresResponseMutationLease(lane.runtime, effect) }] : [];
  });
  const safe = candidates.filter((item) => !item.requiresResponseMutationLease);
  const mutationCandidates = candidates.filter((item) => item.requiresResponseMutationLease);
  if (!mutationCandidates.length) return safe;
  if (turbo.mutationLease) {
    const leased = mutationCandidates.find((item) => {
      const lane = turbo.lanes.find((candidate) => candidate.laneId === item.laneId);
      return item.laneId === turbo.mutationLease?.laneId
        && lane?.vacancyId === turbo.mutationLease.vacancyId;
    });
    return leased ? [...safe, leased] : safe;
  }
  const selected = selectRoundRobinMutation(mutationCandidates, turbo);
  return selected ? [...safe, selected] : safe;
}

export function turboRequested(state: Pick<RuntimeState, "mode" | "sessionSnapshot">): boolean {
  return state.mode !== "collect" && state.sessionSnapshot?.turboModeEnabled === true;
}

/*
  Не всякая пауза — общая. «Подожди и повтори» относится к одному потоку: его
  адаптер попросил передышку, остальные десять в это время работают. Раньше
  любая открытая парковка выключала весь конвейер — сессия вставала с полутора
  тысячами необработанных вакансий в очереди, хотя проверка здоровья в ту же
  секунду рапортовала по всем аккаунтам «занят генерацией», то есть живой.

  Общими остаются паузы, при которых работать действительно некому: пустой пул
  аккаунтов, закрытый вход в hh, окно расписания, дневной лимит, сеть.
*/
function conveyorStoppingParking(state: RuntimeState) {
  const open = findOpenParkingResumeRecord(state.parkingResumeLedger);
  if (!open) return undefined;
  return open.kind === "adapter_retry_delay" ? undefined : open;
}

export function turboQueueInProgress(state: RuntimeState): boolean {
  return turboRequested(state)
    && !conveyorStoppingParking(state)
    && Boolean(state.queueFreeze)
    && state.queue.length > 0
    && state.hhVacancyTerminals.length < state.queue.length
    && (state.sessionState === "checking_resumes" || state.sessionState === "collecting" || state.sessionState === "processing");
}

export function turboDeferredUntil(state: RuntimeState, now = Date.now()): string | undefined {
  if (!turboQueueInProgress(state) || selectTurboLaneWork(state).length) return undefined;
  const running = state.turboRuntime?.lanes.filter((lane) => lane.status === "running" && lane.runtime) ?? [];
  if (!running.length) return undefined;
  let earliest = Number.POSITIVE_INFINITY;
  for (const lane of running) {
    const parking = findOpenParkingResumeRecord(lane.runtime!.parkingResumeLedger);
    const resumeAt = parking?.kind === "adapter_retry_delay" && parking.resumeAfter
      ? Date.parse(parking.resumeAfter)
      : Number.NaN;
    if (!Number.isFinite(resumeAt) || resumeAt <= now) return undefined;
    earliest = Math.min(earliest, resumeAt);
  }
  return new Date(earliest).toISOString();
}

export async function runTurboStep(
  initialState: RuntimeState,
  ports: RuntimePorts,
  store: RuntimeSessionStore,
  hooks: TurboRuntimeHooks = {},
): Promise<RuntimeState> {
  let state = prepareTurboAssignments(initialState, new Date().toISOString());
  await store.writeSession(state);
  if (state.hhVacancyTerminals.length !== initialState.hhVacancyTerminals.length) hooks.onTerminalParentCommit?.(state);
  const commits = createTurboCommitQueue(store, initialState.sessionId, hooks);
  const work = selectTurboLaneWork(state);
  const mutation = work.find((item) => item.requiresResponseMutationLease);
  if (mutation && !state.turboRuntime?.mutationLease) state = await acquireTurboMutationLease(mutation, commits);

  const outcomes = await Promise.allSettled(work.map(async (item) => {
    const parent = await store.readSession(state.sessionId);
    const lane = parent?.turboRuntime?.lanes.find((candidate) => candidate.laneId === item.laneId);
    if (!parent || !lane?.runtime) throw new Error(`turbo_lane_runtime_missing:${item.laneId}`);
    const laneStore = createTurboLaneStore(store, commits, item.laneId);
    return runDurableLoop(syncLaneGlobals(lane.runtime, parent, lane), ports, laneStore, 1, "yield");
  }));

  state = await commits.update((parent) => settleTurboStep(parent, work, outcomes));
  return state;
}

export async function runTurboUntilIdle(
  initialState: RuntimeState,
  ports: RuntimePorts,
  store: RuntimeSessionStore,
  maxCompletedEffects = 50_000,
  hooks: TurboRuntimeHooks = {},
): Promise<RuntimeState> {
  const preparedAt = new Date();
  let state = prepareTurboAssignments(initialState, preparedAt.toISOString());
  if (turboDeferredUntil(state, preparedAt.getTime())) {
    if (state === initialState) return state;
    await store.writeSession(state);
    if (state.hhVacancyTerminals.length !== initialState.hhVacancyTerminals.length) hooks.onTerminalParentCommit?.(state);
    return state;
  }
  await store.writeSession(state);
  if (state.hhVacancyTerminals.length !== initialState.hhVacancyTerminals.length) hooks.onTerminalParentCommit?.(state);
  const commits = createTurboCommitQueue(store, initialState.sessionId, hooks);
  const inFlight = new Map<string, TurboInFlightEntry>();
  let completedEffects = 0;
  let cancellationRequested = false;
  emitRuntimeTrace(ports, schedulerTraceRecord("turbo_scheduler_started", state, completedEffects, 0));

  while (true) {
    const canLaunch = completedEffects < maxCompletedEffects && turboQueueInProgress(state);
    if (canLaunch) {
      const availableWork = selectTurboLaneWork(state).filter((item) => !inFlight.has(item.laneId));
      const mutation = availableWork.find((item) => item.requiresResponseMutationLease);
      if (mutation && !state.turboRuntime?.mutationLease) state = await acquireTurboMutationLease(mutation, commits);
      for (const work of availableWork) {
        const lane = state.turboRuntime?.lanes.find((candidate) => candidate.laneId === work.laneId);
        if (work.requiresResponseMutationLease && (state.turboRuntime?.mutationLease?.laneId !== work.laneId || state.turboRuntime.mutationLease.vacancyId !== lane?.vacancyId)) continue;
        const startedAt = Date.now();
        const correlationId = lane?.runtime?.correlationId ?? state.correlationId;
        emitRuntimeTrace(ports, {
          event: "turbo_lane_effect_started",
          occurredAt: new Date(startedAt).toISOString(),
          sessionId: state.sessionId,
          correlationId,
          turboLaneId: work.laneId,
          deepSeekSpaceId: lane?.deepSeekSpaceId,
          vacancyId: lane?.vacancyId,
          effectType: work.effect.type,
          mutationLeaseRequired: work.requiresResponseMutationLease,
          completedEffectCount: completedEffects,
          inFlightLaneCount: inFlight.size + 1,
        });
        inFlight.set(work.laneId, {
          work,
          startedAt,
          correlationId,
          deepSeekSpaceId: lane?.deepSeekSpaceId,
          vacancyId: lane?.vacancyId,
          outcome: runTurboLaneEffect(state.sessionId, work, ports, store, commits)
            .then((value): PromiseSettledResult<RuntimeState> => ({ status: "fulfilled", value }))
            .catch((reason: unknown): PromiseSettledResult<RuntimeState> => ({ status: "rejected", reason })),
        });
      }
    }

    if (!inFlight.size) {
      const reasonCode = !turboQueueInProgress(state)
        ? "turbo_queue_not_in_progress"
        : completedEffects >= maxCompletedEffects
          ? "turbo_effect_budget_exhausted"
          : "turbo_no_runnable_work";
      if (reasonCode === "turbo_no_runnable_work" && !hasRunnableOrScheduledTurboLane(state)) {
        state = await commits.update((parent) => parkTurboForExhaustedPool(parent));
      }
      emitRuntimeTrace(ports, schedulerTraceRecord("turbo_scheduler_stopped", state, completedEffects, 0, reasonCode));
      return state;
    }
    const next = await raceTurboEffectOrControlFence(inFlight, state, store);
    if (next.kind === "control_check") {
      const current = next.state;
      if (!current || (current.controlEpoch === state.controlEpoch && turboQueueInProgress(current))) continue;
      state = current ?? state;
      if (!cancellationRequested) {
        cancellationRequested = true;
        await ports.cancelInFlight?.({ sessionId: state.sessionId, controlEpoch: state.controlEpoch }).catch(() => undefined);
      }
      emitRuntimeTrace(ports, schedulerTraceRecord("turbo_scheduler_stopped", state, completedEffects, inFlight.size, turboControlFenceReasonCode(state)));
      return state;
    }
    const completed = next.completed;
    inFlight.delete(completed.entry.work.laneId);
    completedEffects += 1;
    state = await commits.update((parent) => settleTurboStep(parent, [completed.entry.work], [completed.outcome]));
    const reasonCode = traceReasonCode(completed.outcome);
    emitRuntimeTrace(ports, {
      event: "turbo_lane_effect_finished",
      occurredAt: new Date().toISOString(),
      sessionId: state.sessionId,
      correlationId: completed.entry.correlationId,
      turboLaneId: completed.entry.work.laneId,
      deepSeekSpaceId: completed.entry.deepSeekSpaceId,
      vacancyId: completed.entry.vacancyId,
      effectType: completed.entry.work.effect.type,
      mutationLeaseRequired: completed.entry.work.requiresResponseMutationLease,
      outcome: reasonCode ? "rejected" : completed.outcome.status,
      durationMs: Date.now() - completed.entry.startedAt,
      completedEffectCount: completedEffects,
      inFlightLaneCount: inFlight.size,
      terminalVacancyCount: state.hhVacancyTerminals.length,
      queueVacancyCount: state.queue.length,
      reasonCode,
    });
    // Busy lanes may finish local steps synchronously; one macrotask keeps
    // Electron input, paint and BrowserHost IPC responsive between commits.
    await yieldToEventLoop();
    if (!turboQueueInProgress(state) && inFlight.size && !cancellationRequested) {
      cancellationRequested = true;
      await ports.cancelInFlight?.({ sessionId: state.sessionId, controlEpoch: state.controlEpoch }).catch(() => undefined);
    }
  }
}

function turboControlFenceReasonCode(state: RuntimeState): string {
  const parking = findOpenParkingResumeRecord(state.parkingResumeLedger);
  const diagnostic = parking?.diagnostics.reason ?? parking?.diagnostics.reasonCode;
  const detail = typeof diagnostic === "string" && diagnostic.trim() ? diagnostic.trim() : state.sessionState;
  return `turbo_control_fence:${detail}`;
}

async function raceTurboEffectOrControlFence(
  inFlight: Map<string, TurboInFlightEntry>,
  baseline: RuntimeState,
  store: RuntimeSessionStore,
): Promise<
  | { kind: "effect"; completed: { entry: TurboInFlightEntry; outcome: PromiseSettledResult<RuntimeState> } }
  | { kind: "control_check"; state: RuntimeState | undefined }
> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const controlCheck = new Promise<{ kind: "control_check"; state: RuntimeState | undefined }>((resolve) => {
    timer = setTimeout(() => {
      void store.readSession(baseline.sessionId).then(
        (state) => resolve({ kind: "control_check", state }),
        () => resolve({ kind: "control_check", state: undefined }),
      );
    }, 250);
  });
  const effects = [...inFlight.values()].map(async (entry) => ({
    kind: "effect" as const,
    completed: { entry, outcome: await entry.outcome },
  }));
  const result = await Promise.race([...effects, controlCheck]);
  if (timer) clearTimeout(timer);
  return result;
}

function schedulerTraceRecord(
  event: "turbo_scheduler_started" | "turbo_scheduler_stopped",
  state: RuntimeState,
  completedEffectCount: number,
  inFlightLaneCount: number,
  reasonCode?: string,
): RuntimeTraceRecord {
  return {
    event,
    occurredAt: new Date().toISOString(),
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    completedEffectCount,
    activeLaneCount: state.turboRuntime?.lanes.filter((lane) => lane.status === "running").length ?? 0,
    inFlightLaneCount,
    terminalVacancyCount: state.hhVacancyTerminals.length,
    queueVacancyCount: state.queue.length,
    reasonCode,
  };
}

function emitRuntimeTrace(ports: RuntimePorts, record: RuntimeTraceRecord): void {
  try {
    ports.runtimeTrace?.(record);
  } catch {
    // Diagnostics must never become a workflow dependency.
  }
}

function traceReasonCode(outcome: PromiseSettledResult<RuntimeState>): string | undefined {
  if (outcome.status === "rejected") return safeTechnicalCode(outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason));
  const event = outcome.value.events.at(-1);
  if (event?.type === RUNTIME_EVENT_TYPES.runtimeBlocked) return safeTechnicalCode(event.payload.reason);
  if (event?.type === RUNTIME_EVENT_TYPES.sessionParked) return safeTechnicalCode((event.payload.record as { kind?: unknown } | undefined)?.kind);
  return undefined;
}

function safeTechnicalCode(value: unknown): string | undefined {
  const code = typeof value === "string" ? value.trim() : "";
  return /^[a-z0-9_.:-]{1,240}$/iu.test(code) ? code : undefined;
}

type TurboCommitQueue = {
  update(mutator: (state: RuntimeState) => RuntimeState): Promise<RuntimeState>;
  commitLane(laneId: string, laneState: RuntimeState): Promise<void>;
};

function createTurboCommitQueue(store: RuntimeSessionStore, sessionId: string, hooks: TurboRuntimeHooks): TurboCommitQueue {
  let tail = Promise.resolve();
  const serialized = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = tail.then(operation, operation);
    tail = result.then(() => undefined, () => undefined);
    return result;
  };
  const update = (mutator: (state: RuntimeState) => RuntimeState) => serialized(async () => {
    const current = await store.readSession(sessionId);
    if (!current) throw new Error(`turbo_session_missing:${sessionId}`);
    const next = mutator(current);
    await store.writeSession(next);
    const committed = (await store.readSession(sessionId)) ?? next;
    if (committed.hhVacancyTerminals.length !== current.hhVacancyTerminals.length) hooks.onTerminalParentCommit?.(committed);
    return committed;
  });
  return {
    update,
    async commitLane(laneId, laneState) {
      await update((parent) => parent.controlEpoch === laneState.controlEpoch ? mergeLaneState(parent, laneId, laneState) : parent);
    },
  };
}

function createTurboLaneStore(base: RuntimeSessionStore, commits: TurboCommitQueue, laneId: string): RuntimeSessionStore {
  return {
    readActiveSessionId: () => base.readActiveSessionId(),
    async readSession(sessionId) {
      const parent = await base.readSession(sessionId);
      const lane = parent?.turboRuntime?.lanes.find((candidate) => candidate.laneId === laneId);
      return parent && lane?.runtime ? syncLaneGlobals(lane.runtime, parent, lane) : parent;
    },
    readSessions: base.readSessions ? () => base.readSessions!() : undefined,
    readResponseSubmissionHistory: () => base.readResponseSubmissionHistory(),
    writeActiveSessionId: (sessionId) => base.writeActiveSessionId(sessionId),
    writeSession: (laneState) => commits.commitLane(laneId, laneState),
    writeSessionPreservingActiveId: (laneState) => commits.commitLane(laneId, laneState),
    pruneInactiveSessions: base.pruneInactiveSessions ? (sessionId) => base.pruneInactiveSessions!(sessionId) : undefined,
  };
}

async function acquireTurboMutationLease(
  mutation: TurboLaneWork,
  commits: TurboCommitQueue,
): Promise<RuntimeState> {
  const acquiredAt = new Date().toISOString();
  return commits.update((parent) => {
    const turbo = parent.turboRuntime;
    const lane = turbo?.lanes.find((candidate) => candidate.laneId === mutation.laneId);
    if (!turbo || !lane || turbo.mutationLease) return parent;
    return appendTurboControlEvent({
      ...parent,
      turboRuntime: {
        ...turbo,
        mutationLease: { laneId: mutation.laneId, vacancyId: lane.vacancyId, effectType: mutation.effect.type, acquiredAt },
      },
    }, RUNTIME_EVENT_TYPES.turboMutationLeaseAcquired, lane, acquiredAt, { effectType: mutation.effect.type });
  });
}

async function runTurboLaneEffect(
  sessionId: string,
  item: TurboLaneWork,
  ports: RuntimePorts,
  store: RuntimeSessionStore,
  commits: TurboCommitQueue,
): Promise<RuntimeState> {
  const parent = await store.readSession(sessionId);
  const lane = parent?.turboRuntime?.lanes.find((candidate) => candidate.laneId === item.laneId);
  if (!parent || !lane?.runtime) throw new Error(`turbo_lane_runtime_missing:${item.laneId}`);
  const laneStore = createTurboLaneStore(store, commits, item.laneId);
  return runDurableLoop(syncLaneGlobals(lane.runtime, parent, lane), ports, laneStore, 1, "yield");
}

function syncLaneGlobals(laneState: RuntimeState, parent: RuntimeState, lane: TurboLaneRecord): RuntimeState {
  const status = parent.deepSeekSpacePool.statuses[lane.deepSeekSpaceId] ?? laneState.deepSeekSpacePool.statuses[lane.deepSeekSpaceId];
  const forceParentSessionState = parent.controlEpoch !== laneState.controlEpoch
    || parent.sessionState === "paused_by_user"
    || parent.sessionState === "restarted_by_user"
    || parent.sessionState === "failed_with_unresolved_action";
  const relevantIds = laneVacancyIds(laneState.queue[0]);
  return compactTurboLaneRuntime({
    ...laneState,
    controlEpoch: parent.controlEpoch,
    sessionState: forceParentSessionState ? parent.sessionState : laneState.sessionState,
    hhVacancyTerminals: mergeBy(laneState.hhVacancyTerminals, parent.hhVacancyTerminals.filter((record) => relevantIds.has(record.vacancyId)), (record) => record.vacancyId),
    plannedActions: mergeBy(parent.plannedActions.filter((action) => relevantIds.has(action.vacancyId)), laneState.plannedActions, (action) => action.actionId),
    responseLedger: { ...laneState.responseLedger, records: mergeBy(parent.responseLedger.records.filter((record) => relevantIds.has(record.vacancyId)), laneState.responseLedger.records, (record) => record.responseLedgerRecordId) },
    responseSubmissionHistory: parent.responseSubmissionHistory,
    responseSafetyLedger: mergeResponseSafetyLedgers(filterResponseSafetyLedger(parent.responseSafetyLedger, relevantIds), laneState.responseSafetyLedger),
    manualAttentionQueue: { entries: mergeBy(parent.manualAttentionQueue.entries.filter((entry) => entry.vacancyId && relevantIds.has(entry.vacancyId)), laneState.manualAttentionQueue.entries, (entry) => entry.manualAttentionEntryId) },
    aiAttemptRecords: mergeBy(parent.aiAttemptRecords.filter((record) => record.vacancyId && relevantIds.has(record.vacancyId)), laneState.aiAttemptRecords, (record) => record.aiAttemptId),
    providerHealthObservations: mergeBy(parent.providerHealthObservations.filter((record) => record.deepSeekSpaceId === lane.deepSeekSpaceId), laneState.providerHealthObservations, (record) => record.providerHealthObservationRecordId),
    deepSeekSpacePool: {
      ...laneState.deepSeekSpacePool,
      statuses: status ? { [lane.deepSeekSpaceId]: status } : laneState.deepSeekSpacePool.statuses,
    },
  }, lane);
}

function mergeLaneState(parent: RuntimeState, laneId: string, laneState: RuntimeState): RuntimeState {
  const turbo = parent.turboRuntime;
  const lane = turbo?.lanes.find((candidate) => candidate.laneId === laneId);
  if (!turbo || !lane) return parent;
  const laneEvents = laneState.events.slice(lane.committedEventCount);
  const globalStop = laneEvents.find((event) => event.type === RUNTIME_EVENT_TYPES.runtimeBlocked || isGlobalTurboParkingEvent(event, lane));
  const events = [...parent.events];
  for (const laneEvent of laneEvents) {
    const eventSeq = events.length + 1;
    events.push({
      ...laneEvent,
      eventId: `${laneEvent.type}_${eventSeq}`,
      eventSeq,
      correlationId: parent.correlationId,
      payload: {
        ...laneEvent.payload,
        turboLaneId: lane.laneId,
        deepSeekSpaceId: lane.deepSeekSpaceId,
        turboQueueCursor: lane.queueIndex,
      },
    });
  }
  const hhVacancyTerminals = mergeBy(parent.hhVacancyTerminals, laneState.hhVacancyTerminals, (record) => record.vacancyId);
  const status = laneState.deepSeekSpacePool.statuses[lane.deepSeekSpaceId];
  const compactLaneState = compactTurboLaneRuntime(laneState, lane);
  return {
    ...parent,
    controlEpoch: globalStop ? Math.min(Number.MAX_SAFE_INTEGER, parent.controlEpoch + 1) : parent.controlEpoch,
    sessionState: globalStop ? laneState.sessionState : parent.sessionState,
    events,
    queueCursor: Math.min(parent.queue.length, hhVacancyTerminals.length),
    hhVacancyTerminals,
    plannedActions: mergeBy(parent.plannedActions, laneState.plannedActions, (action) => action.actionId),
    durableUnits: mergeBy(parent.durableUnits, laneState.durableUnits, (unit) => unit.durableUnitId),
    bridgeJobLedger: {
      envelopes: mergeBy(parent.bridgeJobLedger.envelopes, laneState.bridgeJobLedger.envelopes, (record) => record.bridgeJobId),
      records: mergeBy(parent.bridgeJobLedger.records, laneState.bridgeJobLedger.records, (record) => record.bridgeJobId),
    },
    manualAttentionQueue: { entries: mergeBy(parent.manualAttentionQueue.entries, laneState.manualAttentionQueue.entries, (entry) => entry.manualAttentionEntryId) },
    responseLedger: { ...parent.responseLedger, records: mergeBy(parent.responseLedger.records, laneState.responseLedger.records, (record) => record.responseLedgerRecordId) },
    responseSafetyLedger: mergeResponseSafetyLedgers(parent.responseSafetyLedger, laneState.responseSafetyLedger),
    aiAttemptRecords: mergeBy(parent.aiAttemptRecords, laneState.aiAttemptRecords, (record) => record.aiAttemptId),
    providerHealthObservations: mergeBy(parent.providerHealthObservations, laneState.providerHealthObservations, (record) => record.providerHealthObservationRecordId),
    parkingResumeLedger: globalStop ? {
      records: mergeBy(parent.parkingResumeLedger.records, laneState.parkingResumeLedger.records, (record) => record.parkingResumeRecordId),
    } : parent.parkingResumeLedger,
    deepSeekSpacePool: {
      ...parent.deepSeekSpacePool,
      assignments: lane.vacancyId ? { ...parent.deepSeekSpacePool.assignments, [lane.vacancyId]: lane.deepSeekSpaceId } : parent.deepSeekSpacePool.assignments,
      statuses: status ? { ...parent.deepSeekSpacePool.statuses, [lane.deepSeekSpaceId]: status } : parent.deepSeekSpacePool.statuses,
      currentSpaceId: lane.deepSeekSpaceId,
    },
    turboRuntime: {
      ...turbo,
      lanes: turbo.lanes.map((candidate) => candidate.laneId === laneId
        ? { ...candidate, runtime: compactLaneState, committedEventCount: compactLaneState.events.length }
        : candidate),
    },
  };
}

function isGlobalTurboParkingEvent(event: RuntimeState["events"][number], lane: TurboLaneRecord): boolean {
  if (event.type !== RUNTIME_EVENT_TYPES.sessionParked) return false;
  const kind = (event.payload.record as { kind?: unknown } | undefined)?.kind;
  if (kind === "adapter_retry_delay") return false;
  const accountSpecificProviderFailure = event.payload.deepSeekSpaceId === lane.deepSeekSpaceId
    && (kind === "provider_unavailable_wait" || kind === "provider_blocked");
  return !accountSpecificProviderFailure;
}

function settleTurboStep(
  parent: RuntimeState,
  work: TurboLaneWork[],
  outcomes: PromiseSettledResult<RuntimeState>[],
): RuntimeState {
  const turbo = parent.turboRuntime;
  if (!turbo) return parent;
  if (parent.sessionState === "restarted_by_user") return parent;
  let next = parent;
  let globalFailure = false;
  const laneCount = Math.max(turbo.lanes.length, 1);
  for (let index = 0; index < work.length; index += 1) {
    const item = work[index]!;
    const outcome = outcomes[index];
    const lane = next.turboRuntime?.lanes.find((candidate) => candidate.laneId === item.laneId);
    if (!lane) continue;
    if (!outcome || outcome.status === "rejected") {
      globalFailure = true;
      next = appendTurboRuntimeBlocked(next, outcome?.status === "rejected" ? String(outcome.reason) : "turbo_lane_outcome_missing", lane);
      continue;
    }
    const runtime = lane.runtime;
    if (!runtime || !lane.vacancyId) continue;
    if (transientHhScrapeRetryExhausted(runtime)) {
      next = terminalizeTransientHhScrapeFailure(next, lane, runtime);
      continue;
    }
    if (next.hhVacancyTerminals.some((record) => record.vacancyId === lane.vacancyId)) {
      next = releaseTurboLane(next, lane.laneId, "idle");
      continue;
    }
    if (runtime.sessionState === "parked_by_blocker" || runtime.sessionState === "provider_unavailable_wait" || runtime.sessionState === "provider_blocked") {
      if (laneProviderFailure(runtime, lane)) {
        next = terminalizeFailedTurboLane(next, lane, runtime);
      } else {
        globalFailure = true;
        next = copyLaneParkingToParent(next, runtime);
      }
      continue;
    }
    if (runtime.sessionState === "failed_with_unresolved_action") {
      /*
        Поток уперся в непонятную страницу. Раньше он один за всех объявлял, что
        работать невозможно, и вся сессия — вместе с десятью здоровыми потоками и
        полутора тысячами необработанных вакансий — вставала намертво: записи
        парковки такая остановка не создает, а значит снять ее было нечем ни
        человеку, ни автоматической проверке.

        Теперь это потеря одной вакансии: поток закрывает ее локально и берет
        следующую — то есть открывает свежую вкладку и делает обычную работу.
        Общей остановкой это становится только тогда, когда подряд отказали все
        потоки и ни одна вакансия между ними не прошла.
      */
      next = terminalizeFailedTurboLane(next, lane, runtime, `${LANE_UNRESOLVED_REASON_PREFIX}${laneBlockedReason(runtime)}`);
      if (consecutiveLaneUnresolvedTerminals(next) >= laneCount) {
        globalFailure = true;
        next = { ...next, sessionState: "failed_with_unresolved_action" };
      }
      continue;
    }
  }

  const mutation = work.find((item) => item.requiresResponseMutationLease);
  if (next.turboRuntime && mutation) {
    const laneIndex = next.turboRuntime.lanes.findIndex((lane) => lane.laneId === mutation.laneId);
    const retainMutationLease = !globalFailure && parent.sessionState !== "paused_by_user" && shouldRetainResponseMutationLease(next, mutation);
    const releasedLease = retainMutationLease ? undefined : next.turboRuntime.mutationLease;
    const releasedLane = releasedLease
      ? turbo.lanes.find((lane) => lane.laneId === releasedLease.laneId)
      : undefined;
    const releasedAt = releasedLease ? new Date().toISOString() : undefined;
    next = {
      ...next,
      turboRuntime: {
        ...next.turboRuntime,
        mutationLease: retainMutationLease ? next.turboRuntime.mutationLease : undefined,
        nextMutationLaneIndex: laneIndex >= 0 && !retainMutationLease ? (laneIndex + 1) % Math.max(1, next.turboRuntime.lanes.length) : next.turboRuntime.nextMutationLaneIndex,
      },
    };
    if (releasedLease && releasedLane && releasedAt) {
      next = appendTurboControlEvent(
        next,
        RUNTIME_EVENT_TYPES.turboMutationLeaseReleased,
        releasedLane,
        releasedAt,
        { effectType: releasedLease.effectType, acquiredAt: releasedLease.acquiredAt },
      );
    }
  }
  if (globalFailure || !turboQueueMayContinue(next)) return next;
  next = prepareTurboAssignments(next, new Date().toISOString());
  const unfinished = next.hhVacancyTerminals.length < next.queue.length;
  const healthy = hasRunnableOrScheduledTurboLane(next);
  if (unfinished && !healthy) return parkTurboForExhaustedPool(next);
  return next;
}

function turboQueueMayContinue(state: RuntimeState): boolean {
  return state.sessionState === "checking_resumes"
    || state.sessionState === "collecting"
    || state.sessionState === "processing";
}

function hasRunnableOrScheduledTurboLane(state: RuntimeState): boolean {
  return state.turboRuntime?.lanes.some((lane) => {
    if (lane.status !== "running" || !lane.runtime) return false;
    const parking = findOpenParkingResumeRecord(lane.runtime.parkingResumeLedger);
    return !parking || (parking.kind === "adapter_retry_delay" && Boolean(parking.resumeAfter));
  }) ?? false;
}

function shouldRetainResponseMutationLease(parent: RuntimeState, work: TurboLaneWork): boolean {
  if (work.effect.type !== "CHECK_RESPONSE_SAFETY") return false;
  const runtime = parent.turboRuntime?.lanes.find((lane) => lane.laneId === work.laneId)?.runtime;
  const lane = parent.turboRuntime?.lanes.find((candidate) => candidate.laneId === work.laneId);
  if (!runtime || !lane || parent.turboRuntime?.mutationLease?.vacancyId !== lane.vacancyId) return false;
  const nextEffect = planNextEffect(runtime);
  return nextEffect?.type === "HH_EXECUTE_RESPONSE_FLOW"
    || nextEffect?.type === "COMMIT_RESPONSE_LEDGER";
}

const LANE_UNRESOLVED_REASON_PREFIX = "turbo_lane_unresolved:";

function laneBlockedReason(runtime: RuntimeState): string {
  const blocked = [...runtime.events].reverse().find((candidate) => candidate.type === RUNTIME_EVENT_TYPES.runtimeBlocked);
  return String(blocked?.payload.reason ?? "unresolved_runtime_blocker");
}

/*
  Сколько вакансий подряд закончились отказом потока. Пока между ними попадается
  хоть одна нормально закрытая вакансия, счет обнуляется: значит, работа идет.
*/
function consecutiveLaneUnresolvedTerminals(state: RuntimeState): number {
  let streak = 0;
  for (const record of [...state.hhVacancyTerminals].reverse()) {
    if (!record.reasonCode?.startsWith(LANE_UNRESOLVED_REASON_PREFIX)) break;
    streak += 1;
  }
  return streak;
}

function laneProviderFailure(runtime: RuntimeState, lane: TurboLaneRecord): boolean {
  const event = [...runtime.events].reverse().find((candidate) => candidate.type === RUNTIME_EVENT_TYPES.sessionParked);
  const kind = (event?.payload.record as { kind?: unknown } | undefined)?.kind;
  return event?.payload.deepSeekSpaceId === lane.deepSeekSpaceId
    && (kind === "provider_unavailable_wait" || kind === "provider_blocked");
}

function resumeDueTurboLaneParking(runtime: RuntimeState, parent: RuntimeState, now: string): RuntimeState {
  const parking = findOpenParkingResumeRecord(runtime.parkingResumeLedger);
  if (!parking) return runtime;
  if (parking.kind === "hh_blocked") {
    const parentRecord = parent.parkingResumeLedger.records.find((record) => record.parkingResumeRecordId === parking.parkingResumeRecordId);
    if (parentRecord?.verifiedClearAt || parentRecord?.resumedAt) {
      runtime = { ...runtime, parkingResumeLedger: { records: runtime.parkingResumeLedger.records.map((record) => record.parkingResumeRecordId === parking.parkingResumeRecordId ? { ...record, verifiedClearAt: parentRecord.verifiedClearAt ?? parentRecord.resumedAt } : record) } };
      return runParkingResumeCheck(runtime, parking.wakeReasonId, now);
    }
    return runtime;
  }
  if (parking.kind !== "adapter_retry_delay") return runtime;
  return runParkingResumeCheck(runtime, parking.wakeReasonId, now);
}

function transientHhScrapeRetryExhausted(runtime: RuntimeState): boolean {
  const parking = findOpenParkingResumeRecord(runtime.parkingResumeLedger);
  if (parking?.kind !== "adapter_retry_delay" || parking.diagnostics.workflowEffectType !== "HH_SCRAPE_VACANCY") return false;
  return runtime.events.filter((event) => {
    if (event.type !== RUNTIME_EVENT_TYPES.sessionParked || event.correlationId !== runtime.correlationId) return false;
    const record = event.payload.record as { kind?: unknown; diagnostics?: { workflowEffectType?: unknown } } | undefined;
    return record?.kind === "adapter_retry_delay" && record.diagnostics?.workflowEffectType === "HH_SCRAPE_VACANCY";
  }).length >= TRANSIENT_HH_SCRAPE_RETRY_LIMIT;
}

function terminalizeTransientHhScrapeFailure(parent: RuntimeState, lane: TurboLaneRecord, runtime: RuntimeState): RuntimeState {
  if (!lane.vacancyId) return releaseTurboLane(parent, lane.laneId, "idle");
  const parking = findOpenParkingResumeRecord(runtime.parkingResumeLedger);
  const reason = typeof parking?.diagnostics.reason === "string" ? parking.diagnostics.reason : "hh_scrape_transient_failure";
  const record = buildHhVacancyTerminalRecord({
    sessionId: parent.sessionId,
    vacancyId: lane.vacancyId,
    terminalKind: "local_error_before_submit",
    reasonCode: `${reason}_retry_exhausted`,
    recordedAt: new Date().toISOString(),
    evidenceRefs: [`turbo_lane:${lane.laneId}`, `retry_limit:${TRANSIENT_HH_SCRAPE_RETRY_LIMIT}`],
    vacancySnapshot: lastObservedVacancy(runtime, lane.vacancyId),
  });
  const eventSeq = parent.events.length + 1;
  const next = {
    ...parent,
    events: [...parent.events, {
      eventId: `${RUNTIME_EVENT_TYPES.hhVacancyTerminalRecorded}_${eventSeq}`,
      eventSeq,
      sessionId: parent.sessionId,
      correlationId: parent.correlationId,
      type: RUNTIME_EVENT_TYPES.hhVacancyTerminalRecorded,
      occurredAt: record.recordedAt,
      payload: { record, turboLaneId: lane.laneId, deepSeekSpaceId: lane.deepSeekSpaceId, turboQueueCursor: lane.queueIndex },
    }],
    hhVacancyTerminals: mergeBy(parent.hhVacancyTerminals, [record], (terminal) => terminal.vacancyId),
  };
  return releaseTurboLane(next, lane.laneId, "idle");
}

function terminalizeFailedTurboLane(parent: RuntimeState, lane: TurboLaneRecord, runtime: RuntimeState, reasonCodeOverride?: string): RuntimeState {
  if (!lane.vacancyId) return releaseTurboLane(parent, lane.laneId, "disabled");
  const parked = [...runtime.events].reverse().find((event) => event.type === RUNTIME_EVENT_TYPES.sessionParked);
  const reason = String(parked?.payload.deepSeekSpaceReason ?? "turbo_deepseek_lane_unavailable");
  const snapshot = lastObservedVacancy(runtime, lane.vacancyId);
  const record = buildHhVacancyTerminalRecord({
    sessionId: parent.sessionId,
    vacancyId: lane.vacancyId,
    terminalKind: "local_error_before_submit",
    reasonCode: reasonCodeOverride ?? `turbo_lane_unavailable:${reason}`,
    recordedAt: new Date().toISOString(),
    evidenceRefs: [`turbo_lane:${lane.laneId}`, `deepseek_space:${lane.deepSeekSpaceId}`],
    vacancySnapshot: snapshot,
    companySnapshot: runtime.currentCompanyContext?.status === "ready" ? runtime.currentCompanyContext.employer : undefined,
  });
  const eventSeq = parent.events.length + 1;
  const next = {
    ...parent,
    events: [...parent.events, {
      eventId: `${RUNTIME_EVENT_TYPES.hhVacancyTerminalRecorded}_${eventSeq}`,
      eventSeq,
      sessionId: parent.sessionId,
      correlationId: parent.correlationId,
      type: RUNTIME_EVENT_TYPES.hhVacancyTerminalRecorded,
      occurredAt: record.recordedAt,
      payload: {
        record,
        turboLaneId: lane.laneId,
        deepSeekSpaceId: lane.deepSeekSpaceId,
        turboQueueCursor: lane.queueIndex,
      },
    }],
    hhVacancyTerminals: mergeBy(parent.hhVacancyTerminals, [record], (terminal) => terminal.vacancyId),
  };
  return releaseTurboLane(next, lane.laneId, "disabled");
}

function releaseTurboLane(parent: RuntimeState, laneId: string, status: "idle" | "disabled"): RuntimeState {
  const turbo = parent.turboRuntime;
  if (!turbo) return parent;
  return {
    ...parent,
    turboRuntime: {
      ...turbo,
      lanes: turbo.lanes.map((lane) => lane.laneId === laneId
        ? { ...lane, status, vacancyId: undefined, queueIndex: undefined, runtime: undefined }
        : lane),
    },
  };
}

function copyLaneParkingToParent(parent: RuntimeState, runtime: RuntimeState): RuntimeState {
  return {
    ...parent,
    sessionState: runtime.sessionState,
    parkingResumeLedger: {
      records: mergeBy(parent.parkingResumeLedger.records, runtime.parkingResumeLedger.records, (record) => record.parkingResumeRecordId),
    },
  };
}

function parkTurboForExhaustedPool(parent: RuntimeState): RuntimeState {
  const parkedAt = new Date().toISOString();
  const retryAt = Object.values(parent.deepSeekSpacePool.statuses).flatMap((status) => status.retryAt && Date.parse(status.retryAt) > Date.parse(parkedAt) ? [status.retryAt] : []).sort()[0];
  const existing = parent.parkingResumeLedger.records.find((record) => !record.resumedAt);
  if (existing) return { ...parent, sessionState: "provider_unavailable_wait" };
  return {
    ...parent,
    sessionState: "provider_unavailable_wait",
    parkingResumeLedger: {
      records: [...parent.parkingResumeLedger.records, {
        parkingResumeRecordId: `parking_turbo_pool_${parent.sessionId}_${parkedAt.replace(/[-:.]/g, "")}`,
        sessionId: parent.sessionId,
        kind: "provider_unavailable_wait",
        parkedSessionState: "provider_unavailable_wait",
        queueCursor: parent.queueCursor,
        wakeReasonId: WAKE_REASON_ID_MAP.providerWaitContinue,
        conditionEvidenceRefs: ["turbo_deepseek_pool_exhausted"],
        parkedAt,
        ...(retryAt ? { resumeAfter: retryAt } : {}),
        diagnostics: { reason: "turbo_deepseek_pool_exhausted" },
      }],
    },
  };
}

function appendTurboRuntimeBlocked(parent: RuntimeState, reason: string, lane: TurboLaneRecord): RuntimeState {
  const eventSeq = parent.events.length + 1;
  return {
    ...parent,
    controlEpoch: Math.min(Number.MAX_SAFE_INTEGER, parent.controlEpoch + 1),
    sessionState: "failed_with_unresolved_action",
    events: [...parent.events, {
      eventId: `${RUNTIME_EVENT_TYPES.runtimeBlocked}_${eventSeq}`,
      eventSeq,
      sessionId: parent.sessionId,
      correlationId: parent.correlationId,
      type: RUNTIME_EVENT_TYPES.runtimeBlocked,
      occurredAt: new Date().toISOString(),
      payload: {
        reason,
        turboLaneId: lane.laneId,
        deepSeekSpaceId: lane.deepSeekSpaceId,
        turboQueueCursor: lane.queueIndex,
        vacancyId: lane.vacancyId,
      },
    }],
  };
}

function appendTurboControlEvent(
  parent: RuntimeState,
  type: typeof RUNTIME_EVENT_TYPES.turboMutationLeaseAcquired | typeof RUNTIME_EVENT_TYPES.turboMutationLeaseReleased,
  lane: TurboLaneRecord,
  occurredAt: string,
  details: Record<string, unknown>,
): RuntimeState {
  const eventSeq = parent.events.length + 1;
  return {
    ...parent,
    events: [...parent.events, {
      eventId: `${type}_${eventSeq}`,
      eventSeq,
      sessionId: parent.sessionId,
      correlationId: parent.correlationId,
      type,
      occurredAt,
      payload: {
        ...details,
        turboLaneId: lane.laneId,
        deepSeekSpaceId: lane.deepSeekSpaceId,
        turboQueueCursor: lane.queueIndex,
        vacancyId: lane.vacancyId,
      },
    }],
  };
}

function lastObservedVacancy(runtime: RuntimeState, vacancyId: string) {
  if (runtime.currentVacancy?.vacancyId === vacancyId) return runtime.currentVacancy;
  const event = [...runtime.events].reverse().find((candidate) => {
    const vacancy = candidate.payload.vacancy as { vacancyId?: string } | undefined;
    return vacancy?.vacancyId === vacancyId;
  });
  return event?.payload.vacancy as RuntimeState["currentVacancy"];
}

function mergeResponseSafetyLedgers(
  first: RuntimeState["responseSafetyLedger"],
  second: RuntimeState["responseSafetyLedger"],
): RuntimeState["responseSafetyLedger"] {
  return {
    responseGateRecords: mergeBy(first.responseGateRecords, second.responseGateRecords, (record) => record.responseGateRecordId),
    submitEvidenceRecords: mergeBy(first.submitEvidenceRecords, second.submitEvidenceRecords, (record) => record.submitEvidenceRecordId),
    responseOutcomeLedgerRecords: mergeBy(first.responseOutcomeLedgerRecords, second.responseOutcomeLedgerRecords, (record) => record.responseOutcomeLedgerRecordId),
    immediateSendEvidenceRecords: mergeBy(first.immediateSendEvidenceRecords, second.immediateSendEvidenceRecords, (record) => record.immediateSendEvidenceRecordId),
  };
}

function mergeBy<T>(first: readonly T[], second: readonly T[], key: (value: T) => string): T[] {
  const merged = new Map<string, T>();
  for (const value of first) merged.set(key(value), value);
  for (const value of second) merged.set(key(value), value);
  return [...merged.values()];
}

function createLaneRuntime(parent: RuntimeState, lane: TurboLaneRecord, vacancy: VacancyRef): RuntimeState {
  const pool = createDeepSeekSpacePool([lane.deepSeekSpaceId]);
  const correlationId = `${parent.correlationId}_${lane.laneId}_${safeId(vacancy.vacancyId)}`;
  const relevantIds = laneVacancyIds(vacancy);
  return compactTurboLaneRuntime({
    ...parent,
    sessionSnapshot: parent.sessionSnapshot ? {
      ...parent.sessionSnapshot,
      fitContract: parent.sessionSnapshot.fitContract ? structuredClone(parent.sessionSnapshot.fitContract) : undefined,
    } : undefined,
    correlationId,
    queue: [vacancy],
    queueCursor: 0,
    activeVacancyUnit: undefined,
    currentVacancy: undefined,
    currentVacancyObservation: undefined,
    currentCompanyContext: undefined,
    hhVacancyTerminals: parent.hhVacancyTerminals.filter((record) => relevantIds.has(record.vacancyId)),
    vacancyUnitState: undefined,
    responseAttemptState: undefined,
    currentNativeTest: undefined,
    stage0PromptInjectionSanitization: undefined,
    stage1: undefined,
    stage2PlanningText: undefined,
    stage2SelectedResumeId: undefined,
    coverLetterText: undefined,
    events: compactLaneEvents(parent.events, correlationId),
    plannedActions: [],
    durableUnits: [],
    bridgeJobLedger: createBridgeJobLedger(),
    manualAttentionQueue: { entries: [] },
    parkingResumeLedger: { records: [] },
    responseLedger: { ...parent.responseLedger, records: [] },
    responseSafetyLedger: { responseGateRecords: [], submitEvidenceRecords: [], responseOutcomeLedgerRecords: [], immediateSendEvidenceRecords: [] },
    aiAttemptRecords: [],
    providerHealthObservations: parent.providerHealthObservations.filter((record) => record.deepSeekSpaceId === lane.deepSeekSpaceId),
    deepSeekSpacePool: {
      ...pool,
      assignments: { [vacancy.vacancyId]: lane.deepSeekSpaceId },
      currentSpaceId: lane.deepSeekSpaceId,
    },
    turboRuntime: undefined,
  }, { ...lane, vacancyId: vacancy.vacancyId });
}

const LANE_BOOTSTRAP_EVENT_TYPES = [
  RUNTIME_EVENT_TYPES.sessionStarted,
  RUNTIME_EVENT_TYPES.hhSourceCollectionCompleted,
  RUNTIME_EVENT_TYPES.hhQueueFreezeStarted,
  RUNTIME_EVENT_TYPES.hhQueueFreezeCompleted,
] as const;

function compactTurboLaneRuntime(state: RuntimeState, lane: Pick<TurboLaneRecord, "vacancyId">): RuntimeState {
  const vacancy = state.queue.find((candidate) => candidate.vacancyId === lane.vacancyId) ?? state.queue[0];
  if (!vacancy) return state;
  const queue = state.queue.length === 1 && state.queue[0]?.vacancyId === vacancy.vacancyId ? state.queue : [vacancy];
  const queueFreeze = compactLaneQueueFreeze(state.queueFreeze, vacancy);
  const events = compactLaneQueueFreezeEvents(compactLaneEvents(state.events, state.correlationId), vacancy);
  const relevantIds = laneVacancyIds(vacancy);
  const hhVacancyTerminals = filterPreservingReferences(state.hhVacancyTerminals, (record) => relevantIds.has(record.vacancyId));
  const aiAttemptRecords = filterPreservingReferences(state.aiAttemptRecords, (record) => record.vacancyId === vacancy.vacancyId);
  if (state.hhSourceCollection === undefined && state.hhQueueCandidates === undefined && queue === state.queue && queueFreeze === state.queueFreeze
    && events === state.events && hhVacancyTerminals === state.hhVacancyTerminals && aiAttemptRecords === state.aiAttemptRecords) return state;
  return { ...state, hhSourceCollection: undefined, hhQueueCandidates: undefined, queue, queueFreeze, events, hhVacancyTerminals, aiAttemptRecords };
}

function compactLaneEvents(events: RuntimeState["events"], laneCorrelationId: string): RuntimeState["events"] {
  const bootstrap = new Map<string, RuntimeState["events"][number]>();
  const required = new Set<string>(LANE_BOOTSTRAP_EVENT_TYPES);
  for (const event of events) if (required.has(event.type)) bootstrap.set(event.type, event);
  const kept = events.filter((event) => event.correlationId === laneCorrelationId && !required.has(event.type));
  const compacted = [...LANE_BOOTSTRAP_EVENT_TYPES.flatMap((type) => bootstrap.get(type) ? [bootstrap.get(type)!] : []), ...kept];
  return sameReferences(compacted, events) ? events : compacted;
}

function compactLaneQueueFreeze(snapshot: RuntimeState["queueFreeze"], vacancy: VacancyRef): RuntimeState["queueFreeze"] {
  if (!snapshot) return undefined;
  const queue = snapshot.queue.length === 1 && snapshot.queue[0]?.vacancyId === vacancy.vacancyId ? snapshot.queue : [vacancy];
  const sourceAttributionRefsByVacancyId = snapshot.sourceAttributionRefsByVacancyId.filter((record) => record.vacancyId === vacancy.vacancyId);
  const duplicateGroups = snapshot.duplicateGroups.filter((group) => group.representativeVacancyId === vacancy.vacancyId || group.memberVacancyIds.includes(vacancy.vacancyId));
  const priorVacancyWork = snapshot.priorVacancyWork?.filter((record) => record.vacancyId === vacancy.vacancyId);
  if (queue === snapshot.queue && snapshot.excludedCandidates.length === 0 && snapshot.sourceStats.length === 0
    && sourceAttributionRefsByVacancyId.length === snapshot.sourceAttributionRefsByVacancyId.length
    && duplicateGroups.length === snapshot.duplicateGroups.length && priorVacancyWork?.length === snapshot.priorVacancyWork?.length) return snapshot;
  return { ...snapshot, queue, excludedCandidates: [], sourceStats: [], sourceAttributionRefsByVacancyId, duplicateGroups, priorVacancyWork };
}

function compactLaneQueueFreezeEvents(events: RuntimeState["events"], vacancy: VacancyRef): RuntimeState["events"] {
  let changed = false;
  const compacted = events.map((event) => {
    const snapshot = event.payload.snapshot as RuntimeState["queueFreeze"];
    const compactSnapshot = snapshot?.frozen ? compactLaneQueueFreeze(snapshot, vacancy) : snapshot;
    const hasSharedCandidates = Array.isArray(event.payload.newCandidates) && event.payload.newCandidates.length > 0;
    if (compactSnapshot === snapshot && !hasSharedCandidates) return event;
    changed = true;
    return { ...event, payload: { ...event.payload, ...(compactSnapshot !== snapshot ? { snapshot: compactSnapshot } : {}), ...(hasSharedCandidates ? { newCandidates: [] } : {}) } };
  });
  return changed ? compacted : events;
}

function laneVacancyIds(vacancy: VacancyRef | undefined): Set<string> {
  return new Set([vacancy?.vacancyId, vacancy?.duplicateRepresentativeVacancyId].filter((value): value is string => Boolean(value)));
}

function filterResponseSafetyLedger(ledger: RuntimeState["responseSafetyLedger"], ids: Set<string>): RuntimeState["responseSafetyLedger"] {
  return {
    responseGateRecords: ledger.responseGateRecords.filter((record) => ids.has(record.vacancyId)),
    submitEvidenceRecords: ledger.submitEvidenceRecords.filter((record) => ids.has(record.vacancyId)),
    responseOutcomeLedgerRecords: ledger.responseOutcomeLedgerRecords.filter((record) => ids.has(record.vacancyId)),
    immediateSendEvidenceRecords: ledger.immediateSendEvidenceRecords.filter((record) => ids.has(record.vacancyId)),
  };
}

function mapPreservingReferences<T>(items: T[], mapper: (item: T, index: number) => T): T[] {
  const mapped = items.map(mapper);
  return sameReferences(mapped, items) ? items : mapped;
}

function filterPreservingReferences<T>(items: readonly T[], predicate: (item: T, index: number) => boolean): readonly T[] {
  const filtered = items.filter(predicate);
  return filtered.length === items.length ? items : filtered;
}

function sameReferences<T>(left: readonly T[], right: readonly T[]): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

function duplicateDependencyReady(vacancy: VacancyRef, state: RuntimeState): boolean {
  if (vacancy.duplicatePolicyRole !== "shared_letter_member") return true;
  if (!vacancy.duplicateRepresentativeVacancyId) return false;
  return state.hhVacancyTerminals.some((record) =>
    record.vacancyId === vacancy.duplicateRepresentativeVacancyId
    && Boolean(record.coverLetterText?.trim()),
  );
}

function terminalizeResolvedDuplicatesWithoutArtifact(state: RuntimeState, now: string): RuntimeState {
  let next = state;
  for (const vacancy of state.queue) {
    if (vacancy.duplicatePolicyRole !== "shared_letter_member" || !vacancy.duplicateRepresentativeVacancyId) continue;
    if (next.hhVacancyTerminals.some((record) => record.vacancyId === vacancy.vacancyId)) continue;
    if (next.turboRuntime?.lanes.some((lane) => lane.vacancyId === vacancy.vacancyId)) continue;
    const representative = next.hhVacancyTerminals.find((record) => record.vacancyId === vacancy.duplicateRepresentativeVacancyId);
    if (!representative || representative.coverLetterText?.trim()) continue;
    const terminalKind = representative.terminalKind === "route_bad" || representative.terminalKind === "route_meh_excluded"
      ? representative.terminalKind
      : "local_error_before_submit";
    const record = buildHhVacancyTerminalRecord({
      sessionId: next.sessionId,
      vacancyId: vacancy.vacancyId,
      terminalKind,
      reasonCode: "shared_duplicate_representative_has_no_reusable_letter",
      recordedAt: now,
      evidenceRefs: [representative.terminalRecordId, `representative:${representative.vacancyId}`],
      route: representative.route,
      fitCapsule: representative.fitCapsule,
      stage1: representative.stage1,
      companySnapshot: representative.companySnapshot,
      duplicateGroupId: vacancy.duplicateGroupId,
      duplicateRepresentativeVacancyId: representative.vacancyId,
    });
    const eventSeq = next.events.length + 1;
    next = {
      ...next,
      hhVacancyTerminals: [...next.hhVacancyTerminals, record],
      events: [...next.events, {
        eventId: `${RUNTIME_EVENT_TYPES.hhVacancyTerminalRecorded}_${eventSeq}`,
        eventSeq,
        sessionId: next.sessionId,
        correlationId: next.correlationId,
        type: RUNTIME_EVENT_TYPES.hhVacancyTerminalRecorded,
        occurredAt: now,
        payload: { record, turboDependencyResolution: true },
      }],
    };
  }
  return next;
}

function requiresResponseMutationLease(_state: RuntimeState, effect: WorkflowEffect): boolean {
  if (effect.type === "HH_SCRAPE_VACANCY") return true;
  return effect.type === "HH_READ_NATIVE_TEST"
    || effect.type === "HH_FILL_NATIVE_TEST_ANSWERS"
    || effect.type === "COMMIT_NATIVE_TEST_MANUAL_RESPONSE"
    || effect.type === "CHECK_RESPONSE_SAFETY"
    || effect.type === "HH_EXECUTE_RESPONSE_FLOW"
    || effect.type === "COMMIT_RESPONSE_LEDGER";
}

function selectRoundRobinMutation(candidates: TurboLaneWork[], turbo: TurboRuntimeState): TurboLaneWork | undefined {
  const byLaneId = new Map(candidates.map((candidate) => [candidate.laneId, candidate]));
  for (let offset = 0; offset < turbo.lanes.length; offset += 1) {
    const lane = turbo.lanes[(turbo.nextMutationLaneIndex + offset) % turbo.lanes.length];
    const candidate = lane ? byLaneId.get(lane.laneId) : undefined;
    if (candidate) return candidate;
  }
  return undefined;
}

function safeId(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "_");
}
