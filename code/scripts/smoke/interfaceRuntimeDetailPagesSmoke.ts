import assert from "node:assert/strict";
import { createChromeRuntimeCockpitPort } from "../../../interface/src/adapters/runtime-connected/chromeRuntimeCockpitPort";

const requests: Array<Record<string, unknown>> = [];
const runtime = {
  nnDesktop: {
    async runtimeRequest(message: Record<string, unknown>) {
      requests.push(message);
      if (message.kind === "runtime.journal_page") {
        const afterSeq = Number(message.afterSeq ?? 0);
        const start = afterSeq ? afterSeq + 1 : 1;
        const end = Math.min(start + 499, 550);
        const items = Array.from({ length: Math.max(0, end - start + 1) }, (_, index) => ({
          journalId: `journal_${start + index}`,
          sessionId: "runtime-detail-smoke",
          eventSeq: start + index,
          level: "info",
          title: `Event ${start + index}`,
          message: "detail",
          createdAt: "2026-07-24T00:00:00.000Z",
          evidenceRefs: [],
        }));
        return {
          ok: true,
          journalPage: {
            snapshotId: "truth_runtime-detail-smoke_550",
            items,
            total: 550,
            nextAfterSeq: end < 550 ? end : null,
          },
        };
      }
      if (message.kind === "runtime.results_page") {
        const offset = Number(message.offset ?? 0);
        const items = Array.from({ length: offset ? 20 : 500 }, (_, index) => ({
          vacancy_id: String(offset + index + 1),
          response_status: offset + index === 0 ? "manual_response" : "not_sent",
          display_reason_code: "unknown",
          display_reason: "",
        }));
        return {
          ok: true,
          resultsPage: {
            snapshotId: "truth_runtime-detail-smoke_550",
            items,
            total: 520,
            nextOffset: offset ? null : 500,
          },
        };
      }
      return { ok: false, message: `unexpected ${String(message.kind)}` };
    },
  },
};

const details = await createChromeRuntimeCockpitPort(runtime).details.read("all", "truth_runtime-detail-smoke_550");

assert.equal(details.journalEvents?.length, 550);
assert.equal(details.journalEvents?.at(-1)?.params?.eventSeq, 550);
assert.equal(details.resultRows?.length, 520);
assert.deepEqual(requests.map((request) => [request.kind, request.afterSeq ?? request.offset ?? 0]), [
  ["runtime.journal_page", 0],
  ["runtime.journal_page", 500],
  ["runtime.results_page", 0],
  ["runtime.results_page", 500],
]);

console.log(JSON.stringify({
  smoke: "interface_runtime_detail_pages",
  journalEvents: details.journalEvents?.length,
  resultRows: details.resultRows?.length,
  requests: requests.length,
}));
