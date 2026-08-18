export const PROOF_SURFACES = [
  "product_contract_unit_evidence",
  "adapter_contract_evidence",
  "saved_fixture_evidence",
  "browser_ui_evidence",
  "accessibility_evidence",
  "synthetic_harness_evidence",
  "live_smoke_evidence",
  "manual_account_evidence",
  "implementation_risk_evidence",
] as const;

export type ProofSurface = (typeof PROOF_SURFACES)[number];
