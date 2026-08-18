import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { AcceptanceReport } from "../../src/runtime/acceptance/AcceptanceReport";
import type { AcceptanceTargetProfile } from "../../src/runtime/acceptance/AcceptanceTargetProfile";
import { ACCEPTANCE_REPORT_JSON_PATH, ACCEPTANCE_REPORT_MARKDOWN_PATH } from "../../src/runtime/acceptance/acceptancePaths";
import { currentAcceptanceEvidenceAuthority, evidenceAuthorityMatches, type AcceptanceEvidenceAuthority } from "./acceptanceEvidenceAuthority";

export const ACCEPTANCE_MANIFEST_PATH = "artifacts/acceptance/acceptance-manifest.json";
export const ACCEPTANCE_MANIFEST_MAX_AGE_MS = 30 * 60 * 1000;

export type AcceptanceManifest = AcceptanceEvidenceAuthority & {
  acceptanceReportId: string;
  targetProfile: AcceptanceTargetProfile;
  generatedAt: string;
  markdownPath: typeof ACCEPTANCE_REPORT_MARKDOWN_PATH;
  markdownSha256: string;
  reportPath: typeof ACCEPTANCE_REPORT_JSON_PATH;
  reportSha256: string;
  schemaVersion: 2;
};

export function buildAcceptanceManifest(workspaceRoot: string, productRoot: string, report: AcceptanceReport): AcceptanceManifest {
  return {
    schemaVersion: 2,
    acceptanceReportId: report.acceptanceReportId,
    targetProfile: report.targetProfile,
    generatedAt: report.generatedAt,
    reportPath: ACCEPTANCE_REPORT_JSON_PATH,
    reportSha256: fileSha256(resolve(workspaceRoot, ACCEPTANCE_REPORT_JSON_PATH)),
    markdownPath: ACCEPTANCE_REPORT_MARKDOWN_PATH,
    markdownSha256: fileSha256(resolve(workspaceRoot, ACCEPTANCE_REPORT_MARKDOWN_PATH)),
    ...currentAcceptanceEvidenceAuthority(productRoot),
  };
}

export function readVerifiedAcceptanceReport(workspaceRoot: string, productRoot: string, now = Date.now()): AcceptanceReport {
  const manifestPath = resolve(workspaceRoot, ACCEPTANCE_MANIFEST_PATH);
  if (!existsSync(manifestPath)) throw new Error("acceptance_manifest_missing");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Partial<AcceptanceManifest>;
  if (manifest.schemaVersion !== 2 || typeof manifest.generatedAt !== "string" || manifest.targetProfile !== "electron_desktop") throw new Error("acceptance_manifest_invalid");
  const generatedAt = Date.parse(manifest.generatedAt);
  if (!Number.isFinite(generatedAt) || generatedAt > now || now - generatedAt > ACCEPTANCE_MANIFEST_MAX_AGE_MS) throw new Error("acceptance_manifest_stale");
  if (!evidenceAuthorityMatches(manifest as Record<string, unknown>, currentAcceptanceEvidenceAuthority(productRoot), true)) throw new Error("acceptance_manifest_source_mismatch");
  if (manifest.reportPath !== ACCEPTANCE_REPORT_JSON_PATH || manifest.markdownPath !== ACCEPTANCE_REPORT_MARKDOWN_PATH) throw new Error("acceptance_manifest_path_mismatch");
  if (fileSha256(resolve(workspaceRoot, manifest.reportPath)) !== manifest.reportSha256) throw new Error("acceptance_report_hash_mismatch");
  if (fileSha256(resolve(workspaceRoot, manifest.markdownPath)) !== manifest.markdownSha256) throw new Error("acceptance_markdown_hash_mismatch");
  const report = JSON.parse(readFileSync(resolve(workspaceRoot, manifest.reportPath), "utf8")) as AcceptanceReport;
  if (report.acceptanceReportId !== manifest.acceptanceReportId || report.generatedAt !== manifest.generatedAt || report.targetProfile !== manifest.targetProfile) throw new Error("acceptance_manifest_report_identity_mismatch");
  return report;
}

function fileSha256(path: string): string {
  if (!existsSync(path)) throw new Error(`acceptance_artifact_missing:${path}`);
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}
