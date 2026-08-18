import type { CapabilityFlagName } from "../../domain/product/capabilityFlags";

export type CapabilityReadinessLevel =
  | "not_ready"
  | "ready_for_collect"
  | "ready_for_ai_processing"
  | "ready_for_full_response"
  | "ready_with_limited_scope";

export type CapabilityFlagState = {
  name: CapabilityFlagName;
  enabled: boolean;
  readiness: CapabilityReadinessLevel;
  evidenceRefs: string[];
  disabledReason?: string;
  updatedAt: string;
};
