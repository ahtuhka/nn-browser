import type { AcceptanceReport } from "./AcceptanceReport";
import { isAcceptedEvidenceRecord } from "./acceptedEvidenceStates";
import type { EvidenceBundle } from "./EvidenceBundle";
import type { ProofSurface } from "./ProofSurface";

type RenderAcceptanceReportMarkdownOptions =
  | { variant: "artifact" }
  | { variant: "export"; sessionId: string; generatedAt: string };

export function renderAcceptanceReportMarkdown(
  report: AcceptanceReport,
  options: RenderAcceptanceReportMarkdownOptions,
): string {
  const header = options.variant === "artifact"
    ? [
        `targetProfile: ${report.targetProfile}`,
        `releaseVerdict: ${report.releaseVerdict.verdict}`,
        `generatedAt: ${report.generatedAt}`,
        `blockingReasons: ${report.releaseVerdict.blockingReasons.length}`,
      ]
    : [
        `- sessionId: ${options.sessionId}`,
        `- targetProfile: ${report.targetProfile}`,
        `- generatedAt: ${options.generatedAt}`,
        `- releaseVerdict: ${report.releaseVerdict.verdict}`,
        `- blockingReasons: ${report.releaseVerdict.blockingReasons.length}`,
      ];
  const scenarioBundles = options.variant === "artifact"
    ? [
        "",
        "## Scenario Evidence Bundles",
        ...report.evidenceBundles
          .filter((bundle) => bundle.scenarioId)
          .map((bundle) => renderScenarioBundle(report, bundle)),
      ]
    : [];
  return [
    "# Acceptance Report",
    "",
    ...header,
    "",
    "## Capability Flags",
    ...report.releaseVerdict.capabilityFlags.map((flag) => [
      `- ${flag.name}: ${flag.enabled ? "enabled" : "disabled"} (${flag.readiness})`,
      flag.disabledReason ? `  - disabledReason: ${flag.disabledReason}` : undefined,
      flag.evidenceRefs.length > 0 ? `  - evidenceRefs: ${flag.evidenceRefs.join(", ")}` : "  - evidenceRefs: none",
    ].filter(Boolean).join("\n")),
    "",
    "## Red Gates",
    ...report.redGateDecisions.map((decision) => [
      `- ${decision.redGateId}: ${decision.passed ? "passed" : "failed"} (${decision.reasonCode})`,
      decision.evidenceRefs.length > 0 ? `  - evidenceRefs: ${decision.evidenceRefs.join(", ")}` : "  - evidenceRefs: none",
    ].join("\n")),
    "",
    "## Proof Surface Inventory",
    ...report.proofSurfaceInventory.map((item) => [
      `- ${item.proofSurface}: ${item.acceptedEvidenceRecords}/${item.evidenceRecords} accepted evidence records`,
      `  - requiredByScenarios: ${item.requiredByScenarios}`,
      `  - requiredByReleaseGates: ${item.requiredByReleaseGates}`,
      `  - missingScenarioRequirements: ${item.missingScenarioRequirements}`,
      `  - missingReleaseGateRequirements: ${item.missingReleaseGateRequirements}`,
      item.blockedEvidenceRecords > 0 ? `  - blockedEvidenceRecords: ${item.blockedEvidenceRecords}` : undefined,
    ].filter(Boolean).join("\n")),
    "",
    "## Fixture Inventory",
    ...renderFixtureInventory(report),
    "",
    "## Harness Evidence",
    ...renderHarnessInventory(report),
    "",
    "## Live Smoke Records",
    ...renderLiveSmokeInventory(report),
    "",
    "## Manual Account Records",
    ...renderManualAccountInventory(report),
    ...scenarioBundles,
    "",
    "## Known Limitations",
    ...report.knownLimitations.map((limitation) => `- ${limitation}`),
  ].join("\n");
}

function renderFixtureInventory(report: AcceptanceReport): string[] {
  const records = report.evidenceInventory.fixtures;
  if (records.length === 0) return ["- none"];
  return records.map((record) => [
    `- ${record.fixtureName}: ${record.state}${record.validated ? ", validated" : ", unvalidated"}`,
    record.scenarioId ? `  - scenarioId: ${record.scenarioId}` : undefined,
    record.releaseGateId ? `  - releaseGateId: ${record.releaseGateId}` : undefined,
    record.artifactPath ? `  - artifactPath: ${record.artifactPath}` : undefined,
    `  - fixtureFreshness: ${record.fixtureFreshness}`,
    `  - liveSmokeObligation: ${record.liveSmokeObligation}`,
  ].filter(Boolean).join("\n"));
}

function renderHarnessInventory(report: AcceptanceReport): string[] {
  const records = report.evidenceInventory.harness;
  if (records.length === 0) return ["- none"];
  return records.map((record) => [
    `- ${record.evidenceId}: ${record.state}${record.validated ? ", validated" : ", unvalidated"}`,
    record.harnessRunId ? `  - harnessRunId: ${record.harnessRunId}` : undefined,
    record.scenarioId ? `  - scenarioId: ${record.scenarioId}` : undefined,
    record.releaseGateId ? `  - releaseGateId: ${record.releaseGateId}` : undefined,
    `  - proofSurface: ${record.proofSurface}`,
    record.artifactPath ? `  - artifactPath: ${record.artifactPath}` : undefined,
  ].filter(Boolean).join("\n"));
}

function renderLiveSmokeInventory(report: AcceptanceReport): string[] {
  const records = report.evidenceInventory.liveSmoke;
  if (records.length === 0) return ["- none"];
  return records.map((record) => [
    `- ${record.evidenceId}: ${record.state}${record.validated ? ", validated" : ", unvalidated"}`,
    record.scenarioId ? `  - scenarioId: ${record.scenarioId}` : undefined,
    record.releaseGateId ? `  - releaseGateId: ${record.releaseGateId}` : undefined,
    record.browserRunId ? `  - browserRunId: ${record.browserRunId}` : undefined,
    record.artifactPath ? `  - artifactPath: ${record.artifactPath}` : undefined,
    record.liveSmokeNote ? `  - liveSmokeNote: ${record.liveSmokeNote}` : undefined,
    record.promptHash ? `  - promptHash: ${record.promptHash}` : undefined,
    record.promptArtifactPath ? `  - promptArtifactPath: ${record.promptArtifactPath}` : undefined,
    record.promptArtifactSha256 ? `  - promptArtifactSha256: ${record.promptArtifactSha256}` : undefined,
    typeof record.preSubmitAssistantCount === "number" ? `  - preSubmitAssistantCount: ${record.preSubmitAssistantCount}` : undefined,
    record.preSubmitAssistantHash ? `  - preSubmitAssistantHash: ${record.preSubmitAssistantHash}` : undefined,
    record.composerSubmitEvidenceHash ? `  - composerSubmitEvidenceHash: ${record.composerSubmitEvidenceHash}` : undefined,
    record.generationStartEvidenceHash ? `  - generationStartEvidenceHash: ${record.generationStartEvidenceHash}` : undefined,
    record.postSubmitAssistantKey ? `  - postSubmitAssistantKey: ${record.postSubmitAssistantKey}` : undefined,
    record.postSubmitAssistantHash ? `  - postSubmitAssistantHash: ${record.postSubmitAssistantHash}` : undefined,
    record.answerSourceMode ? `  - answerSourceMode: ${record.answerSourceMode}` : undefined,
    typeof record.stabilityPollCount === "number" ? `  - stabilityPollCount: ${record.stabilityPollCount}` : undefined,
    typeof record.stableForMs === "number" ? `  - stableForMs: ${record.stableForMs}` : undefined,
    record.submitEvidenceKind ? `  - submitEvidenceKind: ${record.submitEvidenceKind}` : undefined,
    record.submitClickConfidence ? `  - submitClickConfidence: ${record.submitClickConfidence}` : undefined,
    record.submitClickAt ? `  - submitClickAt: ${record.submitClickAt}` : undefined,
    record.submitEvidenceObservedAt ? `  - submitEvidenceObservedAt: ${record.submitEvidenceObservedAt}` : undefined,
    record.submitClickEvidenceHash ? `  - submitClickEvidenceHash: ${record.submitClickEvidenceHash}` : undefined,
    record.submitConfirmationEvidenceHash ? `  - submitConfirmationEvidenceHash: ${record.submitConfirmationEvidenceHash}` : undefined,
    record.submitScopedEvidenceRefs?.length ? `  - submitScopedEvidenceRefs: ${record.submitScopedEvidenceRefs.join(", ")}` : undefined,
    record.skippedWithReason ? `  - skippedWithReason: ${record.skippedWithReason}` : undefined,
  ].filter(Boolean).join("\n"));
}

function renderManualAccountInventory(report: AcceptanceReport): string[] {
  const records = report.evidenceInventory.manualAccount;
  if (records.length === 0) return ["- none"];
  return records.map((record) => [
    `- ${record.evidenceId}: ${record.state}${record.validated ? ", validated" : ", unvalidated"}`,
    record.scenarioId ? `  - scenarioId: ${record.scenarioId}` : undefined,
    record.releaseGateId ? `  - releaseGateId: ${record.releaseGateId}` : undefined,
    record.manualAccountState ? `  - manualAccountState: ${record.manualAccountState}` : undefined,
    record.manualAccountNote ? `  - manualAccountNote: ${record.manualAccountNote}` : undefined,
    record.skippedWithReason ? `  - skippedWithReason: ${record.skippedWithReason}` : undefined,
  ].filter(Boolean).join("\n"));
}

function renderScenarioBundle(report: AcceptanceReport, bundle: EvidenceBundle): string {
  const scenario = report.scenarios.find((item) => item.scenarioId === bundle.scenarioId);
  const acceptedSurfaces = acceptedProofSurfaces(bundle);
  const requiredSurfaces = scenario?.proofSurfaces ?? [];
  const missingSurfaces = missingProofSurfaces(requiredSurfaces, acceptedSurfaces);
  const evidenceRefs = bundle.evidence.map((record) => record.evidenceId);
  return [
    `- ${bundle.scenarioId}: ${bundle.verdict} (${bundle.evidence.length} evidence records)`,
    scenario ? `  - scenarioState: ${scenario.state}` : undefined,
    `  - coveredProofSurfaces: ${acceptedSurfaces.length > 0 ? acceptedSurfaces.join(", ") : "none"}`,
    `  - missingProofSurfaces: ${missingSurfaces.length > 0 ? missingSurfaces.join(", ") : "none"}`,
    `  - evidenceRefs: ${evidenceRefs.length > 0 ? evidenceRefs.join(", ") : "none"}`,
  ].filter(Boolean).join("\n");
}

function acceptedProofSurfaces(bundle: EvidenceBundle): ProofSurface[] {
  return [...new Set(bundle.evidence.filter(isAcceptedEvidenceRecord).map((record) => record.proofSurface))];
}

function missingProofSurfaces(required: ProofSurface[], accepted: ProofSurface[]): ProofSurface[] {
  const acceptedSet = new Set(accepted);
  return required.filter((surface) => !acceptedSet.has(surface));
}
