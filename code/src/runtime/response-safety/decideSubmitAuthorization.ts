import type { RuntimeState } from "../state/RuntimeState";
import type { ResponseGateRecord } from "./ResponseGateRecord";
import type { VirtualMutationPlan } from "./VirtualMutationPlan";
import { runSubmitGateChecklist, type ResponseSafetyGateEvidence } from "./submitGateChecklist";
import type { HhPacingEvidence } from "../hh-response-pacing";

export function decideSubmitAuthorization(state: RuntimeState, checkedAt: string, plan?: VirtualMutationPlan, pacingEvidence?: HhPacingEvidence, evidence?: ResponseSafetyGateEvidence, scope: "response_flow_preflight" | "final_submit" = "final_submit"): ResponseGateRecord {
  const gateDecisions = runSubmitGateChecklist({ state, plan, checkedAt, pacingEvidence, evidence, scope });
  const denied = gateDecisions.find((decision) => decision.decision !== "allow");
  const vacancyId = plan?.vacancyId ?? state.currentVacancy?.vacancyId ?? "unknown_vacancy";
  return {
    responseGateRecordId: `gate_${state.sessionId}_${gateDecisions.length}_${Date.parse(checkedAt) || 0}`,
    sessionId: state.sessionId,
    vacancyId,
    gateScope: scope,
    checkedAt,
    allowed: !denied,
    gateDecisions,
    virtualMutationPlanId: plan?.virtualMutationPlanId,
    pacingEvidence,
    ...evidence,
    finalReasonCode: denied?.reasonCode ?? "response_submit_authorized",
  };
}
