import type { AcceptanceEvidenceRecord } from "../acceptance/AcceptanceEvidenceRecord";
import type { ProofSurface } from "../acceptance/ProofSurface";

export const COLLECT_ONLY_READINESS_SCENARIO_ID = "scenario_collect_only_readiness_boundary";
export const COLLECT_ONLY_READINESS_RELEASE_GATE_ID = "collect_only_readiness_boundary";

export type CollectOnlyAcceptanceEvidenceInput = {
  productContract: { passed: boolean; validationRuleId: string };
  adapterContract: { passed: boolean; validationRuleId: string };
  savedFixture?: { passed: boolean; validationRuleId: string; fixtureName: string; operatorNote?: string };
};

export function buildCollectOnlyAcceptanceEvidenceRecords(createdAt: string, input: CollectOnlyAcceptanceEvidenceInput): AcceptanceEvidenceRecord[] {
  const records: AcceptanceEvidenceRecord[] = [
    record("collect_only_product_contract_unit_evidence", "product_contract_unit_evidence", input.productContract.passed ? "accepted" : "blocked", input.productContract.validationRuleId, createdAt),
    record("collect_only_adapter_contract_evidence", "adapter_contract_evidence", input.adapterContract.passed ? "accepted" : "blocked", input.adapterContract.validationRuleId, createdAt),
  ];
  if (input.savedFixture) records.push({
    ...record("collect_only_saved_fixture_evidence", "saved_fixture_evidence", input.savedFixture.passed ? "fixture_verified" : "blocked", input.savedFixture.validationRuleId, createdAt),
    fixtureName: input.savedFixture.fixtureName,
    operatorNote: input.savedFixture.operatorNote,
  });
  return records;
}

function record(evidenceId: string, proofSurface: ProofSurface, state: AcceptanceEvidenceRecord["state"], validationRuleId: string, createdAt: string): AcceptanceEvidenceRecord {
  return {
    evidenceId,
    scenarioId: COLLECT_ONLY_READINESS_SCENARIO_ID,
    releaseGateId: COLLECT_ONLY_READINESS_RELEASE_GATE_ID,
    proofSurface,
    state,
    validationRuleId,
    validated: true,
    createdAt,
  };
}
