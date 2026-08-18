import { existsSync, readFileSync } from "node:fs";
import { resolveWorkspacePath } from "../workspaceRoot";

type AcceptanceReport = {
  releaseVerdict?: {
    verdict?: string;
    blockingReasons?: string[];
  };
};

const reportPath = resolveWorkspacePath("artifacts", "acceptance", "acceptance-report.json");
if (!existsSync(reportPath)) {
  throw new Error(`acceptance report missing: ${reportPath}. Run acceptance:report before browser release checks.`);
}

const report = JSON.parse(readFileSync(reportPath, "utf8")) as AcceptanceReport;
const blockingReasons = report.releaseVerdict?.blockingReasons ?? [];
const missingBrowserEvidence = blockingReasons.filter((reason) =>
  reason.includes("browser_ui_evidence")
  || reason.includes("live_smoke_evidence")
  || reason.includes("manual_account_evidence")
);

console.log(JSON.stringify({
  smoke: "browser_evidence_required",
  verdict: report.releaseVerdict?.verdict ?? "unknown",
  missingEvidenceReasons: missingBrowserEvidence,
}, null, 2));

if (missingBrowserEvidence.length > 0) {
  throw new Error(`browser/live/manual release evidence is still missing: ${missingBrowserEvidence.join("; ")}`);
}
