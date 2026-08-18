import { describe, expect, it, vi } from "vitest";

import { requestResumeUpkeepRun } from "../../../interface/src/adapters/runtime-connected/chromeRuntimeCockpitPort";

describe("resume upkeep bridge", () => {
  it("routes desktop upkeep to the selected HH account without requiring an auto-apply session", async () => {
    const runtimeRequest = vi.fn();
    runtimeRequest.mockResolvedValue({ ok: true, resumeUpkeep: { raisedCount: 1, cooldownSkippedCount: 2, diagnosticCount: 0 } });

    const result = await requestResumeUpkeepRun(
      { sessionId: null, hhSpaceId: "hh-space-a" },
      { nnDesktop: { runtimeRequest } } as never,
    );

    expect(result).toMatchObject({ ok: true, raisedCount: 1, cooldownSkippedCount: 2 });
    expect(runtimeRequest).toHaveBeenCalledWith(expect.objectContaining({ kind: "hh.raise_resume", hhSpaceId: "hh-space-a" }));
    expect(runtimeRequest).not.toHaveBeenCalledWith(expect.objectContaining({ settingsEnabled: expect.anything() }));
  });
});
