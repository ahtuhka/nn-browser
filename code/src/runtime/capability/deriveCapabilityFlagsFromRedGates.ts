import { CAPABILITY_FLAG_NAMES, type CapabilityFlagName } from "../../domain/product/capabilityFlags";
import type { RedGateDecision } from "../acceptance/RedGate";
import { RED_GATE_CATALOG } from "../acceptance/redGateCatalog";
import type { CapabilityFlagState, CapabilityReadinessLevel } from "./CapabilityFlagState";
import { DEFAULT_ACCEPTANCE_TARGET_PROFILE, type AcceptanceTargetProfile } from "../acceptance/AcceptanceTargetProfile";

export function deriveCapabilityFlagsFromRedGates(
  currentFlags: readonly CapabilityFlagState[],
  decisions: readonly RedGateDecision[],
  updatedAt: string,
  targetProfile: AcceptanceTargetProfile = DEFAULT_ACCEPTANCE_TARGET_PROFILE,
): CapabilityFlagState[] {
  const currentByName = new Map(currentFlags.map((flag) => [flag.name, flag]));
  const decisionByGateId = new Map(decisions.map((decision) => [decision.redGateId, decision]));

  return CAPABILITY_FLAG_NAMES.map((name) => {
    const gates = RED_GATE_CATALOG.filter((gate) => gate.targetProfile === targetProfile && gate.requiredForCapabilities.includes(name));
    const current = currentByName.get(name);
    if (gates.length === 0) return disabledFlag(current, name, updatedAt, `not_available_for_target:${targetProfile}`);

    const missingGateIds = gates
      .filter((gate) => {
        const decision = decisionByGateId.get(gate.redGateId);
        return decision?.passed !== true || decision.evidenceRefs.length === 0;
      })
      .map((gate) => gate.redGateId);
    if (missingGateIds.length > 0) {
      return disabledFlag(current, name, updatedAt, `red_gates_not_passed:${missingGateIds.join(",")}`);
    }

    const evidenceRefs = unique(gates.flatMap((gate) => decisionByGateId.get(gate.redGateId)?.evidenceRefs ?? []));
    return {
      name,
      enabled: true,
      readiness: readinessForCapability(name),
      evidenceRefs,
      updatedAt,
    };
  });
}

function disabledFlag(
  current: CapabilityFlagState | undefined,
  name: CapabilityFlagName,
  updatedAt: string,
  disabledReason: string,
): CapabilityFlagState {
  return {
    name,
    enabled: false,
    readiness: "not_ready",
    evidenceRefs: current?.evidenceRefs ?? [],
    disabledReason,
    updatedAt,
  };
}

function readinessForCapability(name: CapabilityFlagName): CapabilityReadinessLevel {
  if (name === "cap.collect.enabled") return "ready_for_collect";
  if (name === "cap.ai_processing.enabled") return "ready_for_ai_processing";
  if (name === "cap.response_submit.enabled" || name === "cap.native_test_answering.enabled" || name === "cap.followup_letter_attachment.enabled") {
    return "ready_for_full_response";
  }
  return "ready_with_limited_scope";
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}
