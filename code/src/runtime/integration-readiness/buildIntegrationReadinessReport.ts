import type { ProofSurface } from "../acceptance/ProofSurface";
import type { RuntimeState } from "../state/RuntimeState";
import type { IntegrationReadinessReport } from "./IntegrationReadinessReport";
import { isEvidenceApplicableToTarget } from "../acceptance/acceptanceEvidenceTarget";

const COLLECT_ONLY_REQUIRED_PROOF_SURFACES: ProofSurface[] = [
  "product_contract_unit_evidence",
  "adapter_contract_evidence",
  "saved_fixture_evidence",
  "browser_ui_evidence",
];

export function buildIntegrationReadinessReport(state: RuntimeState): IntegrationReadinessReport {
  const enabled = new Set(state.capabilityFlags.filter((flag) => flag.enabled).map((flag) => flag.name));
  const bridgeJobLifecycleVerified = state.bridgeJobLedger.envelopes.length > 0 && state.bridgeJobLedger.records.length > 0;
  const collectOnlySurfaces = collectOnlyAcceptedProofSurfaces(state);
  const missingCollectOnlySurface = COLLECT_ONLY_REQUIRED_PROOF_SURFACES.find((surface) => !collectOnlySurfaces.has(surface));
  const blockingReasons = [
    ...(!enabled.has("cap.collect.enabled") ? ["cap.collect.enabled:disabled"] : []),
    ...(!bridgeJobLifecycleVerified ? ["bridge_job_lifecycle_evidence_missing"] : []),
    ...(missingCollectOnlySurface ? [`collect_only_acceptance_evidence_missing:${missingCollectOnlySurface}`] : []),
  ];
  return {
    targetReadiness: "ready_for_collect",
    bridgeJobLifecycleVerified,
    hhReadOnlyAdapterContractVerified: collectOnlySurfaces.has("adapter_contract_evidence"),
    collectOnlyAcceptanceVerified: blockingReasons.length === 0,
    blockingReasons,
  };
}

function collectOnlyAcceptedProofSurfaces(state: RuntimeState): Set<ProofSurface> {
  return new Set(
    state.acceptanceEvidenceIndex.records
      .filter((record) => record.releaseGateId === "collect_only_readiness_boundary" && record.validated)
      .filter((record) => isEvidenceApplicableToTarget(record, "electron_desktop"))
      .filter((record) => record.state === "accepted" || record.state === "fixture_verified" || record.state === "browser_verified" || record.state === "live_verified")
      .map((record) => record.proofSurface),
  );
}
