import type { NativeTestAutomationPolicyMode } from "../../domain/settings/NativeTestAutomationPolicy";
import type { HhNativeTestFillObservation } from "../../adapters/hh/page-recognition/response-fill/fillHhNativeTestAnswers";
import type { HhNativeTestObservation } from "../../adapters/hh/page-recognition/response-fill/readHhNativeTest";
import type { NativeTestGateRecord } from "../response-safety/NativeTestGateRecord";

export function buildHhNativeTestEvidence(input: {
  sessionId: string;
  vacancyId: string;
  checkedAt: string;
  policyMode: NativeTestAutomationPolicyMode;
  observation?: HhNativeTestObservation;
  fillObservation?: HhNativeTestFillObservation;
  parserOutcome?: NativeTestGateRecord["parserOutcome"];
}): NativeTestGateRecord {
  const read = input.observation;
  const absent = read?.support === "absent";
  const fill = input.fillObservation;
  const requiredFields = read?.questions.filter((question) => question.required !== false).map((question) => question.fieldId) ?? [];
  const complete = Boolean(fill && fill.status === "verified" && fill.attemptedFields.length === fill.verifiedFields.length && requiredFields.every((field) => fill.verifiedFields.includes(field)));
  const passed = Boolean(absent || (read?.support === "supported" && input.policyMode === "answer_supported_tests" && complete && (input.parserOutcome ?? "accepted") === "accepted"));
  return {
    nativeTestGateRecordId: `hh_native_test_gate_${input.sessionId}_${input.vacancyId}_${Date.parse(input.checkedAt) || 0}`,
    sessionId: input.sessionId, vacancyId: input.vacancyId, checkedAt: input.checkedAt,
    scopedFormSnapshotId: read?.responseFormSnapshotId ?? "missing",
    symbolTableCompleteness: absent ? "not_applicable" : read?.support === "supported" ? "complete" : "incomplete",
    parserOutcome: absent ? "not_applicable" : input.parserOutcome ?? (fill ? "accepted" : "unrecognized"),
    attemptedFields: fill?.attemptedFields ?? [],
    verifiedFields: fill?.verifiedFields ?? [],
    linkedFreeTextHandling: absent || fill?.linkedFreeTextVerified === null ? "not_applicable" : fill?.linkedFreeTextVerified ? "verified" : "missing",
    passed,
    reasonCodes: passed ? [] : [!read ? "native_test_evidence_missing" : read.support === "unsupported" ? "native_test_unsupported" : input.policyMode === "disabled" ? "native_test_disabled" : fill?.diagnostics[0] ?? "native_test_answer_unapplied"],
    evidenceRefs: [...(read?.evidenceRefs ?? []), ...(fill?.evidenceRefs ?? [])],
  };
}
