import { readVerifiedAcceptanceReport } from "./acceptanceManifest";
import { workspaceRootFromProductRoot } from "./acceptanceEvidenceInputs";

const productRoot = process.cwd();
const report = readVerifiedAcceptanceReport(workspaceRootFromProductRoot(productRoot), productRoot);
console.log(JSON.stringify({
  acceptanceReportId: report.acceptanceReportId,
  targetProfile: report.targetProfile,
  generatedAt: report.generatedAt,
  releaseVerdict: report.releaseVerdict.verdict,
  verified: true,
}, null, 2));
