import { readVerifiedAcceptanceReport } from "../acceptance/acceptanceManifest";
import { workspaceRootFromProductRoot } from "../acceptance/acceptanceEvidenceInputs";

const productRoot = process.cwd();
const report = readVerifiedAcceptanceReport(workspaceRootFromProductRoot(productRoot), productRoot);
console.log(JSON.stringify(report.releaseVerdict, null, 2));
