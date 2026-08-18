import type { ReleaseVerdictLevel } from "../capability/releaseVerdict";

export type IntegrationReadinessReport = {
  targetReadiness: ReleaseVerdictLevel;
  bridgeJobLifecycleVerified: boolean;
  hhReadOnlyAdapterContractVerified: boolean;
  collectOnlyAcceptanceVerified: boolean;
  blockingReasons: string[];
};
