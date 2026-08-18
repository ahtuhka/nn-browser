import { describe, expect, it, vi } from "vitest";
import { createChromeRuntimeCockpitPort } from "../../../../interface/src/adapters/runtime-connected/chromeRuntimeCockpitPort";
import { readRuntimeDetailsWithOneRefresh } from "../../../../interface/src/adapters/runtime-connected/runtimeDetailsRefresh";
import type { RuntimeConnectedCockpitPort } from "../../../../interface/src/adapters/runtime-connected/runtimeConnectedCockpitPort";
import type { RuntimeTruthProjection } from "../../../../interface/src/ports/runtimeTruthProjection";

describe("runtime details refresh", () => {
  it("refreshes the projection and retries once after a stale snapshot", async () => {
    const readDetails = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error("Не удалось прочитать снимок."), { code: "runtime_projection_stale" }))
      .mockResolvedValueOnce({ snapshotId: "truth_session_2_0_0", journalEvents: [] });
    const refreshedTruth = { identity: { snapshotId: "truth_session_2_0_0" } } as RuntimeTruthProjection;
    const port = {
      projections: { read: vi.fn().mockResolvedValue(refreshedTruth), subscribe: vi.fn() },
      details: { read: readDetails },
    } as unknown as RuntimeConnectedCockpitPort;

    const result = await readRuntimeDetailsWithOneRefresh(port, "journal", "truth_session_1_0_0");

    expect(readDetails.mock.calls.map(([, snapshotId]) => snapshotId)).toEqual([
      "truth_session_1_0_0",
      "truth_session_2_0_0",
    ]);
    expect(result).toEqual({
      details: { snapshotId: "truth_session_2_0_0", journalEvents: [] },
      refreshedTruth,
    });
  });

  it("keeps the desktop error code on a failed journal page request", async () => {
    const port = createChromeRuntimeCockpitPort({
      nnDesktop: {
        runtimeRequest: vi.fn(async () => ({
          ok: false,
          errorCode: "runtime_projection_stale",
          message: "Не удалось прочитать снимок.",
        })),
      },
    });

    await expect(port.details.read("journal", "stale_snapshot")).rejects.toMatchObject({
      code: "runtime_projection_stale",
      message: "Не удалось прочитать снимок.",
    });
  });
});
