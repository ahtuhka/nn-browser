import { describe, expect, it } from "vitest";

import { parseAccountAutomationPreferences, updateHhResumeAutoRaise } from "./accountAutomationPreferences";
import { isResumeUpkeepDue, resumeUpkeepTargetSpaceIds, RESUME_UPKEEP_INTERVAL_MS } from "./resumeUpkeepSchedule";

describe("resume upkeep schedule", () => {
  it("warms every ready HH account by default while respecting per-account opt-out", () => {
    const preferences = updateHhResumeAutoRaise(parseAccountAutomationPreferences(null), "hh-disabled", false);
    const spaces = [
      { id: "hh-ready", kind: "hh" as const },
      { id: "hh-disabled", kind: "hh" as const },
      { id: "hh-login", kind: "hh" as const },
      { id: "deepseek-ready", kind: "deepseek" as const },
    ];
    const health = [
      { spaceId: "hh-ready", status: "ready" as const },
      { spaceId: "hh-disabled", status: "ready" as const },
      { spaceId: "hh-login", status: "login_required" as const },
      { spaceId: "deepseek-ready", status: "ready" as const },
    ];

    expect(resumeUpkeepTargetSpaceIds(spaces, health, preferences)).toEqual(["hh-ready"]);
  });

  it("runs at startup and becomes due again after one hour", () => {
    const now = Date.parse("2026-07-19T20:00:00.000Z");

    expect(isResumeUpkeepDue(0, now)).toBe(true);
    expect(isResumeUpkeepDue(now - RESUME_UPKEEP_INTERVAL_MS + 1, now)).toBe(false);
    expect(isResumeUpkeepDue(now - RESUME_UPKEEP_INTERVAL_MS, now)).toBe(true);
  });

  it("does not repeat a mutation when the system clock moves backwards", () => {
    const now = Date.parse("2026-07-19T20:00:00.000Z");

    expect(isResumeUpkeepDue(now + 60_000, now)).toBe(false);
  });
});
