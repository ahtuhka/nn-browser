import type { CapabilityFlagName } from "../capability/capabilityFlags";
import type { ProofSurface } from "./ProofSurface";

export type ReleaseGate = {
  releaseGateId: string;
  title: string;
  requiredForCapabilities: CapabilityFlagName[];
  requiredProofSurfaces: ProofSurface[];
  releaseConsequence: "blocks_product" | "blocks_mode" | "blocks_adapter_capability" | "limited_scope";
  blockingReasonCode: string;
};
