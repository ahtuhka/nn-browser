import { parseHTML } from "linkedom";
import type { HhSubmitExecutionAuthorization } from "../../src/adapters/hh/contracts/HhCommandPayload";
import type { HhSubmitResponseAttemptCommand } from "../../src/adapters/hh/contracts/hhCommands";
import { confirmHhPostClickEvidence } from "../../src/adapters/hh/page-recognition/submit/confirmHhPostClickEvidence";
import { submitHhResponseAttempt } from "../../src/adapters/hh/page-recognition/submit/submitHhResponseAttempt";
import { classifyHhSubmitEvidence } from "../../src/adapters/hh/submit/classifyHhSubmitEvidence";
import { responseFormSnapshotRef } from "../../src/adapters/hh/page-recognition/response/readHhResponseMatrix";
import { buildHhSubmitExecutionAuthorization } from "../../src/runtime/hh-response-safety";
import { decideSubmitEvidencePolicy } from "../../src/runtime/response-safety/SubmitEvidencePolicy";
import type { ResponseGateRecord } from "../../src/runtime/response-safety/ResponseGateRecord";
import { createInitialRuntimeState } from "../../src/runtime/state/RuntimeState";

const at = "2026-01-01T00:00:00.000Z";
const vacancyId = "42";
const canonicalUrl = `https://hh.ru/vacancy/${vacancyId}`;
const gate = { responseGateRecordId: "gate_42", sessionId: "layer28", vacancyId, checkedAt: at, allowed: true, gateDecisions: [], finalReasonCode: "response_submit_authorized" } as ResponseGateRecord;
const defaultAuthorization = buildHhSubmitExecutionAuthorization({ ...createInitialRuntimeState("layer28", at), currentVacancy: { vacancyId, sourceId: "source", url: canonicalUrl, title: "Role", descriptionText: "Description", observedAt: at } }, gate, at);
const document = parseHTML(`<link rel="canonical" href="${canonicalUrl}"><main><h1 data-qa="vacancy-title">Role</h1></main><div data-qa="modal-overlay"><form id="RESPONSE_MODAL_FORM_ID"><button type="submit" data-qa="vacancy-response-submit-popup">Submit</button></form></div>`).document;
const snapshotRef = responseFormSnapshotRef(document.querySelector("form"), vacancyId)!;
const authorization: HhSubmitExecutionAuthorization = {
  authority: "capital_runtime", decision: "allow", authorizationId: "contract_fixture_authorization", sessionId: "layer28", vacancyId, canonicalUrl,
  responseGateRecordId: gate.responseGateRecordId, responseFormSnapshotRef: snapshotRef, capabilityFlag: "cap.response_submit.enabled",
  requiredRedGateIds: ["contract_fixture_response_gate"], passedRedGateIds: ["contract_fixture_response_gate"],
  browserEvidenceRefs: ["contract_fixture_browser"], liveSmokeEvidenceRefs: ["contract_fixture_live"], manualAccountEvidenceRefs: ["contract_fixture_manual"],
  issuedAt: at, reasonCodes: [],
};
const command = (auth: HhSubmitExecutionAuthorization): HhSubmitResponseAttemptCommand => ({
  commandId: "hh.submit_response_attempt", operationId: "submit_42", sessionId: "layer28", correlationId: "layer28:42",
  vacancyId, canonicalUrl, responseAttemptId: "attempt_42", responseGateRecordId: gate.responseGateRecordId,
  attemptNumber: 1, beforeSubmitSnapshotRef: snapshotRef, responseFormSnapshotRef: snapshotRef, authorization: auth,
});
let clicks = 0;
document.querySelector('[data-qa="vacancy-response-submit-popup"]')?.addEventListener("click", (event) => { clicks += 1; event.preventDefault(); });
const defaultDenied = submitHhResponseAttempt(document, command(defaultAuthorization), at);
const missingAuthorization = submitHhResponseAttempt(document, { ...command(authorization), authorization: undefined } as unknown as HhSubmitResponseAttemptCommand, at);
const issued = submitHhResponseAttempt(document, command(authorization), at);
const unresolved = classifyHhSubmitEvidence(issued, confirmHhPostClickEvidence(document, issued, "2026-01-01T00:00:10.000Z"));
const mismatch = submitHhResponseAttempt(parseHTML(`<link rel="canonical" href="https://hh.ru/vacancy/99"><form id="RESPONSE_MODAL_FORM_ID"><button data-qa="vacancy-response-submit-popup">Submit</button></form>`).document, command(authorization), at);
const report = {
  checkedInDefaultAuthorization: { decision: defaultAuthorization.decision, reasons: defaultAuthorization.reasonCodes },
  missingAuthorization: { clickStatus: missingAuthorization.clickStatus, diagnostics: missingAuthorization.diagnostics },
  controlledContractFixture: { clickStatus: issued.clickStatus, clickConfidence: issued.clickConfidence, clicks },
  unresolvedAfterClick: { evidenceKind: unresolved.evidenceKind, policy: decideSubmitEvidencePolicy(unresolved) },
  vacancyMismatch: { clickStatus: mismatch.clickStatus, diagnostics: mismatch.diagnostics },
};
console.log(JSON.stringify(report, null, 2));
if (
  defaultAuthorization.decision !== "deny" || defaultDenied.clickStatus !== "not_attempted" || missingAuthorization.clickStatus !== "not_attempted" ||
  issued.clickStatus !== "acknowledged" || issued.clickConfidence !== "known" || clicks !== 1 ||
  unresolved.evidenceKind !== "unresolved" || decideSubmitEvidencePolicy(unresolved).accepted ||
  mismatch.clickStatus !== "not_attempted" || !mismatch.diagnostics.includes("submit_authorization_missing_or_invalid")
) process.exitCode = 1;
