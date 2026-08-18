import type { AcceptanceEvidenceRecord } from "./AcceptanceEvidenceRecord";
import type { RedGateDecision } from "./RedGate";
import { RED_GATE_CATALOG } from "./redGateCatalog";
import { isAcceptedEvidenceRecord } from "./acceptedEvidenceStates";
import { DEFAULT_ACCEPTANCE_TARGET_PROFILE, type AcceptanceTargetProfile } from "./AcceptanceTargetProfile";
import { isEvidenceApplicableToTarget } from "./acceptanceEvidenceTarget";

export function evaluateRedGates(
  evidence: AcceptanceEvidenceRecord[],
  checkedAt: string,
  targetProfile: AcceptanceTargetProfile = DEFAULT_ACCEPTANCE_TARGET_PROFILE,
): RedGateDecision[] {
  return RED_GATE_CATALOG.filter((gate) => gate.targetProfile === targetProfile).map((gate) => {
    const acceptedEvidence = evidence.filter(
      (record) =>
        record.releaseGateId === gate.releaseGateId &&
        isEvidenceApplicableToTarget(record, targetProfile) &&
        isAcceptedEvidenceRecord(record),
    );
    const coveredSurfaces = new Set(acceptedEvidence.map((record) => record.proofSurface));
    const missingSurface = gate.requiredProofSurfaces.find((surface) => !coveredSurfaces.has(surface));
    const passed = missingSurface === undefined;
    return {
      redGateId: gate.redGateId,
      passed,
      reasonCode: passed ? "red_gate_passed" : `${gate.blockingReasonCode}:${missingSurface}`,
      evidenceRefs: acceptedEvidence.map((record) => record.evidenceId),
      checkedAt,
    };
  });
}
