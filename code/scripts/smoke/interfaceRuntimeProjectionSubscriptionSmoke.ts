import assert from "node:assert/strict";
import { createChromeRuntimeCockpitPort } from "../../../interface/src/adapters/runtime-connected/chromeRuntimeCockpitPort";

type BridgeRequest = { kind: "runtime.projection" } | { kind: string };
type BridgeResponse = { ok: true; projection: unknown } | { ok: false; message: string };

let projectionReads = 0;
const runtime = {
  chrome: {
    runtime: {
      sendMessage(message: BridgeRequest, callback: (response: BridgeResponse) => void) {
        if (message.kind !== "runtime.projection") {
          callback({ ok: false, message: `unexpected message ${message.kind}` });
          return;
        }
        projectionReads += 1;
        callback({
          ok: true,
          projection: {
            identity: {
              isStale: false,
              lastEventSeq: projectionReads,
              mode: "collect",
              projectionGeneratedAt: "2026-01-01T00:00:00.000Z",
              sessionId: "subscription-smoke",
              snapshotId: `projection_${projectionReads}`,
            },
            readiness: { releaseVerdict: { verdict: "not_ready", blockingReasons: [], limitedScopeReasons: [], evidenceRefs: [] } },
            capabilityFlags: [],
            sourceSummary: {},
            collection: { collectedCandidates: projectionReads, duplicateGroups: 0, duplicateVacancies: 0, duplicateSkippedByPolicy: 0 },
            collectionDiagnostics: {},
            analytics: { aiEligibleTotal: projectionReads, currentAiEligibleIndex: projectionReads, completedAiProcessingCount: 0, routeGoodCount: 0, routeMehCount: 0, routeBadCount: 0, routeErrorCount: 0, lettersReady: 0 },
            responses: { sentAutomaticTotal: 0, sentClean: 0, sentWithNuance: 0, manualQueue: 0, impossibleToSend: 0, notSentByRule: 0, alreadyApplied: 0 },
            ledgers: { rolling24hSentCount: 0 },
            responseSafety: {},
            statusDetails: {},
            reportCompanion: {},
            marketIntelligence: {},
            companion: {},
            resumeUpkeep: {},
            controls: {},
            exportReadiness: { resultsExportReadiness: "not_ready", finalReportExportReadiness: "not_ready", marketAnalysisExportReadiness: "not_ready" },
            queue: {},
            counters: {},
            plannedActions: [],
            responseLedger: [],
            marketLedger: [],
            journalEvents: [],
            resultRows: [],
            manualResponseRows: [],
            status: "planned",
          },
        });
      },
    },
  },
};

const port = createChromeRuntimeCockpitPort(runtime);
await port.projections.read();
const observedReads: number[] = [];
const unsubscribe = port.projections.subscribe(() => {
  observedReads.push(projectionReads);
});

assert.equal(projectionReads, 1);
await waitFor(() => observedReads.length >= 1, 1600);
unsubscribe();

assert.equal(observedReads[0], 2);
assert.equal(projectionReads >= 2, true);

console.log(JSON.stringify({
  smoke: "interface_runtime_projection_subscription",
  observedReads,
  projectionReads,
}));

async function waitFor(predicate: () => boolean, timeoutMs: number) {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) throw new Error("runtime projection subscription did not poll in time");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
