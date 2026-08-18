import { describe, expect, it } from "vitest";
import { buildResultsCsvExportSnapshot } from "../exports/buildResultsCsvExportSnapshot";
import { buildResultsExportSnapshot } from "../results/buildResultsExportSnapshot";

describe("results CSV export snapshot", () => {
  it("uses the NN_results session timestamp filename convention", () => {
    const results = buildResultsExportSnapshot([], "2026-01-02T03:04:05.000Z");
    const snapshot = buildResultsCsvExportSnapshot({
      sessionId: "session/results 1",
      sourceSnapshotId: "source_1",
      resultsExportSnapshot: results,
    });

    expect(snapshot.fileName).toBe("NN_results_session_results_1_20260102-0304.csv");
  });
});
