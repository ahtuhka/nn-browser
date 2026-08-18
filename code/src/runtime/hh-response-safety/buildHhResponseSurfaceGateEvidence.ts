import type { HhResponseMatrix } from "../../adapters/hh/contracts/HhResponseMatrix";
import type { ResponseSurfaceGateRecord, ResponseSurfacePhase } from "../response-safety/ResponseSurfaceGateRecord";

const PASS = new Set(["pre_submit_modal", "required_letter_pre_submit", "optional_collapsed_letter", "resume_selector_open"]);

export function buildHhResponseSurfaceGateEvidence(input: {
  sessionId: string;
  vacancyId: string;
  checkedAt: string;
  matrix?: HhResponseMatrix;
}): ResponseSurfaceGateRecord {
  const phase = input.matrix?.observation.phase ?? "unknown";
  const passed = Boolean(input.matrix && input.matrix.observation.vacancyId === input.vacancyId && input.matrix.observation.scopeKind === "pre_submit_form" && PASS.has(phase));
  return {
    responseSurfaceGateRecordId: `hh_response_surface_gate_${input.sessionId}_${input.vacancyId}_${Date.parse(input.checkedAt) || 0}`,
    sessionId: input.sessionId, vacancyId: input.vacancyId, checkedAt: input.checkedAt,
    observedSurfaceType: phase,
    formRoot: input.matrix?.observation.scopeKind === "pre_submit_form" ? "scoped_hh_response_form" : undefined,
    responsePathEvidenceRefs: input.matrix?.observation.evidenceRefs ?? [],
    responseSurfacePhase: corePhase(phase), classification: classification(phase),
    passed,
    reasonCodes: passed ? [] : [input.matrix ? input.matrix.observation.vacancyId === input.vacancyId ? "response_surface_not_pre_submit_safe" : "response_surface_vacancy_mismatch" : "response_surface_evidence_missing"],
  };
}

function corePhase(phase: string): ResponseSurfacePhase {
  if (phase === "optional_collapsed_letter") return phase;
  if (phase === "post_submit_followup_letter") return phase;
  if (phase === "direct_submit_confirmation") return "already_applied_or_chat";
  if (phase === "no_usable_resume" || phase === "zero_resume_wizard") return "no_usable_resume";
  if (phase === "explicit_submit_error" || phase === "standard_relocation_warning") return "blocker";
  return PASS.has(phase) ? "pre_submit_modal" : "unknown";
}

function classification(phase: string): ResponseSurfaceGateRecord["classification"] {
  if (phase === "required_letter_pre_submit") return "required_cover_letter";
  if (phase === "optional_collapsed_letter") return "optional_collapsed_letter";
  if (phase === "post_submit_followup_letter") return "follow_up_letter";
  if (phase === "direct_submit_confirmation") return "immediate_confirmation";
  if (phase === "no_usable_resume" || phase === "zero_resume_wizard") return "no_resume";
  if (phase === "explicit_submit_error" || phase === "standard_relocation_warning") return "blocker";
  if (phase === "pre_submit_modal" || phase === "resume_selector_open") return "optional_cover_letter";
  return "unknown";
}
