import type { WorkflowEffect } from "../workflow/effectTypes";

export type DurableUnitStatus =
  | "planned"
  | "persisted_before_effect"
  | "effect_in_flight"
  | "effect_succeeded"
  | "effect_failed"
  | "parked"
  | "recovery_required"
  | "done";

export type DurableUnitEffectKind = "external_adapter_effect" | "external_workspace_effect" | "internal_runtime_effect";

export type DurableUnitEffectPhase = "before_effect" | "effect" | "after_effect" | "recovery";

export type DurableUnitRecord = {
  durableUnitId: string;
  sessionId: string;
  correlationId: string;
  vacancyId?: string;
  effectKind: DurableUnitEffectKind;
  effect: WorkflowEffect;
  status: DurableUnitStatus;
  phase: DurableUnitEffectPhase;
  wakeReasonId?: string;
  bridgeJobId?: string;
  adapterCommandId?: string;
  attemptNumber: number;
  beforeEventSeq?: number;
  afterEventSeq?: number;
  evidenceRefs: string[];
  diagnostics: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
};

export function isExternalDurableUnit(record: DurableUnitRecord): boolean {
  return record.effectKind !== "internal_runtime_effect";
}
