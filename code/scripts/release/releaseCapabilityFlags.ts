import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import type { RedGateDecision } from "../../src/runtime/acceptance/RedGate";
import { RED_GATE_CATALOG } from "../../src/runtime/acceptance/redGateCatalog";
import type { CapabilityFlagState } from "../../src/runtime/capability/CapabilityFlagState";
import { setCapabilityFlag } from "../../src/runtime/capability/capabilityFlags";
import { deriveCapabilityFlagsFromRedGates } from "../../src/runtime/capability/deriveCapabilityFlagsFromRedGates";
import { buildReleaseVerdict } from "../../src/runtime/capability/releaseVerdict";

const RELEASE_ARTIFACT_MAX_AGE_MS = 30 * 60 * 1_000;
const ACCEPTANCE_REPORT_PATH = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..", "artifacts", "acceptance", "acceptance-report.json");

export function loadReleaseCapabilityFlags(): CapabilityFlagState[] {
  if (!existsSync(ACCEPTANCE_REPORT_PATH)) return [];
  try {
    return releaseCapabilityFlagsFromAcceptanceReport(JSON.parse(readFileSync(ACCEPTANCE_REPORT_PATH, "utf8")) as unknown);
  } catch {
    return [];
  }
}

export function developmentCapabilityFlags(updatedAt = new Date().toISOString()): CapabilityFlagState[] {
  return ([
    ["cap.collect.enabled", "ready_for_collect"],
    ["cap.ai_processing.enabled", "ready_for_ai_processing"],
    ["cap.response_submit.enabled", "ready_for_full_response"],
    ["cap.native_test_answering.enabled", "ready_for_full_response"],
    ["cap.followup_letter_attachment.enabled", "ready_for_full_response"],
    ["cap.resume_upkeep.enabled", "ready_with_limited_scope"],
    ["cap.companion_ai.enabled", "ready_with_limited_scope"],
    ["cap.market_intelligence.enabled", "ready_with_limited_scope"],
  ] as const).reduce<CapabilityFlagState[]>(
    (flags, [name, readiness]) => setCapabilityFlag(flags, name, true, readiness, updatedAt, [`development_build:${name}`]),
    [],
  );
}

export function releaseCapabilityFlagsFromAcceptanceReport(value: unknown, now = Date.now()): CapabilityFlagState[] {
  if (!Number.isFinite(now) || !isRecord(value)) return [];
  const generatedAt = typeof value.generatedAt === "string" ? value.generatedAt : "";
  const generatedAtMs = canonicalIsoTimestamp(generatedAt);
  if (generatedAtMs === null || generatedAtMs > now || now - generatedAtMs > RELEASE_ARTIFACT_MAX_AGE_MS) return [];
  if (typeof value.acceptanceReportId !== "string" || !value.acceptanceReportId.trim()) return [];
  if (value.targetProfile !== "electron_desktop") return [];

  const redGateDecisions = parseRedGateDecisions(value.redGateDecisions, generatedAt);
  if (!redGateDecisions || !isDeepStrictEqual(value.redGateDecisions, redGateDecisions)) return [];
  const capabilityFlags = deriveCapabilityFlagsFromRedGates([], redGateDecisions, generatedAt, "electron_desktop");
  const expectedVerdict = buildReleaseVerdict(capabilityFlags, generatedAt, redGateDecisions, "electron_desktop");
  return isDeepStrictEqual(value.releaseVerdict, expectedVerdict) ? capabilityFlags : [];
}

function parseRedGateDecisions(value: unknown, generatedAt: string): RedGateDecision[] | null {
  const expectedGateIds = RED_GATE_CATALOG.filter((gate) => gate.targetProfile === "electron_desktop").map((gate) => gate.redGateId);
  if (!Array.isArray(value) || value.length !== expectedGateIds.length) return null;
  const decisions: RedGateDecision[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const raw = value[index];
    if (!isRecord(raw) || raw.redGateId !== expectedGateIds[index] || typeof raw.passed !== "boolean" || typeof raw.reasonCode !== "string" || raw.checkedAt !== generatedAt) return null;
    if (!Array.isArray(raw.evidenceRefs) || !raw.evidenceRefs.every((ref) => typeof ref === "string" && ref.trim())) return null;
    if (raw.passed && (raw.reasonCode !== "red_gate_passed" || raw.evidenceRefs.length === 0)) return null;
    decisions.push({ redGateId: raw.redGateId, passed: raw.passed, reasonCode: raw.reasonCode, evidenceRefs: raw.evidenceRefs, checkedAt: raw.checkedAt });
  }
  return decisions;
}

function canonicalIsoTimestamp(value: string): number | null {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value ? timestamp : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
