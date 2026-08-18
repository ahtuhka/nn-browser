import { describe, expect, it } from "vitest";
import { createRuntimeCapabilityFlags } from "../capability/capabilityFlags";
import { deriveCapabilityFlagsFromRedGates } from "../capability/deriveCapabilityFlagsFromRedGates";
import type { RedGateDecision } from "../acceptance/RedGate";
import { RED_GATE_CATALOG } from "../acceptance/redGateCatalog";

const checkedAt = "2026-01-01T00:00:00.000Z";

describe("deriveCapabilityFlagsFromRedGates", () => {
  it("does not enable a capability from passed red gates without evidence refs", () => {
    const decisions = decisionsForCapability("cap.collect.enabled", []);
    const flags = deriveCapabilityFlagsFromRedGates(createRuntimeCapabilityFlags(checkedAt), decisions, checkedAt);
    const collect = flags.find((flag) => flag.name === "cap.collect.enabled");

    expect(collect).toMatchObject({
      enabled: false,
      readiness: "not_ready",
    });
    expect(collect?.disabledReason).toContain("red_gates_not_passed:red_gate_collect_only_readiness_boundary");
  });

  it("enables a capability when every required red gate has evidence refs", () => {
    const decisions = decisionsForCapability("cap.collect.enabled", ["evidence:collect"]);
    const flags = deriveCapabilityFlagsFromRedGates(createRuntimeCapabilityFlags(checkedAt), decisions, checkedAt);
    const collect = flags.find((flag) => flag.name === "cap.collect.enabled");

    expect(collect).toMatchObject({
      enabled: true,
      readiness: "ready_for_collect",
      evidenceRefs: ["evidence:collect"],
    });
  });

});

function decisionsForCapability(capability: string, evidenceRefs: string[]): RedGateDecision[] {
  return RED_GATE_CATALOG
    .filter((gate) => gate.requiredForCapabilities.includes(capability as never))
    .map((gate) => ({
      redGateId: gate.redGateId,
      passed: true,
      reasonCode: "red_gate_passed",
      evidenceRefs,
      checkedAt,
    }));
}
