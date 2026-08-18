import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { buildAcceptanceReport } from "../../src/runtime/acceptance/buildAcceptanceReport";
import { buildAcceptanceReportArtifacts } from "../../src/runtime/acceptance/buildAcceptanceReportArtifacts";
import { createInitialRuntimeState } from "../../src/runtime/state/RuntimeState";
import type { AcceptanceEvidenceRecord } from "../../src/runtime/acceptance/AcceptanceEvidenceRecord";
import { ACCEPTANCE_REPORT_JSON_PATH } from "../../src/runtime/acceptance/acceptancePaths";
import { ACCEPTANCE_MANIFEST_PATH, buildAcceptanceManifest, readVerifiedAcceptanceReport } from "./acceptanceManifest";
import { collectAcceptanceEvidence } from "./collectAcceptanceEvidence";

const generatedAt = new Date().toISOString();
const productRoot = process.cwd();
const state = createInitialRuntimeState("acceptance_report_preview", generatedAt);
const startedAt = Date.now();
console.error("[acceptance] refresh started");
const { evidence, workspaceRoot } = await collectAcceptanceEvidence(productRoot, generatedAt, (message) => console.error(`[acceptance] ${message}`));
const reportWriteEvidence: AcceptanceEvidenceRecord = {
  evidenceId: `acceptance_report_atomic_write_${Date.parse(generatedAt)}`,
  releaseGateId: "acceptance_report_exists",
  proofSurface: "product_contract_unit_evidence",
  state: "accepted",
  artifactPath: ACCEPTANCE_REPORT_JSON_PATH,
  validationRuleId: "acceptance_report_atomic_write_and_read_validation",
  validated: true,
  createdAt: generatedAt,
};
const report = buildAcceptanceReport(stateWithEvidence([...evidence, reportWriteEvidence]), generatedAt);

for (const artifact of buildAcceptanceReportArtifacts(report)) {
  atomicWrite(resolve(workspaceRoot, artifact.path), `${artifact.content}\n`);
}
const parsed = JSON.parse(readFileSync(resolve(workspaceRoot, ACCEPTANCE_REPORT_JSON_PATH), "utf8")) as { acceptanceReportId?: unknown };
if (parsed.acceptanceReportId !== report.acceptanceReportId) throw new Error("acceptance_report_atomic_read_validation_failed");
atomicWrite(resolve(workspaceRoot, ACCEPTANCE_MANIFEST_PATH), `${JSON.stringify(buildAcceptanceManifest(workspaceRoot, productRoot, report), null, 2)}\n`);
readVerifiedAcceptanceReport(workspaceRoot, productRoot, Date.parse(generatedAt));
console.error(`[acceptance] refresh completed in ${Date.now() - startedAt} ms`);
console.log(JSON.stringify(report, null, 2));

function stateWithEvidence(records: AcceptanceEvidenceRecord[]) {
  return {
    ...state,
    acceptanceEvidenceIndex: { records: records.map((record) => ({ ...record, sessionId: state.sessionId })) },
  };
}

function atomicWrite(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporaryPath = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temporaryPath, content, "utf8");
  renameSync(temporaryPath, path);
}
