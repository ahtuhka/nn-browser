import type { DurableUnitRecord } from "../contracts/DurableUnitRecord";
import type { PolicyGuardDecision } from "../contracts/PolicyGuardDecision";
import { WAKE_REASON_ID_MAP } from "../contracts/wakeReasons";
import { isAutoRecoverableRuntimeReason } from "../recovery/runtimeRecoveryPolicy";
import type { RuntimeState } from "../state/RuntimeState";

export type DurableRecoveryKind =
  | "continue"
  | "retry_adapter_effect"
  | "park_for_blocker"
  | "manual_attention_required"
  | "fail_with_unresolved_action";

export type DurableRecoveryDecision = PolicyGuardDecision & {
  kind: DurableRecoveryKind;
  durableUnitId?: string;
  wakeReasonId?: string;
};

export function decideDurableUnitRecovery(state: RuntimeState, now: string): DurableRecoveryDecision {
  const unresolved = findUnsafeMutationDurableUnit(state) ?? findUnresolvedDurableUnit(state);
  if (!unresolved) {
    return decision("allow", "continue", "no_unresolved_durable_unit", now, []);
  }

  if (unresolved.status === "persisted_before_effect" || unresolved.status === "effect_in_flight") {
    const unsafeRetryReason = blindRetryForbiddenReason(unresolved);
    if (unsafeRetryReason) {
      return decision(
        "deny",
        "fail_with_unresolved_action",
        unsafeRetryReason,
        now,
        unresolved.evidenceRefs,
        unresolved.durableUnitId,
      );
    }
    return decision(
      "retry",
      "retry_adapter_effect",
      "external_effect_interrupted_after_before_persist",
      now,
      unresolved.evidenceRefs,
      unresolved.durableUnitId,
    );
  }

  if (unresolved.status === "recovery_required" || unresolved.status === "effect_failed") {
    const failureReason = typeof unresolved.diagnostics.failureReason === "string" ? unresolved.diagnostics.failureReason : undefined;
    const unsafeRetryReason = blindRetryForbiddenReason(unresolved);
    if (unsafeRetryReason) {
      return decision(
        "deny",
        "fail_with_unresolved_action",
        unsafeRetryReason,
        now,
        unresolved.evidenceRefs,
        unresolved.durableUnitId,
      );
    }
    if (isAutoRecoverableRuntimeReason(failureReason)) {
      return decision(
        "retry",
        "retry_adapter_effect",
        "recoverable_external_effect_failure",
        now,
        unresolved.evidenceRefs,
        unresolved.durableUnitId,
        WAKE_REASON_ID_MAP.adapterRetryDelay,
      );
    }
    return decision(
      "park",
      "park_for_blocker",
      "durable_unit_requires_recovery_policy",
      now,
      unresolved.evidenceRefs,
      unresolved.durableUnitId,
      WAKE_REASON_ID_MAP.adapterRetryDelay,
    );
  }

  return decision("allow", "continue", "durable_unit_not_blocking", now, unresolved.evidenceRefs, unresolved.durableUnitId);
}

export function findUnresolvedDurableUnit(state: RuntimeState): DurableUnitRecord | undefined {
  return [...state.durableUnits].reverse().find(isUnresolvedDurableUnit);
}

export function findUnsafeMutationDurableUnit(state: RuntimeState): DurableUnitRecord | undefined {
  return [...state.durableUnits].reverse().find((unit) =>
    isUnresolvedDurableUnit(unit) && Boolean(blindRetryForbiddenReasonForEffectType(unit.effect.type))
  );
}

function blindRetryForbiddenReason(unit: DurableUnitRecord): string | null {
  return blindRetryForbiddenReasonForEffectType(unit.effect.type);
}

export function blindRetryForbiddenReasonForEffectType(effectType: string): string | null {
  if (effectType === "HH_EXECUTE_RESPONSE_FLOW") return "response_flow_retry_uncertainty";
  return null;
}

export function isUnresolvedDurableUnit(unit: DurableUnitRecord): boolean {
  return unit.status === "persisted_before_effect" ||
    unit.status === "effect_in_flight" ||
    unit.status === "effect_failed" ||
    unit.status === "recovery_required";
}

function decision(
  policyDecision: DurableRecoveryDecision["decision"],
  kind: DurableRecoveryKind,
  reasonCode: string,
  createdAt: string,
  evidenceRefs: string[],
  durableUnitId?: string,
  wakeReasonId?: string,
): DurableRecoveryDecision {
  return {
    guardName: "durable_unit_recovery",
    decision: policyDecision,
    kind,
    reasonCode,
    evidenceRefs,
    createdAt,
    durableUnitId,
    wakeReasonId,
  };
}
