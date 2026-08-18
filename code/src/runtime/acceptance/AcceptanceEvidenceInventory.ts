import type { AcceptanceState } from "./AcceptanceState";
import type { ProofSurface } from "./ProofSurface";

export type AcceptanceFixtureInventoryRecord = {
  evidenceId: string;
  scenarioId?: string;
  releaseGateId?: string;
  fixtureName: string;
  artifactPath?: string;
  state: AcceptanceState;
  validated: boolean;
  validationRuleId?: string;
  operatorNote?: string;
  fixtureFreshness: "known_current" | "unknown" | "not_recorded";
  liveSmokeObligation: "required" | "not_required";
  skippedWithReason?: string;
  createdAt: string;
};

export type AcceptanceHarnessEvidenceInventoryRecord = {
  evidenceId: string;
  scenarioId?: string;
  releaseGateId?: string;
  proofSurface: ProofSurface;
  harnessRunId?: string;
  artifactPath?: string;
  state: AcceptanceState;
  validated: boolean;
  validationRuleId?: string;
  createdAt: string;
};

export type AcceptanceLiveSmokeInventoryRecord = {
  evidenceId: string;
  scenarioId?: string;
  releaseGateId?: string;
  browserRunId?: string;
  artifactPath?: string;
  state: AcceptanceState;
  validated: boolean;
  validationRuleId?: string;
  liveSmokeNote?: string;
  promptHash?: string;
  promptArtifactPath?: string;
  promptArtifactSha256?: string;
  preSubmitAssistantCount?: number;
  preSubmitAssistantHash?: string;
  composerSubmitEvidenceHash?: string;
  generationStartEvidenceHash?: string;
  postSubmitAssistantKey?: string;
  postSubmitAssistantHash?: string;
  answerSourceMode?: "assistant_main_final" | "assistant_main_recovered" | "assistant_main_refusal";
  stabilityPollCount?: number;
  stableForMs?: number;
  submitClickEvidenceHash?: string;
  submitConfirmationEvidenceHash?: string;
  submitClickConfidence?: "known" | "likely" | "none";
  submitEvidenceKind?: "direct_confirmation" | "post_click_applied_state";
  submitClickAt?: string;
  submitEvidenceObservedAt?: string;
  submitScopedEvidenceRefs?: string[];
  skippedWithReason?: string;
  createdAt: string;
};

export type AcceptanceManualAccountInventoryRecord = {
  evidenceId: string;
  scenarioId?: string;
  releaseGateId?: string;
  state: AcceptanceState;
  validated: boolean;
  validationRuleId?: string;
  manualAccountNote?: string;
  manualAccountState?: string;
  skippedWithReason?: string;
  createdAt: string;
};

export type AcceptanceEvidenceInventory = {
  fixtures: AcceptanceFixtureInventoryRecord[];
  harness: AcceptanceHarnessEvidenceInventoryRecord[];
  liveSmoke: AcceptanceLiveSmokeInventoryRecord[];
  manualAccount: AcceptanceManualAccountInventoryRecord[];
};
