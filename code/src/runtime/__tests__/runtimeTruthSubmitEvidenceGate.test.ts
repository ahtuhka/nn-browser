import { describe, expect, it } from "vitest";
import { buildRuntimeTruthProjection } from "../truth/buildRuntimeTruthProjection";
import { buildHhResponseSubmissionHistory, checkHhResponseDailyLimit } from "../hh-response-pacing";
import { createInitialRuntimeState } from "../state/RuntimeState";
import type { ResponseGateRecord } from "../response-safety/ResponseGateRecord";
import type { ResponseLedgerRecord } from "../ledgers/ResponseLedgerRecord";

const checkedAt = "2026-01-01T00:00:00.000Z";

describe("RuntimeTruth submit evidence counters", () => {
  it("does not report an unproven send but conservatively charges it to the rolling limit", () => {
    const state = {
      ...createInitialRuntimeState("session_truth_submit_gate", checkedAt),
      responseLedger: {
        sessionId: "session_truth_submit_gate",
        records: [sentRecord("gate_missing_submit_evidence")],
      },
    };

    const truth = buildRuntimeTruthProjection(state, checkedAt);

    expect(truth.responses.sentAutomaticTotal).toBe(0);
    expect(truth.ledgers.sessionSentCount).toBe(0);
    expect(truth.ledgers.rolling24hSentCount).toBe(1);
    expect(truth.counters.responsesSentRolling24h).toBe(1);
  });

  it("counts sent records with a matching passed submit-evidence gate", () => {
    const state = {
      ...createInitialRuntimeState("session_truth_submit_gate", checkedAt),
      responseLedger: {
        sessionId: "session_truth_submit_gate",
        records: [sentRecord("gate_with_submit_evidence")],
      },
      responseSafetyLedger: {
        ...createInitialRuntimeState("session_truth_submit_gate", checkedAt).responseSafetyLedger,
        responseGateRecords: [passedGate("gate_with_submit_evidence")],
      },
    };

    const truth = buildRuntimeTruthProjection(state, checkedAt);

    expect(truth.responses.sentAutomaticTotal).toBe(1);
    expect(truth.ledgers.sessionSentCount).toBe(1);
    expect(truth.ledgers.rolling24hSentCount).toBe(1);
    expect(truth.counters.responsesSentRolling24h).toBe(1);
  });

  it("uses the inclusive preceding 24 hours and conservatively counts invalid timestamps", () => {
    const projectionGeneratedAt = "2026-01-02T00:00:00.000Z";
    const sentRecords = [
      sentRecord("lower_boundary", "2026-01-01T00:00:00.000Z"),
      sentRecord("upper_boundary", projectionGeneratedAt),
      sentRecord("before_window", "2025-12-31T23:59:59.999Z"),
      sentRecord("after_projection", "2026-01-02T00:00:00.001Z"),
      { ...sentRecord("recorded_at_fallback"), submittedAt: undefined, recordedAt: "2026-01-01T12:00:00.000Z" },
      { ...sentRecord("submitted_at_wins", "2025-12-31T23:59:59.999Z"), recordedAt: "2026-01-01T12:00:00.000Z" },
      sentRecord("invalid_sent_time", "not-a-timestamp"),
    ];
    const ambiguityRecords = [
      { ...responseRecord("session_truth_submit_gate", "ambiguity_inside", "ambiguous_after_click", "submit_uncertain", true), recordedAt: "2026-01-01T12:00:00.000Z", submittedAt: "2025-12-31T00:00:00.000Z" },
      { ...responseRecord("session_truth_submit_gate", "ambiguity_outside", "ambiguous_after_click", "submit_uncertain", true), recordedAt: "2025-12-31T23:59:59.999Z", submittedAt: projectionGeneratedAt },
      { ...responseRecord("session_truth_submit_gate", "ambiguity_invalid", "ambiguous_after_click", "submit_uncertain", true), recordedAt: "not-a-timestamp" },
    ];
    const state = {
      ...createInitialRuntimeState("session_truth_submit_gate", checkedAt),
      responseLedger: {
        sessionId: "session_truth_submit_gate",
        records: [...sentRecords, ...ambiguityRecords],
      },
      responseSafetyLedger: {
        ...createInitialRuntimeState("session_truth_submit_gate", checkedAt).responseSafetyLedger,
        responseGateRecords: sentRecords.map((record) => passedGate(record.responseGateRecordId!)),
      },
    };

    const truth = buildRuntimeTruthProjection(state, projectionGeneratedAt);
    const enforcement = checkHhResponseDailyLimit(buildHhResponseSubmissionHistory(state), projectionGeneratedAt, 6);

    expect(truth.ledgers.rolling24hSentCount).toBe(6);
    expect(truth.counters.responsesSentRolling24h).toBe(6);
    expect(enforcement.used).toBe(truth.ledgers.rolling24hSentCount);
    expect(enforcement.allowed).toBe(false);
    expect(enforcement.nextEligibleAt).toBe("2026-01-02T00:00:00.001Z");
  });

  it("counts canonical already-applied and before/after-submit error outcomes", () => {
    const sessionId = "session_truth_response_outcomes";
    const state = {
      ...createInitialRuntimeState(sessionId, checkedAt),
      responseLedger: {
        sessionId,
        records: [
          responseRecord(sessionId, "already_by_outcome", "already_applied", "already_applied_preclick"),
          responseRecord(sessionId, "already_by_reason", "blocked_by_safety", "already_applied_preclick"),
          responseRecord(sessionId, "before_submit", "local_error_before_submit", "response_surface_unknown"),
          responseRecord(sessionId, "after_submit", "local_error_after_submit", "submit_error", true),
          responseRecord(sessionId, "ambiguous_submit", "ambiguous_after_click", "submit_uncertain", true),
        ],
      },
      hhVacancyTerminals: [
        terminalRecord(sessionId, "already_terminal_only", "already_applied", "already_applied_preclick"),
        terminalRecord(sessionId, "already_by_outcome", "already_applied", "already_applied_preclick"),
        terminalRecord(sessionId, "before_terminal_only", "local_error_before_submit", "vacancy_unavailable"),
        terminalRecord(sessionId, "after_terminal_only", "local_error_after_submit", "submit_error"),
      ],
    };

    const truth = buildRuntimeTruthProjection(state, checkedAt);

    expect(truth.responses.alreadyApplied).toBe(3);
    expect(truth.responses.localErrorBeforeSubmit).toBe(2);
    expect(truth.responses.localErrorAfterSubmit).toBe(3);
  });
});

function responseRecord(
  sessionId: string,
  vacancyId: string,
  outcome: ResponseLedgerRecord["outcome"],
  reasonCode: ResponseLedgerRecord["reasonCode"],
  conservativeAmbiguityCount = false,
): ResponseLedgerRecord {
  return {
    responseLedgerRecordId: `response_ledger_${vacancyId}`,
    sessionId,
    vacancyId,
    outcome,
    recordedAt: checkedAt,
    countsTowardRolling24h: false,
    conservativeAmbiguityCount,
    evidenceRefs: [],
    reasonCode,
  };
}

function terminalRecord(
  sessionId: string,
  vacancyId: string,
  terminalKind: "already_applied" | "local_error_before_submit" | "local_error_after_submit",
  reasonCode: string,
) {
  return {
    terminalRecordId: `terminal_${vacancyId}`,
    sessionId,
    vacancyId,
    terminalKind,
    reasonCode,
    recordedAt: checkedAt,
    evidenceRefs: [],
  };
}

function sentRecord(responseGateRecordId: string, submittedAt = checkedAt): ResponseLedgerRecord {
  return {
    responseLedgerRecordId: `response_ledger_${responseGateRecordId}`,
    sessionId: "session_truth_submit_gate",
    vacancyId: "vacancy_1",
    outcome: "sent_confirmed",
    submittedAt,
    recordedAt: checkedAt,
    countsTowardRolling24h: true,
    conservativeAmbiguityCount: false,
    evidenceRefs: ["adapter:sent_confirmed"],
    reasonCode: "sent_clean",
    responseGateRecordId,
    submitEvidenceRecordId: "submit_evidence_passed",
  };
}

function passedGate(responseGateRecordId: string): ResponseGateRecord {
  return {
    responseGateRecordId,
    sessionId: "session_truth_submit_gate",
    vacancyId: "vacancy_1",
    gateScope: "final_submit",
    checkedAt,
    allowed: true,
    gateDecisions: [],
    finalReasonCode: "response_submit_ready",
    submitEvidenceGateRecord: {
      submitEvidenceGateRecordId: "submit_evidence_gate_passed",
      sessionId: "session_truth_submit_gate",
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
