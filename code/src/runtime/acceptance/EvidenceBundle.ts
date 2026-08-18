import type { AcceptanceEvidenceRecord } from "./AcceptanceEvidenceRecord";

export type EvidenceBundle = {
  evidenceBundleId: string;
  scenarioId?: string;
  releaseGateId?: string;
  evidence: AcceptanceEvidenceRecord[];
  verdict: "missing" | "insufficient" | "accepted" | "limited" | "blocked";
  createdAt: string;
};
