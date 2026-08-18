import type { RuntimeState } from "../state/RuntimeState";
import type { RuntimeSessionStore } from "../storage/RuntimeSessionStore";
import { planNextEffect } from "./planner";
import { executeEffect, type RuntimePorts } from "./executeEffect";
import { runEffectWithNetworkPreflight } from "./networkEffectPreflight";
import { reduceRuntime } from "./reducer";
import { planDurableUnit } from "../units/durableUnitPlanner";
import {
  appendDurableUnit,
  markDurableUnitDone,
  markDurableUnitRecoveryRequired,
  markEffectFailed,
  markEffectInFlight,
  markEffectSucceeded,
  markPersistedBeforeEffect,
  replaceDurableUnit,
} from "../units/durableUnitLifecycle";
import { isExternalWorkflowEffect } from "../units/effectClassification";
import { blindRetryForbiddenReasonForEffectType, decideDurableUnitRecovery } from "../units/durableUnitRecovery";
import { createAdapterCommandDispatchWithPromptIdentity, createBridgeJobEnvelopeForDispatch } from "../adapter-dispatch/adapterCommandDispatcher";
import { requireAdapterCommandMetadata } from "../adapter-dispatch/adapterCommandRegistry";
import { appendBridgeJobEnvelope, appendBridgeJobResult } from "../bridge/BridgeJobLedger";
import type { BridgeJobResultRecord } from "../contracts/BridgeJobResultRecord";
import type { RuntimeEventRecord } from "../contracts/RuntimeEventRecord";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import { WAKE_REASON_ID_MAP } from "../contracts/wakeReasons";
import { autoRecoverableResumeAfter, isAutoRecoverableRuntimeReason } from "../recovery/runtimeRecoveryPolicy";

export type DurableLoopResult = {
  state: RuntimeState;
  recoveryDecisionReason?: string;
};

export const DEFAULT_DURABLE_LOOP_MAX_STEPS = 50_000;
export type DurableLoopStepBudgetMode = "block" | "yield";

export async function runDurableLoop(
  initialState: RuntimeState,
  ports: RuntimePorts,
  store: RuntimeSessionStore,
  maxSteps = DEFAULT_DURABLE_LOOP_MAX_STEPS,
  stepBudgetMode: DurableLoopStepBudgetMode = "block",
): Promise<RuntimeState> {
  let state = initialState;
  const recoveryDecision = decideDurableUnitRecovery(state, nowIso());
  if (recoveryDecision.kind === "retry_adapter_effect" && recoveryDecision.durableUnitId) {
    const unresolved = state.durableUnits.find((unit) => unit.durableUnitId === recoveryDecision.durableUnitId);
    if (unresolved) {
      state = replaceDurableUnit(state, markDurableUnitDone({
        ...unresolved,
        diagnostics: { ...unresolved.diagnostics, recoveryDecision: recoveryDecision.reasonCode },
      }, nowIso()));
    }
  }
  if (recoveryDecision.kind !== "continue" && recoveryDecision.kind !== "retry_adapter_effect") {
    if (!state.events.some((event) => event.type === RUNTIME_EVENT_TYPES.runtimeBlocked && event.payload.reason === recoveryDecision.reasonCode)) {
      const event = runtimeBlockedEvent(state, recoveryDecision.reasonCode, {
        durableUnitId: recoveryDecision.durableUnitId,
        recoveryKind: recoveryDecision.kind,
        evidenceRefs: recoveryDecision.evidenceRefs,
      });
      state = reduceRuntime({ ...state, events: [...state.events, event] }, event);
    }
    await store.writeSession(state);
    return state;
  }

  for (let step = 0; step < maxSteps; step += 1) {
    if (state.sessionState === "paused_by_user") {
      await store.writeSession(state);
      return state;
    }

    const effect = planNextEffect(state);
    if (!effect) {
      await store.writeSession(state);
      return state;
    }

    const unit = await planDurableUnit(state, effect, nowIso());
    state = appendDurableUnit(state, unit);

    let runningUnit = markPersistedBeforeEffect(unit, state, nowIso());
    state = replaceDurableUnit(state, runningUnit);

    const adapterCommandDispatch = isExternalWorkflowEffect(effect)
      ? await createAdapterCommandDispatchWithPromptIdentity(state, effect, runningUnit.createdAt, runningUnit.durableUnitId)
      : undefined;

    if (adapterCommandDispatch) {
      state = {
        ...state,
        bridgeJobLedger: appendBridgeJobEnvelope(state.bridgeJobLedger, createBridgeJobEnvelopeForDispatch(adapterCommandDispatch)),
      };
    }

    if (isExternalWorkflowEffect(effect)) {
      runningUnit = markEffectInFlight(runningUnit, nowIso());
      state = replaceDurableUnit(state, runningUnit);
      await store.writeSession(state);
    }

    try {
      const rawEvent = await runWithEffectHeartbeat(
        state,
        effect,
        ports,
        () => runEffectWithNetworkPreflight(state, effect, ports, () => executeEffect(state, effect, ports)),
      );
      const event = tagAdapterRetryEvent(rawEvent, effect.type);
      const externalUpdate = isExternalWorkflowEffect(effect) ? await store.readSession(state.sessionId) : undefined;
      const userInterruption = userInterruptionOvertookExternalEffect(externalUpdate, state);
      if (userInterruption === "restart" && externalUpdate) {
        state = externalUpdate;
        await store.writeSession(state);
        return state;
      }
      if (userInterruption === "pause" && externalUpdate) {
        state = adapterCommandDispatch
          ? {
              ...externalUpdate,
              bridgeJobLedger: appendBridgeJobResult(externalUpdate.bridgeJobLedger, buildBridgeJobResult(adapterCommandDispatch, "cancelled", nowIso(), [], "user_pause_overtook_external_effect")),
            }
          : externalUpdate;
        await store.writeSession(state);
        return state;
      }
      const staleControlEpoch = externalUpdate && externalUpdate.controlEpoch !== state.controlEpoch;
      if (staleControlEpoch && externalUpdate) {
        state = adapterCommandDispatch && externalUpdate.bridgeJobLedger.envelopes.some((envelope) => envelope.bridgeJobId === (adapterCommandDispatch.bridgeJobId ?? `bridge_${adapterCommandDispatch.adapterCommandDispatchId}`))
          ? {
              ...externalUpdate,
              bridgeJobLedger: appendBridgeJobResult(externalUpdate.bridgeJobLedger, buildBridgeJobResult(adapterCommandDispatch, "cancelled", nowIso(), [], "user_control_epoch_overtook_external_effect")),
            }
          : externalUpdate;
        await store.writeSession(state);
        return state;
      }
      const stateWithEvent = { ...state, events: [...state.events, event] };
      let nextState = reduceRuntime(stateWithEvent, event);
      if (adapterCommandDispatch) {
        const blockedReason = event.type === RUNTIME_EVENT_TYPES.runtimeBlocked
          ? String(event.payload.reason ?? "runtime_blocked_before_adapter_success")
          : event.type === RUNTIME_EVENT_TYPES.sessionParked
            ? String((event.payload.record as { kind?: string } | undefined)?.kind ?? "session_parked")
            : undefined;
        nextState = {
          ...nextState,
          bridgeJobLedger: appendBridgeJobResult(
            nextState.bridgeJobLedger,
            buildBridgeJobResult(adapterCommandDispatch, blockedReason ? "failed" : "succeeded", nowIso(), event.evidenceRefs ?? [], blockedReason),
          ),
        };
      }
      const succeededUnit = markEffectSucceeded(runningUnit, event, nowIso());
      nextState = replaceDurableUnit(nextState, markDurableUnitDone(succeededUnit, nowIso()));

      await store.writeSession(nextState);

      state = nextState;
      if (event.type === RUNTIME_EVENT_TYPES.runtimeBlocked || event.type === RUNTIME_EVENT_TYPES.sessionParked) return state;
    } catch (error) {
      const failureReason = error instanceof Error ? error.message : "unknown_error";
      if (isAutoRecoverableRuntimeReason(failureReason)) {
        const unsafeRetryReason = blindRetryForbiddenReasonForEffectType(effect.type);
        if (unsafeRetryReason) {
          const failedUnit = markEffectFailed(runningUnit, failureReason, nowIso());
          const recoveryUnit = markDurableUnitRecoveryRequired(failedUnit, "unsafe_mutation_effect_interrupted", nowIso());
          state = replaceDurableUnit(state, recoveryUnit);
          if (adapterCommandDispatch) {
            state = {
              ...state,
              bridgeJobLedger: appendBridgeJobResult(state.bridgeJobLedger, buildBridgeJobResult(adapterCommandDispatch, "failed", nowIso(), [], failureReason)),
            };
          }
          const event = runtimeBlockedEvent(state, unsafeRetryReason, {
            durableUnitId: recoveryUnit.durableUnitId,
            workflowEffectType: effect.type,
            recoveryReason: "unsafe_mutation_effect_interrupted",
            originalFailureReason: failureReason,
            evidenceRefs: recoveryUnit.evidenceRefs,
          });
          state = reduceRuntime({ ...state, events: [...state.events, event] }, event);
          await store.writeSession(state);
          return state;
        }
        const event = runtimeAutoRetryParkedEvent(state, failureReason, {
          workflowEffectType: effect.type,
          durableUnitId: runningUnit.durableUnitId,
          recoveryReason: "effect_execution_threw",
        });
        let nextState = reduceRuntime({ ...state, events: [...state.events, event] }, event);
        if (adapterCommandDispatch) {
          nextState = {
            ...nextState,
            bridgeJobLedger: appendBridgeJobResult(nextState.bridgeJobLedger, buildBridgeJobResult(adapterCommandDispatch, "failed", nowIso(), [], failureReason)),
          };
        }
        const succeededUnit = markEffectSucceeded(runningUnit, event, nowIso());
        nextState = replaceDurableUnit(nextState, markDurableUnitDone(succeededUnit, nowIso()));
        await store.writeSession(nextState);
        return nextState;
      }
      const failedUnit = markEffectFailed(runningUnit, failureReason, nowIso());
      const recoveryUnit = markDurableUnitRecoveryRequired(failedUnit, "effect_execution_threw", nowIso());
      state = replaceDurableUnit(state, recoveryUnit);
      if (adapterCommandDispatch) {
        state = {
          ...state,
          bridgeJobLedger: appendBridgeJobResult(state.bridgeJobLedger, buildBridgeJobResult(adapterCommandDispatch, "failed", nowIso(), [], failureReason)),
        };
      }
      const event = runtimeBlockedEvent(state, failureReason, {
        durableUnitId: recoveryUnit.durableUnitId,
        workflowEffectType: effect.type,
        recoveryReason: "effect_execution_threw",
        evidenceRefs: recoveryUnit.evidenceRefs,
        diagnosticsNotes: [String(recoveryUnit.diagnostics.failureReason ?? failureReason)],
      });
      state = reduceRuntime({ ...state, events: [...state.events, event] }, event);
      await store.writeSession(state);
      return state;
    }
  }

  const nextEffect = planNextEffect(state);
  if (!nextEffect) {
    await store.writeSession(state);
    return state;
  }
  if (stepBudgetMode === "yield") {
    return state;
  }
  const event = runtimeBlockedEvent(state, "durable_loop_step_budget_exhausted", {
    maxSteps,
    workflowEffectType: nextEffect?.type ?? "unknown",
    diagnosticsNotes: [`maxSteps=${maxSteps}`, `nextEffect=${nextEffect?.type ?? "unknown"}`],
  });
  state = reduceRuntime({ ...state, events: [...state.events, event] }, event);
  await store.writeSession(state);
  return state;
}

function tagAdapterRetryEvent(event: RuntimeEventRecord, workflowEffectType: string): RuntimeEventRecord {
  if (event.type !== RUNTIME_EVENT_TYPES.sessionParked) return event;
  const record = event.payload.record;
  if (!record || typeof record !== "object" || Array.isArray(record)) return event;
  const parking = record as Record<string, unknown>;
  if (parking.kind !== "adapter_retry_delay") return event;
  const diagnostics = parking.diagnostics && typeof parking.diagnostics === "object" && !Array.isArray(parking.diagnostics)
    ? parking.diagnostics as Record<string, unknown>
    : {};
  if (diagnostics.workflowEffectType) return event;
  return { ...event, payload: { ...event.payload, record: { ...parking, diagnostics: { ...diagnostics, workflowEffectType } } } };
}

function runtimeBlockedEvent(state: RuntimeState, reason: string, extra: Record<string, unknown> = {}) {
  const eventSeq = state.events.length + 1;
  return {
    eventId: `${RUNTIME_EVENT_TYPES.runtimeBlocked}_${eventSeq}`,
    eventSeq,
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    type: RUNTIME_EVENT_TYPES.runtimeBlocked,
    occurredAt: nowIso(),
    payload: { reason, ...extra },
  };
}

function runtimeAutoRetryParkedEvent(state: RuntimeState, reason: string, extra: Record<string, unknown> = {}) {
  const eventSeq = state.events.length + 1;
  const parkedAt = nowIso();
  return {
    eventId: `${RUNTIME_EVENT_TYPES.sessionParked}_${eventSeq}`,
    eventSeq,
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    type: RUNTIME_EVENT_TYPES.sessionParked,
    occurredAt: parkedAt,
    payload: {
      record: {
        parkingResumeRecordId: `parking_adapter_${state.sessionId}_${parkedAt.replace(/[-:.]/g, "")}`,
        sessionId: state.sessionId,
        kind: "adapter_retry_delay",
        parkedSessionState: "processing",
        queueCursor: state.queueCursor,
        wakeReasonId: WAKE_REASON_ID_MAP.adapterRetryDelay,
        conditionEvidenceRefs: [],
        parkedAt,
        resumeAfter: autoRecoverableResumeAfter(reason, parkedAt),
        diagnostics: { reason, ...extra },
      },
    },
  };
}

function nowIso(): string {
  return new Date().toISOString();
}

async function runWithEffectHeartbeat<T>(
  state: RuntimeState,
  effect: NonNullable<ReturnType<typeof planNextEffect>>,
  ports: RuntimePorts,
  run: () => Promise<T>,
): Promise<T> {
  if (!isExternalWorkflowEffect(effect) || !ports.runtimeTrace) return run();
  const startedAt = Date.now();
  const timer = setInterval(() => {
    try {
      ports.runtimeTrace?.({
        event: "workflow_effect_heartbeat",
        occurredAt: nowIso(),
        sessionId: state.sessionId,
        correlationId: state.correlationId,
        effectType: effect.type,
        vacancyId: state.currentVacancy?.vacancyId,
        durationMs: Date.now() - startedAt,
        reasonCode: "still_running",
      });
    } catch {
      // Diagnostics must never become a workflow dependency.
    }
  }, 30_000);
  timer.unref?.();
  try {
    return await run();
  } finally {
    clearInterval(timer);
  }
}

function userInterruptionOvertookExternalEffect(latest: RuntimeState | undefined, beforeEffect: RuntimeState): "pause" | "restart" | null {
  if (!latest || latest.events.length <= beforeEffect.events.length) return null;
  const overtakingEvents = latest.events.slice(beforeEffect.events.length);
  if (latest.sessionState === "restarted_by_user" && overtakingEvents.some((event) => event.type === RUNTIME_EVENT_TYPES.sessionRestarted)) return "restart";
  if (latest.sessionState === "paused_by_user" && overtakingEvents.some((event) => event.type === RUNTIME_EVENT_TYPES.sessionPaused)) return "pause";
  return null;
}

function buildBridgeJobResult(
  dispatch: import("../adapter-dispatch/AdapterCommandDispatch").AdapterCommandDispatch,
  status: BridgeJobResultRecord["status"],
  finishedAt: string,
  evidenceRefs: string[],
  failureReason?: string,
): BridgeJobResultRecord {
  const commandMetadata = requireAdapterCommandMetadata(dispatch.commandId);
  return {
    bridgeJobId: dispatch.bridgeJobId ?? `bridge_${dispatch.adapterCommandDispatchId}`,
    sessionId: dispatch.sessionId,
    correlationId: dispatch.correlationId,
    commandId: dispatch.commandId,
    target: dispatch.target,
    status,
    startedAt: dispatch.createdAt,
    finishedAt,
    timeoutMs: commandMetadata.timeoutMs,
    attempt: 1,
    frameMetadata: { tabId: -1, executionWorld: commandMetadata.executionWorld },
    evidenceRefs,
    diagnostics: failureReason ? { failureReason, workflowEffectType: dispatch.workflowEffectType, controlEpoch: dispatch.controlEpoch } : { workflowEffectType: dispatch.workflowEffectType, controlEpoch: dispatch.controlEpoch },
  };
}
