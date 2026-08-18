import { createInitialRuntimeState } from "../../src/runtime/state/RuntimeState";
import { buildSentConfirmedResponseLedgerRecord, buildAmbiguousAfterClickResponseLedgerRecord, appendResponseLedgerRecord } from "../../src/runtime/ledgers/ResponseLedger";
import { buildHhPacingEvidence, buildHhResponseSubmissionHistory } from "../../src/runtime/hh-response-pacing";
import { decideSubmitAuthorization } from "../../src/runtime/response-safety/decideSubmitAuthorization";

const now = "2026-06-07T12:00:00.000Z";
let state = createInitialRuntimeState("session_pacing", now);
state = { ...state, responseLedger: appendResponseLedgerRecord(state.responseLedger, buildSentConfirmedResponseLedgerRecord({ sessionId: state.sessionId, vacancyId: "1", recordedAt: "2026-06-07T11:58:00.000Z", evidenceRefs: ["sent:1"] })) };
state = { ...state, responseLedger: appendResponseLedgerRecord(state.responseLedger, buildAmbiguousAfterClickResponseLedgerRecord({ sessionId: state.sessionId, vacancyId: "2", recordedAt: "2026-06-06T13:00:00.000Z", evidenceRefs: ["ambiguous:2"] })) };
const history = buildHhResponseSubmissionHistory(state);
const delay = buildHhPacingEvidence({ history, sessionId: state.sessionId, checkedAt: now, sessionLimit: 50, rolling24hLimit: 50, responsePacingPolicy: { responsePacingPolicyId: "p", delayRangeSeconds: { min: 180, max: 180 } }, randomUnit: 0 });
const rolling = buildHhPacingEvidence({ history, sessionId: state.sessionId, checkedAt: now, sessionLimit: 50, rolling24hLimit: 2, randomUnit: 0 });
const session = buildHhPacingEvidence({ history, sessionId: state.sessionId, checkedAt: now, sessionLimit: 2, rolling24hLimit: 50, randomUnit: 0 });
const schedule = buildHhPacingEvidence({ history: { source: "response_ledger", records: [] }, sessionId: state.sessionId, checkedAt: now, schedulePolicy: { schedulePolicyId: "s", windowStartLocalTime: "20:00", windowEndLocalTime: "06:00", timezone: "UTC" }, randomUnit: 0 });
const gate = decideSubmitAuthorization(state, now, undefined, rolling);
const report = {
  historySource: history.source,
  conservativeCounted: history.records.length,
  delayReason: delay.reasonCode,
  rollingReason: rolling.reasonCode,
  sessionReason: session.reasonCode,
  overnightScheduleReason: schedule.reasonCode,
  gatePacingDecision: gate.gateDecisions.find((decision) => decision.guardName === "response_pacing_gate")?.decision,
};
console.log(JSON.stringify(report, null, 2));
if (
  report.historySource !== "response_ledger" ||
  report.conservativeCounted !== 2 ||
  report.delayReason !== "pacing_delay" ||
  report.rollingReason !== "rolling_24h_limit" ||
  report.sessionReason !== "session_limit" ||
  report.overnightScheduleReason !== "schedule_wait" ||
  report.gatePacingDecision !== "park"
) process.exitCode = 1;
