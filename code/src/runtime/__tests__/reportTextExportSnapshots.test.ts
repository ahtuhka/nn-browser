import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildFinalCompanionReportTextExportSnapshot, buildMarketReportTextExportSnapshot } from "../reports/buildReportTextExportSnapshots";

const generatedAt = "2026-01-02T03:04:05.000Z";

describe("report text export snapshots", () => {
  it("builds final companion report TXT snapshot from the accepted report text only", async () => {
    const content = "Accepted canonical session health report.";

    const snapshot = await buildFinalCompanionReportTextExportSnapshot({
      sessionId: "session/report 1",
      generatedAt,
      report: {
        companionFinalSessionReportId: "companion_final_1",
        sessionId: "session/report 1",
        status: "ready",
        sessionHealthDetailed: content,
        sessionHealthShortPreview: "Accepted.",
        createdAt: generatedAt,
        updatedAt: generatedAt,
      },
    });

    expect(snapshot).toMatchObject({
      exportKind: "Final Companion Report",
      sessionId: "session/report 1",
      generatedAt,
      format: "txt",
      content,
      explicitUserExport: true,
      sourceReportId: "companion_final_1",
      sourceReportUpdatedAt: generatedAt,
      sourceSnapshotId: `companion_final_1:${generatedAt}`,
      contentSha256: sha256(content),
    });
    expect(snapshot?.fileName).toBe("NN-Fortress_session_report_1_final-report_20260102T030405Z.txt");
    expect(snapshot?.exportArtifactId).toBe(`export_final-report_session_report_1_${sha256(content).slice(0, 16)}`);
  });

  it("builds market TXT snapshot separately from the market detailed analysis", async () => {
    const content = "Market report text.";

    const snapshot = await buildMarketReportTextExportSnapshot({
      sessionId: "session_market",
      generatedAt,
      report: {
        marketIntelligenceReportId: "market_report_1",
        sessionId: "session_market",
        status: "ready",
        sameChatUnitId: "same_chat_1",
        marketDetailedAnalysis: content,
        marketShortPreview: "Market.",
        profileVsMarketRecommendations: ["One"],
        createdAt: generatedAt,
        updatedAt: generatedAt,
      },
    });

    expect(snapshot).toMatchObject({
      exportKind: "Market Intelligence Report",
      fileName: "NN-Fortress_session_market_market-report_20260102T030405Z.txt",
      content,
      contentSha256: sha256(content),
      explicitUserExport: true,
      sourceReportId: "market_report_1",
    });
  });

  it("does not create report export snapshots for failed or empty reports", async () => {
    await expect(buildFinalCompanionReportTextExportSnapshot({
      sessionId: "session_failed",
      generatedAt,
      report: {
        companionFinalSessionReportId: "companion_failed",
        sessionId: "session_failed",
        status: "failed",
        failureReason: "missing_blocks",
        createdAt: generatedAt,
        updatedAt: generatedAt,
      },
    })).resolves.toBeNull();

    await expect(buildMarketReportTextExportSnapshot({
      sessionId: "session_empty_market",
      generatedAt,
      report: {
        marketIntelligenceReportId: "market_empty",
        sessionId: "session_empty_market",
        status: "ready",
        marketDetailedAnalysis: " ",
        marketShortPreview: "Empty.",
        createdAt: generatedAt,
        updatedAt: generatedAt,
      },
    })).resolves.toBeNull();
  });
});

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
