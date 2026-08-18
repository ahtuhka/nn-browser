import type { CapabilityFlagState } from "./CapabilityFlagState";
import type { RedGateDecision } from "../acceptance/RedGate";
import { isFinalProductBlockingRedGate, RED_GATE_CATALOG } from "../acceptance/redGateCatalog";
import { DEFAULT_ACCEPTANCE_TARGET_PROFILE, type AcceptanceTargetProfile } from "../acceptance/AcceptanceTargetProfile";

export type ReleaseVerdictLevel =
  | "not_ready"
  | "ready_for_collect"
  | "ready_for_ai_processing"
  | "ready_for_full_response"
  | "ready_with_limited_scope";

export type ReleaseVerdict = {
  verdict: ReleaseVerdictLevel;
  generatedAt: string;
  blockingReasons: string[];
  capabilityFlags: CapabilityFlagState[];
  redGateDecisions: RedGateDecision[];
};

export function buildReleaseVerdict(
  flags: CapabilityFlagState[],
  generatedAt: string,
  redGateDecisions: RedGateDecision[] = [],
  targetProfile: AcceptanceTargetProfile = DEFAULT_ACCEPTANCE_TARGET_PROFILE,
): ReleaseVerdict {
  const targetGates = RED_GATE_CATALOG.filter((gate) => gate.targetProfile === targetProfile);
  const targetGateIds = new Set(targetGates.map((gate) => gate.redGateId));
  const targetCapabilities = new Set(targetGates.flatMap((gate) => gate.requiredForCapabilities));
  const targetFlags = flags.filter((flag) => targetCapabilities.has(flag.name));
  const failedRedGates = redGateDecisions.filter((decision) => targetGateIds.has(decision.redGateId) && !decision.passed);
  const blockingReasons = [
    ...targetFlags.filter((flag) => !flag.enabled).map((flag) => `${flag.name}:${flag.disabledReason ?? "disabled"}`),
    ...failedRedGates.map((decision) => `${decision.redGateId}:${decision.reasonCode}`),
  ];

  const enabled = new Set(targetFlags.filter((flag) => flag.enabled).map((flag) => flag.name));
  const finalProductBlocked = failedRedGates.some((decision) => isFinalProductBlockingRedGate(decision.redGateId));

  if (finalProductBlocked || enabled.size === 0) {
    return { verdict: "not_ready", generatedAt, blockingReasons, capabilityFlags: flags, redGateDecisions };
  }
  if (failedRedGates.length > 0 && enabled.size > 0) {
    return { verdict: "ready_with_limited_scope", generatedAt, blockingReasons, capabilityFlags: flags, redGateDecisions };
  }
  if (enabled.has("cap.response_submit.enabled")) {
    return { verdict: "ready_for_full_response", generatedAt, blockingReasons, capabilityFlags: flags, redGateDecisions };
  }
  if (enabled.has("cap.ai_processing.enabled")) {
    return { verdict: "ready_for_ai_processing", generatedAt, blockingReasons, capabilityFlags: flags, redGateDecisions };
  }
  if (enabled.has("cap.collect.enabled")) {
    return { verdict: "ready_for_collect", generatedAt, blockingReasons, capabilityFlags: flags, redGateDecisions };
  }
  return { verdict: "not_ready", generatedAt, blockingReasons, capabilityFlags: flags, redGateDecisions };
}
