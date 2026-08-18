import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import { fillHhCoverLetter } from "../../src/adapters/hh/page-recognition/response-fill/fillHhCoverLetter";
import { readHhResponseMatrix } from "../../src/adapters/hh/page-recognition/response/readHhResponseMatrix";
import { inspectHhResponsePath } from "../../src/adapters/hh/response/inspectHhResponsePath";

const at = "2026-01-01T00:00:00.000Z";
const required = read("response-required-letter.html");
const optional = read("response-optional-collapsed-letter.html");
const followup = read("response-post-submit-followup.html", "42");
const unknown = read("response-unknown-unscoped.html");
const envelope = inspectHhResponsePath(document("response-required-letter.html"), { vacancyId: "42", observedAt: at });
const followupFill = await fillHhCoverLetter(document("response-post-submit-followup.html"), {
  commandId: "hh.fill_or_attach_cover_letter",
  operationId: "followup_letter_fill_smoke",
  sessionId: "hh_response_surface_smoke",
  correlationId: "hh_response_surface_smoke:42",
  vacancyId: "42",
  canonicalUrl: "https://hh.ru/vacancy/42",
  responseAttemptId: "attempt_followup_42",
  responseFormSnapshotId: "followup_form_42",
  virtualMutationPlanId: "vmp_followup_42",
  generatedFinalLetterId: "letter_followup_42",
  finalCoverLetterText: "Follow-up letter smoke text.",
});
const report = {
  required: required.observation.phase,
  requiredSubmitEnabled: required.observation.finalSubmitControl.enabled,
  optional: optional.observation.phase,
  followup: followup.observation.phase,
  followupIsNotFinalSubmit: followup.observation.followupSubmitControl.present && !followup.observation.finalSubmitControl.present,
  followupFill: followupFill.status,
  followupFillTarget: followupFill.target,
  unknown: unknown.observation.phase,
  unknownMutationAllowed: unknown.mutationAllowed,
  envelopeKind: envelope.observationKind,
};
console.log(JSON.stringify(report, null, 2));
if (
  report.required !== "required_letter_pre_submit" ||
  report.requiredSubmitEnabled ||
  report.optional !== "optional_collapsed_letter" ||
  report.followup !== "post_submit_followup_letter" ||
  !report.followupIsNotFinalSubmit ||
  report.followupFill !== "verified" ||
  report.followupFillTarget !== "followup" ||
  report.unknown !== "unknown" ||
  report.unknownMutationAllowed ||
  report.envelopeKind !== "response_matrix_observation"
) process.exitCode = 1;

function read(name: string, vacancyId = "42") {
  return readHhResponseMatrix(document(name), { vacancyId, observedAt: at });
}

function document(name: string): Document {
  return parseHTML(readFileSync(`fixtures/hh/dom/${name}`, "utf8")).document;
}
