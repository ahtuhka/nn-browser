import type { RunMode } from "../../domain/product/runModes";
import type { CapabilityFlagName } from "../capability/capabilityFlags";
import type { ProofSurface } from "./ProofSurface";
import type { AcceptanceState } from "./AcceptanceState";
import type { AcceptanceActionId } from "./acceptanceActionRegistry";

export type AcceptanceScenarioRecord = {
  scenarioId: string;
  title: string;
  coveredModes: RunMode[];
  coveredCapabilities: CapabilityFlagName[];
  setup: string;
  actions: AcceptanceActionId[];
  expectedDomainOutcome: string;
  expectedProjectionOutcome: string;
  requiredPersistence: string[];
  safetyInvariant: string;
  proofSurfaces: ProofSurface[];
  releaseConsequence: "blocks_product" | "blocks_mode" | "blocks_adapter_capability" | "limited_scope";
  state: AcceptanceState;
  evidenceRefs: string[];
};
