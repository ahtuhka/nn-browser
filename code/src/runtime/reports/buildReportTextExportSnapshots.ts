import type { CompanionFinalSessionReport } from "../../domain/companion/CompanionFinalSessionReport";
import type { MarketIntelligenceReport } from "../../domain/market/MarketIntelligenceReport";
import type { ExportSnapshot } from "../exports/ExportSnapshot";

export type ReportTextExportSnapshot = ExportSnapshot & {
  exportArtifactId: string;
  sourceSnapshotId: string;
  sourceReportId: string;
  sourceReportUpdatedAt: string;
  contentSha256: string;
  explicitUserExport: true;
};

export async function buildFinalCompanionReportTextExportSnapshot(input: {
  sessionId: string;
  generatedAt: string;
  report: CompanionFinalSessionReport;
}): Promise<ReportTextExportSnapshot | null> {
  if (input.report.status !== "ready") return null;
  const content = input.report.sessionHealthDetailed;
  if (!content?.trim()) return null;
  return buildReportTextExportSnapshot({
    sessionId: input.sessionId,
    generatedAt: input.generatedAt,
    exportKind: "Final Companion Report",
    fileStem: "final-report",
    sourceReportId: input.report.companionFinalSessionReportId,
    sourceReportUpdatedAt: input.report.updatedAt,
    content,
  });
}

export async function buildMarketReportTextExportSnapshot(input: {
  sessionId: string;
  generatedAt: string;
  report: MarketIntelligenceReport;
}): Promise<ReportTextExportSnapshot | null> {
  if (input.report.status !== "ready") return null;
  const content = input.report.marketDetailedAnalysis;
  if (!content?.trim()) return null;
  return buildReportTextExportSnapshot({
    sessionId: input.sessionId,
    generatedAt: input.generatedAt,
    exportKind: "Market Intelligence Report",
    fileStem: "market-report",
    sourceReportId: input.report.marketIntelligenceReportId,
    sourceReportUpdatedAt: input.report.updatedAt,
    content,
  });
}

async function buildReportTextExportSnapshot(input: {
  sessionId: string;
  generatedAt: string;
  exportKind: ReportTextExportSnapshot["exportKind"];
  fileStem: string;
  sourceReportId: string;
  sourceReportUpdatedAt: string;
  content: string;
}): Promise<ReportTextExportSnapshot> {
  const contentSha256 = await sha256Hex(input.content);
  const sourceSnapshotId = `${input.sourceReportId}:${input.sourceReportUpdatedAt}`;
  return {
    exportArtifactId: `export_${input.fileStem}_${safeToken(input.sessionId)}_${contentSha256.slice(0, 16)}`,
    sourceSnapshotId,
    sourceReportId: input.sourceReportId,
    sourceReportUpdatedAt: input.sourceReportUpdatedAt,
    contentSha256,
    explicitUserExport: true,
    exportKind: input.exportKind,
    sessionId: input.sessionId,
    generatedAt: input.generatedAt,
    fileName: `NN-Fortress_${safeToken(input.sessionId)}_${input.fileStem}_${timestampToken(input.generatedAt)}.txt`,
    format: "txt",
    content: input.content,
  };
}

async function sha256Hex(content: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function timestampToken(iso: string): string {
  return iso.replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function safeToken(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "session";
}
