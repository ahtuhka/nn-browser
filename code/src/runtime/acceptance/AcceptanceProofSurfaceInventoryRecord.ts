import type { ProofSurface } from "./ProofSurface";

export type AcceptanceProofSurfaceInventoryRecord = {
  proofSurface: ProofSurface;
  requiredByScenarios: number;
  requiredByReleaseGates: number;
  evidenceRecords: number;
  acceptedEvidenceRecords: number;
  blockedEvidenceRecords: number;
  missingScenarioRequirements: number;
  missingReleaseGateRequirements: number;
};
