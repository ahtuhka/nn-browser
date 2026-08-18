import type { HhResponseMatrix } from "../../adapters/hh/contracts/HhResponseMatrix";
import type { SubmitControlGateRecord } from "../response-safety/SubmitControlGateRecord";

export function buildHhSubmitControlEvidence(input: {
  sessionId: string;
  vacancyId: string;
  checkedAt: string;
  matrix?: HhResponseMatrix;
  standardWarningHandling?: SubmitControlGateRecord["standardWarningHandling"];
}): SubmitControlGateRecord {
  const control = input.matrix?.observation.finalSubmitControl;
  const warning = input.standardWarningHandling ?? (input.matrix?.observation.standardWarningPresent ? "unknown" : "absent");
  const bound = input.matrix?.observation.vacancyId === input.vacancyId;
  const finalTarget = Boolean(control?.scoped && control.isFinalSubmitTarget);
  const passed = Boolean(control?.present && control.enabled && finalTarget && bound && warning !== "blocked" && warning !== "unknown");
  return {
    submitControlGateRecordId: `hh_submit_control_gate_${input.sessionId}_${input.vacancyId}_${Date.parse(input.checkedAt) || 0}`,
    sessionId: input.sessionId, vacancyId: input.vacancyId, checkedAt: input.checkedAt,
    scopedControlId: control?.selector ?? "missing",
    responseFormSnapshotRef: input.matrix?.observation.responseFormSnapshotRef ?? undefined,
    controlEvidenceRefs: input.matrix?.observation.evidenceRefs ?? [],
    visible: Boolean(control?.present), enabled: Boolean(control?.enabled), finalTarget,
    currentVacancyBinding: bound, standardWarningHandling: warning,
    passed,
    reasonCodes: passed ? [] : [!control?.present ? "submit_control_missing" : !control.scoped ? "submit_control_not_scoped" : !control.enabled ? "submit_disabled" : !bound ? "submit_control_vacancy_mismatch" : "standard_warning_not_resolved"],
  };
}
