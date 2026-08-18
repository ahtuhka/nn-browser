import { describe, expect, it } from "vitest";
import { responseCandidateSummary } from "../../../interface/src/cockpit/CockpitPrimitives";

describe("counter panel response candidate summary", () => {
  it("follows the selected route response policy", () => {
    const analytics = { done: 10, current: 10, total: 20, good: 3, meh: 2, bad: 4, errors: 1, letters: 0 };

    expect(responseCandidateSummary(analytics, "respond_good_only")).toEqual({ count: 3, percent: 30 });
    expect(responseCandidateSummary(analytics, "respond_good_and_meh")).toEqual({ count: 5, percent: 50 });
    expect(responseCandidateSummary({ ...analytics, done: 0, good: 0, meh: 0 }, "respond_good_and_meh")).toEqual({ count: 0, percent: 0 });
  });
});
