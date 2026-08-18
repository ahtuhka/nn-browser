import type { DurableUnitRecord } from "../contracts/DurableUnitRecord";
import type { RuntimeEventRecord } from "../contracts/RuntimeEventRecord";
import type { RuntimeState } from "../state/RuntimeState";

export function appendDurableUnit(state: RuntimeState, unit: DurableUnitRecord): RuntimeState {
  return { ...state, durableUnits: [...state.durableUnits, unit] };
}

export function markPersistedBeforeEffect(unit: DurableUnitRecord, state: RuntimeState, now: string): DurableUnitRecord {
  return {
    ...unit,
    status: "persisted_before_effect",
    phase: "effect",
    beforeEventSeq: state.events.length,
    updatedAt: now,
  };
}

export function markEffectInFlight(unit: DurableUnitRecord, now: string): DurableUnitRecord {
  return { ...unit, status: "effect_in_flight", phase: "effect", updatedAt: now };
}

export function markEffectSucceeded(unit: DurableUnitRecord, event: RuntimeEventRecord, now: string): DurableUnitRecord {
  return {
    ...unit,
    status: "effect_succeeded",
    phase: "after_effect",
    afterEventSeq: event.eventSeq,
    evidenceRefs: extractEvidenceRefs(event),
    diagnostics: { ...unit.diagnostics, eventType: event.type },
    updatedAt: now,
  };
}

export function markEffectFailed(unit: DurableUnitRecord, reason: string, now: string): DurableUnitRecord {
  return {
    ...unit,
    status: "effect_failed",
    phase: "recovery",
    diagnostics: { ...unit.diagnostics, failureReason: reason },
    updatedAt: now,
  };
}

export function markDurableUnitDone(unit: DurableUnitRecord, now: string): DurableUnitRecord {
  return { ...unit, status: "done", phase: "after_effect", updatedAt: now };
}

export function markDurableUnitRecoveryRequired(unit: DurableUnitRecord, reason: string, now: string): DurableUnitRecord {
  return {
    ...unit,
    status: "recovery_required",
    phase: "recovery",
    diagnostics: { ...unit.diagnostics, recoveryReason: reason },
    updatedAt: now,
  };
}

export function replaceDurableUnit(state: RuntimeState, unit: DurableUnitRecord): RuntimeState {
  return {
    ...state,
    durableUnits: state.durableUnits.map((current) => current.durableUnitId === unit.durableUnitId ? unit : current),
  };
}

function extractEvidenceRefs(event: RuntimeEventRecord): string[] {
  const refs = event.payload.evidenceRefs;
  return Array.isArray(refs) ? refs.filter((value): value is string => typeof value === "string") : [];
}
