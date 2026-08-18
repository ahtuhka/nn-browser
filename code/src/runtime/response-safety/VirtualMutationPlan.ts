import type { CapabilityFlagName } from "../capability/capabilityFlags";
import { HH_COMMAND_IDS } from "../../adapters/hh/contracts/hhCommandIds";

export const HH_RESPONSE_MUTATION_COMMAND_IDS = [
  HH_COMMAND_IDS.submitResponseAttempt,
  HH_COMMAND_IDS.fillOrAttachCoverLetter,
  HH_COMMAND_IDS.applyResumeSelection,
  HH_COMMAND_IDS.fillNativeTestAnswers,
] as const;

export type HhResponseMutationCommandId = (typeof HH_RESPONSE_MUTATION_COMMAND_IDS)[number];

export type VirtualMutationPlan = {
  virtualMutationPlanId: string;
  sessionId: string;
  vacancyId: string;
  intendedMutation: HhResponseMutationCommandId;
  supportingEvidenceRefs: string[];
  requiredCapabilities: CapabilityFlagName[];
  postClickEvidenceExpectations: string[];
  createdAt: string;
};

export type VirtualMutationPlanValidation = {
  valid: boolean;
  reasonCode: string;
  missingEvidenceRefs: string[];
  missingCapabilities: CapabilityFlagName[];
};

export function validateVirtualMutationPlan(plan: VirtualMutationPlan): VirtualMutationPlanValidation {
  const missingEvidenceRefs = plan.supportingEvidenceRefs.length === 0 ? ["supportingEvidenceRefs"] : [];
  const missingCapabilities = plan.requiredCapabilities.length === 0 ? (["cap.response_submit.enabled"] as CapabilityFlagName[]) : [];
  const hasExpectedEvidence = plan.postClickEvidenceExpectations.length > 0;
  return {
    valid: missingEvidenceRefs.length === 0 && missingCapabilities.length === 0 && hasExpectedEvidence,
    reasonCode: hasExpectedEvidence ? "virtual_mutation_plan_checked" : "missing_post_click_evidence_expectations",
    missingEvidenceRefs,
    missingCapabilities,
  };
}
