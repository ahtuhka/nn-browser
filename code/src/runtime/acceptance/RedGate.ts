import type { ReleaseGate } from "./ReleaseGate";
import type { AcceptanceTargetProfile } from "./AcceptanceTargetProfile";

export type RedGate = ReleaseGate & {
  redGateId: string;
  targetProfile: AcceptanceTargetProfile;
  finalProductBlocking: boolean;
};

export type RedGateDecision = {
  redGateId: string;
  passed: boolean;
  reasonCode: string;
  evidenceRefs: string[];
  checkedAt: string;
};
