import { describe, expect, it } from "vitest";
import { developmentCapabilityFlags, releaseCapabilityFlagsFromAcceptanceReport } from "../../../scripts/release/releaseCapabilityFlags";
import { RED_GATE_CATALOG } from "../acceptance/redGateCatalog";
import type { RedGateDecision } from "../acceptance/RedGate";
import { deriveCapabilityFlagsFromRedGates } from "../capability/deriveCapabilityFlagsFromRedGates";
import { buildReleaseVerdict } from "../capability/releaseVerdict";

const generatedAt = "2026-01-01T00:00:00.000Z";
const now = Date.parse(generatedAt) + 60_000;

describe("production release capability artifact", () => {
  it("enables product capabilities only for an explicit development build", () => {
    const flags = developmentCapabilityFlags(generatedAt);

    expect(flags.filter((flag) => flag.enabled).map((flag) => flag.name)).toEqual([
      "cap.collect.enabled",
      "cap.ai_processing.enabled",
      "cap.response_submit.enabled",
      "cap.native_test_answering.enabled",
      "cap.followup_letter_attachment.enabled",
      "cap.resume_upkeep.enabled",
      "cap.companion_ai.enabled",
      "cap.market_intelligence.enabled",
    ]);
  });

  it("keeps a consistent collect-ready acceptance report compatible", () => {
    const flags = releaseCapabilityFlagsFromAcceptanceReport(collectReadyReport(), now);

    expect(flags.find((flag) => flag.name === "cap.collect.enabled")?.enabled).toBe(true);
    expect(flags.find((flag) => flag.name === "cap.ai_processing.enabled")?.enabled).toBe(false);
  });

  it.each([
    ["stale", Date.parse(generatedAt) + 30 * 60_000 + 1],
    ["future", Date.parse(generatedAt) - 1],
  ])("rejects a %s acceptance report", (_label, checkedAt) => {
    expect(releaseCapabilityFlagsFromAcceptanceReport(collectReadyReport(), checkedAt)).toEqual([]);
  });

  it("rejects a fresh wrapper containing forged capability flags", () => {
    expect(releaseCapabilityFlagsFromAcceptanceReport({
      generatedAt,
      releaseVerdict: {
        capabilityFlags: [
          enabledFlag("cap.collect.enabled", "ready_for_collect"),
          enabledFlag("cap.ai_processing.enabled", "ready_for_ai_processing"),
          enabledFlag("cap.response_submit.enabled", "ready_for_full_response"),
        ],
      },
    }, now)).toEqual([]);
  });

  it("rejects a legacy-host report as Electron release authority", () => {
    const report = collectReadyReport();

    expect(releaseCapabilityFlagsFromAcceptanceReport({ ...report, targetProfile: "unsupported_host" }, now)).toEqual([]);
  });

  it.each([
    { readiness: "not_ready" },
    { evidenceRefs: [] },
    { updatedAt: "not-a-timestamp" },
  ])("rejects semantically malformed enabled flags", (change) => {
    const report = collectReadyReport();
    const flag = report.releaseVerdict.capabilityFlags.find((candidate) => candidate.name === "cap.collect.enabled")!;
    Object.assign(flag, change);

    expect(releaseCapabilityFlagsFromAcceptanceReport(report, now)).toEqual([]);
  });
});

function collectReadyReport() {
  const collectGateIds = new Set(RED_GATE_CATALOG
    .filter((gate) => gate.targetProfile === "electron_desktop" && gate.requiredForCapabilities.includes("cap.collect.enabled"))
    .map((gate) => gate.redGateId));
  const redGateDecisions: RedGateDecision[] = RED_GATE_CATALOG.filter((gate) => gate.targetProfile === "electron_desktop").map((gate) => {
    const passed = collectGateIds.has(gate.redGateId);
    return {
      redGateId: gate.redGateId,
      passed,
      reasonCode: passed ? "red_gate_passed" : gate.blockingReasonCode,
      evidenceRefs: passed ? [`acceptance:${gate.redGateId}`] : [],
      checkedAt: generatedAt,
    };
  });
  const capabilityFlags = deriveCapabilityFlagsFromRedGates([], redGateDecisions, generatedAt);
  return {
    acceptanceReportId: "acceptance_report_collect_ready",
    targetProfile: "electron_desktop" as const,
    generatedAt,
    redGateDecisions,
    releaseVerdict: buildReleaseVerdict(capabilityFlags, generatedAt, redGateDecisions),
  };
}

function enabledFlag(name: "cap.collect.enabled" | "cap.ai_processing.enabled" | "cap.response_submit.enabled", readiness: "ready_for_collect" | "ready_for_ai_processing" | "ready_for_full_response") {
  return { name, enabled: true, readiness, evidenceRefs: [`acceptance:${name}`], updatedAt: generatedAt };
}
