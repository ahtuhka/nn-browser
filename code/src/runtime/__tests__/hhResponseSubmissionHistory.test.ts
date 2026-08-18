import { describe, expect, it } from "vitest";
import { buildHhResponseSubmissionHistory } from "../hh-response-pacing";
import { buildSentConfirmedResponseLedgerRecord } from "../ledgers/ResponseLedger";
import type { ResponseGateRecord } from "../response-safety/ResponseGateRecord";
import { createInitialRuntimeState } from "../state/RuntimeState";

const checkedAt = "2026-01-01T00:00:00.000Z";

describe("buildHhResponseSubmissionHistory", () => {
  it("keeps sent records without passed submit evidence conservative but not confirmed", () => {
    const base = createInitialRuntimeState("session_history_guard", checkedAt);
    const state = {
      ...base,
      responseLedger: {
        ...base.responseLedger,
        records: [{
          ...buildSentConfirmedResponseLedgerRecord({
            sessionId: base.sessionId,
            vacancyId: "vacancy_1",
            recordedAt: checkedAt,
            evidenceRefs: ["adapter:sent_confirmed"],
          }),
          responseGateRecordId: "gate_without_submit_evidence",
        }],
      },
    };

    expect(buildHhResponseSubmissionHistory(state).records[0]).toMatchObject({
      confirmed: false,
      conservativeAmbiguityCount: true,
    });
  });

  it("marks sent records with passed submit evidence as confirmed", () => {
    const base = createInitialRuntimeState("session_history_guard", checkedAt);
    const state = {
      ...base,
      responseLedger: {
        ...base.responseLedger,
        records: [{
          ...buildSentConfirmedResponseLedgerRecord({
            sessionId: base.sessionId,
            vacancyId: "vacancy_1",
            recordedAt: checkedAt,
            evidenceRefs: ["submit_evidence_passed"],
          }),
          responseGateRecordId: "gate_with_submit_evidence",
        }],
      },
      responseSafetyLedger: {
        ...base.responseSafetyLedger,
        responseGateRecords: [passedGate(base.sessionId, "gate_with_submit_evidence")],
      },
    };

    expect(buildHhResponseSubmissionHistory(state).records[0]).toMatchObject({
      confirmed: true,
      conservativeAmbiguityCount: false,
    });
  });

  it("merges prior sessions by record id and lets the current ledger win", () => {
    const base = createInitialRuntimeState("session_history_guard", checkedAt);
    const current = {
      ...buildSentConfirmedResponseLedgerRecord({
        sessionId: base.sessionId,
        vacancyId: "vacancy_1",
        recordedAt: checkedAt,
        evidenceRefs: ["submit_evidence_passed"],
      }),
      responseGateRecordId: "gate_with_submit_evidence",
    };
    const state = {
      ...base,
      responseLedger: { ...base.responseLedger, records: [current] },
      responseSafetyLedger: {
        ...base.responseSafetyLedger,
        responseGateRecords: [passedGate(base.sessionId, "gate_with_submit_evidence")],
      },
      responseSubmissionHistory: {
        source: "response_ledger" as const,
        records: [{
          responseLedgerRecordId: "prior_session_record",
          sessionId: "prior_session",
          vacancyId: "prior_vacancy",
          effectiveAt: "2025-12-31T23:00:00.000Z",
          confirmed: true,
          conservativeAmbiguityCount: false,
        }, {
          responseLedgerRecordId: current.responseLedgerRecordId,
          sessionId: base.sessionId,
          vacancyId: "vacancy_1",
          effectiveAt: "2025-12-01T00:00:00.000Z",
          confirmed: false,
          conservativeAmbiguityCount: true,
        }],
      },
    };

    const records = buildHhResponseSubmissionHistory(state).records;

    expect(records).toHaveLength(2);
    expect(records.find((record) => record.responseLedgerRecordId === "prior_session_record")).toBeDefined();
    expect(records.find((record) => record.responseLedgerRecordId === current.responseLedgerRecordId)).toMatchObject({
      effectiveAt: checkedAt,
      confirmed: true,
      conservativeAmbiguityCount: false,
    });
  });
});

function passedGate(sessionId: string, responseGateRecordId: string): ResponseGateRecord {
  return {
    responseGateRecordId,
    sessionId,
    vacancyId: "vacancy_1",
    gateScope: "final_submit",
    checkedAt,
    allowed: true,
    gateDecisions: [],
    finalReasonCode: "response_submit_ready",
    submitEvidenceGateRecord: {
      submitEvidenceGateRecordId: "submit_evidence_gate_passed",
      sessionId,
      vacancyId: "vacancy_1",
      checkedAt,
      clickPhase: "post_click_recheck",
      clickConfidence: "known",
      confirmationRecheckEvidenceRefs: ["submit_evidence_passed"],
      evidenceKind: "direct_confirmation",
      alreadyAppliedAfterClickEvidenceRefs: [],
      passed: true,
      reasonCodes: [],
    },
  };
}
