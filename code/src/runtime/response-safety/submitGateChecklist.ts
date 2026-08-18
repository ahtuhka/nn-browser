import type { RuntimeState } from "../state/RuntimeState";
import type { VirtualMutationPlan } from "./VirtualMutationPlan";
import type { PolicyGuardDecision } from "../contracts/PolicyGuardDecision";
import { allowGuard, denyGuard, parkGuard } from "../contracts/PolicyGuardDecision";
import { isResponseSubmitCapabilityReady, responseSubmitCapabilityEvidenceRefs } from "../capability/responseSubmitCapability";
import { validateVirtualMutationPlan } from "./VirtualMutationPlan";
import type { HhPacingEvidence } from "../hh-response-pacing";
import type { ResponsePreflightGateRecord } from "./ResponsePreflightGateRecord";
import type { ResponseSurfaceGateRecord } from "./ResponseSurfaceGateRecord";
import type { ResumeResolutionGateRecord } from "./ResumeResolutionGateRecord";
import type { CoverLetterGateRecord } from "./CoverLetterGateRecord";
import type { NativeTestGateRecord } from "./NativeTestGateRecord";
import type { SubmitControlGateRecord } from "./SubmitControlGateRecord";
import { HH_COMMAND_IDS } from "../../adapters/hh/contracts/hhCommandIds";
import { responseSubmitStartFacts } from "../capability/responseSubmitCapability";

export type ResponseSafetyGateEvidence = {
  responsePreflightGateRecord?: ResponsePreflightGateRecord;
  responseSurfaceGateRecord?: ResponseSurfaceGateRecord;
  resumeResolutionGateRecord?: ResumeResolutionGateRecord;
  coverLetterGateRecord?: CoverLetterGateRecord;
  nativeTestGateRecord?: NativeTestGateRecord;
  submitControlGateRecord?: SubmitControlGateRecord;
};

export type SubmitGateChecklistInput = {
  state: RuntimeState;
  plan?: VirtualMutationPlan;
  checkedAt: string;
  scope?: "response_flow_preflight" | "final_submit";
  pacingEvidence?: HhPacingEvidence;
  evidence?: ResponseSafetyGateEvidence;
};

export function runSubmitGateChecklist(input: SubmitGateChecklistInput): PolicyGuardDecision[] {
  const { state, plan, checkedAt } = input;
  const vacancyId = plan?.vacancyId ?? state.currentVacancy?.vacancyId;
  const decisions: PolicyGuardDecision[] = [];
  const startFacts = responseSubmitStartFacts(state);

  decisions.push(
    startFacts.fullResponseMode
      ? allowGuard("mode_gate", checkedAt)
      : denyGuard("mode_gate", "mode_not_collect_plus_process_plus_respond", checkedAt),
  );
  decisions.push(
    startFacts.aiConsentAccepted
      ? allowGuard("ai_consent_gate", checkedAt)
      : denyGuard("ai_consent_gate", "external_ai_consent_missing", checkedAt),
  );
  decisions.push(
    isResponseSubmitCapabilityReady(state)
      ? allowGuard("response_submit_capability_gate", checkedAt, responseSubmitCapabilityEvidenceRefs(state))
      : denyGuard("response_submit_capability_gate", "cap_response_submit_not_enabled", checkedAt),
  );
  decisions.push(
    state.stage1?.route === "ROUTE_GOOD" || state.stage1?.route === "ROUTE_MEH" && state.routeResponsePolicy === "respond_good_and_meh"
      ? allowGuard("route_eligibility_gate", checkedAt)
      : denyGuard("route_eligibility_gate", "route_not_eligible", checkedAt),
  );
  decisions.push(
    typeof state.coverLetterText === "string" && state.coverLetterText.trim().length > 0
      ? allowGuard("cover_letter_gate", checkedAt)
      : denyGuard("cover_letter_gate", "final_cover_letter_missing", checkedAt),
  );
  decisions.push(
    state.currentVacancy?.vacancyId
      ? allowGuard("fresh_vacancy_context_gate", checkedAt)
      : denyGuard("fresh_vacancy_context_gate", "fresh_vacancy_context_missing", checkedAt),
  );

  if (!plan) {
    decisions.push(denyGuard("virtual_mutation_plan_gate", "virtual_mutation_plan_missing", checkedAt));
  } else {
    const validation = validateVirtualMutationPlan(plan);
    decisions.push(
      validation.valid
        ? allowGuard("virtual_mutation_plan_gate", checkedAt, plan.supportingEvidenceRefs)
        : denyGuard("virtual_mutation_plan_gate", validation.reasonCode, checkedAt, plan.supportingEvidenceRefs),
    );
    decisions.push(
      plan.sessionId === state.sessionId &&
      plan.vacancyId === state.currentVacancy?.vacancyId &&
      plan.intendedMutation === HH_COMMAND_IDS.submitResponseAttempt &&
      plan.requiredCapabilities.includes("cap.response_submit.enabled")
        ? allowGuard("virtual_mutation_plan_binding_gate", checkedAt, plan.supportingEvidenceRefs)
        : denyGuard("virtual_mutation_plan_binding_gate", "virtual_mutation_plan_binding_mismatch", checkedAt, plan.supportingEvidenceRefs),
    );
  }
  if (input.pacingEvidence) {
    decisions.push(input.pacingEvidence.decision === "allow"
      ? allowGuard("response_pacing_gate", checkedAt, [...input.pacingEvidence.evidenceRefs])
      : parkGuard("response_pacing_gate", input.pacingEvidence.reasonCode, checkedAt, [...input.pacingEvidence.evidenceRefs]));
  } else decisions.push(denyGuard("response_pacing_gate", "response_pacing_evidence_missing", checkedAt));
  const requiresFinalSubmitEvidence = input.scope !== "response_flow_preflight";
  for (const [guardName, record] of Object.entries({
    response_preflight_evidence_gate: input.evidence?.responsePreflightGateRecord,
    response_surface_evidence_gate: input.evidence?.responseSurfaceGateRecord,
    resume_resolution_evidence_gate: input.evidence?.resumeResolutionGateRecord,
    cover_letter_evidence_gate: input.evidence?.coverLetterGateRecord,
    native_test_evidence_gate: input.evidence?.nativeTestGateRecord,
    submit_control_evidence_gate: input.evidence?.submitControlGateRecord,
  })) {
    if (!requiresFinalSubmitEvidence && guardName !== "response_preflight_evidence_gate") continue;
    const refs = record && "evidenceRefs" in record ? record.evidenceRefs : [];
    const bound = record?.sessionId === state.sessionId && record?.vacancyId === vacancyId && Number.isFinite(Date.parse(record.checkedAt)) && Date.parse(record.checkedAt) <= Date.parse(checkedAt);
    decisions.push(record?.passed && bound
      ? allowGuard(guardName, checkedAt, refs)
      : denyGuard(guardName, record ? bound ? record.reasonCodes[0] ?? `${guardName}_failed` : `${guardName}_binding_mismatch` : `${guardName}_missing`, checkedAt, refs));
  }

  return decisions;
}
