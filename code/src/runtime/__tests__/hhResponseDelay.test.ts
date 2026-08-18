import { describe, expect, it } from "vitest";
import { computeHhResponseDelay } from "../hh-response-pacing/computeHhResponseDelay";
import type { HhResponseSubmissionHistory } from "../hh-response-pacing/HhResponseSubmissionHistory";

const ATTEMPT_AT = "2026-07-16T04:00:00.000Z";
const history: HhResponseSubmissionHistory = {
  source: "response_ledger",
  records: [{
    responseLedgerRecordId: "response_1",
    sessionId: "session_1",
    vacancyId: "vacancy_1",
    effectiveAt: ATTEMPT_AT,
    confirmed: true,
    conservativeAmbiguityCount: false,
  }],
};

describe("HH response delay", () => {
  it("allows an exact zero-second pause", () => {
    expect(computeHhResponseDelay({ history, nowIso: ATTEMPT_AT, delayRangeSeconds: { min: 0, max: 0 } })).toEqual({
      allowed: true,
      delaySeconds: 0,
      lastAttemptAt: ATTEMPT_AT,
      nextEligibleAt: ATTEMPT_AT,
    });
  });

  it("does not resample the configured range on every safety recheck", () => {
    const input = { history, nowIso: "2026-07-16T04:00:10.000Z", delayRangeSeconds: { min: 30, max: 90 } };
    expect(computeHhResponseDelay(input)).toEqual(computeHhResponseDelay(input));
  });
});
