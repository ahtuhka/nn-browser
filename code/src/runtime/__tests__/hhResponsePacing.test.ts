import { describe, expect, it, vi } from "vitest";
import { buildHhPacingEvidence } from "../hh-response-pacing/buildHhPacingEvidence";

describe("HH response schedule", () => {
  it("treats a legacy schedule without timezone as device-local time", () => {
    const resolvedOptions = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
      .mockReturnValue({ timeZone: "Europe/Istanbul" } as Intl.ResolvedDateTimeFormatOptions);

    const evidence = buildHhPacingEvidence({
      history: { source: "response_ledger", records: [] },
      sessionId: "session-local-time",
      checkedAt: "2026-07-14T05:30:00.000Z",
      schedulePolicy: { schedulePolicyId: "legacy", windowStartLocalTime: "08:00", windowEndLocalTime: "09:00" },
    });

    expect(evidence.schedule).toMatchObject({ allowed: true, localTime: "08:30" });
    resolvedOptions.mockRestore();
  });
});
