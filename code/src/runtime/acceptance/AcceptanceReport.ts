import type { ReleaseVerdict } from "../capability/releaseVerdict";
import type { AcceptanceEvidenceInventory } from "./AcceptanceEvidenceInventory";
import type { AcceptanceProofSurfaceInventoryRecord } from "./AcceptanceProofSurfaceInventoryRecord";
import type { AcceptanceScenarioRecord } from "./AcceptanceScenarioRecord";
import type { EvidenceBundle } from "./EvidenceBundle";
import type { RedGateDecision } from "./RedGate";
import type { AcceptanceTargetProfile } from "./AcceptanceTargetProfile";

export type AcceptanceReport = {
  acceptanceReportId: string;
  targetProfile: AcceptanceTargetProfile;
  generatedAt: string;
  releaseVerdict: ReleaseVerdict;
  scenarios: AcceptanceScenarioRecord[];
  evidenceBundles: EvidenceBundle[];
  redGateDecisions: RedGateDecision[];
  proofSurfaceInventory: AcceptanceProofSurfaceInventoryRecord[];
  evidenceInventory: AcceptanceEvidenceInventory;
  knownLimitations: string[];
};
