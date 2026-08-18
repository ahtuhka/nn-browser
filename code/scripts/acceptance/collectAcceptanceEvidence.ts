import type { AcceptanceEvidenceRecord } from "../../src/runtime/acceptance/AcceptanceEvidenceRecord";
import {
  buildAcceptedSubmitLocalContractEvidence,
  buildAiConsentGateEvidence,
  buildAuthoritativeLedgersEvidence,
  buildCollectOnlyReadinessEvidence,
  buildCompanionMarketBoundaryEvidence,
  buildDeepSeekLocalContractEvidence,
  buildFollowupLetterAttachmentBoundaryEvidence,
  buildHostLiveSmokeReleaseEvidence,
  buildHhCollectionQueueFreezeEvidence,
  buildNativeTestAnsweringBoundaryEvidence,
  buildResponsePacingScheduleEvidence,
  buildResponseSafetyLocalSmokeEvidence,
  buildResultsAndFinalReportEvidence,
  buildResumeUpkeepBoundaryEvidence,
  buildUiAccessibilityCopyContractEvidence,
  buildWorkspaceArtifactsAndDataDeleteEvidence,
  readLatestHarnessEvidence,
  readLiveSmokeEvidenceArtifacts,
  workspaceRootFromProductRoot,
} from "./acceptanceEvidenceInputs";

export async function collectAcceptanceEvidence(
  productRoot: string,
  generatedAt: string,
  onProgress: (message: string) => void = () => undefined,
): Promise<{ evidence: AcceptanceEvidenceRecord[]; workspaceRoot: string }> {
  const workspaceRoot = workspaceRootFromProductRoot(productRoot);
  const now = Date.parse(generatedAt);
  const externalHarnessEvidence = readLatestHarnessEvidence(workspaceRoot, now);
  const externalLiveSmokeEvidence = readLiveSmokeEvidenceArtifacts(workspaceRoot, now);
  const evidence = [...externalHarnessEvidence, ...externalLiveSmokeEvidence];
  onProgress(`external artifacts: ${evidence.length} trusted records`);
  const collect = async (phase: string, build: () => AcceptanceEvidenceRecord[] | Promise<AcceptanceEvidenceRecord[]>) => {
    const startedAt = Date.now();
    onProgress(`${phase}: started`);
    const records = await build();
    evidence.push(...records);
    onProgress(`${phase}: ${records.length} records in ${Date.now() - startedAt} ms`);
  };
  await collect("collect readiness", () => buildCollectOnlyReadinessEvidence(productRoot, generatedAt));
  await collect("response safety", () => buildResponseSafetyLocalSmokeEvidence(productRoot, generatedAt));
  await collect("accepted submit", () => buildAcceptedSubmitLocalContractEvidence(productRoot, generatedAt));
  await collect("authoritative ledgers", () => buildAuthoritativeLedgersEvidence(productRoot, generatedAt));
  await collect("results and final report", () => buildResultsAndFinalReportEvidence(productRoot, generatedAt));
  await collect("HH collection and queue freeze", () => buildHhCollectionQueueFreezeEvidence(productRoot, generatedAt));
  await collect("response pacing", () => buildResponsePacingScheduleEvidence(productRoot, generatedAt));
  await collect("workspace and data delete", () => buildWorkspaceArtifactsAndDataDeleteEvidence(productRoot, generatedAt));
  await collect("UI accessibility", () => buildUiAccessibilityCopyContractEvidence(productRoot, generatedAt));
  await collect("native tests", () => buildNativeTestAnsweringBoundaryEvidence(productRoot, generatedAt));
  await collect("follow-up attachment", () => buildFollowupLetterAttachmentBoundaryEvidence(productRoot, generatedAt));
  await collect("resume upkeep", () => buildResumeUpkeepBoundaryEvidence(productRoot, generatedAt));
  await collect("companion and market", () => buildCompanionMarketBoundaryEvidence(productRoot, externalHarnessEvidence, generatedAt));
  await collect("host evidence", () => buildHostLiveSmokeReleaseEvidence(productRoot, externalLiveSmokeEvidence, generatedAt));
  await collect("AI consent", () => buildAiConsentGateEvidence(productRoot, generatedAt));
  await collect("DeepSeek contract", () => buildDeepSeekLocalContractEvidence(productRoot, generatedAt));
  return { evidence, workspaceRoot };
}
