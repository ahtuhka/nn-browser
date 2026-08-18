import type { RuntimeState } from "../state/RuntimeState";
import type { AcceptanceReport } from "./AcceptanceReport";
import { createAcceptanceManifest } from "./acceptanceManifest";
import { evaluateRedGates } from "./evaluateRedGates";
import { buildReleaseVerdict } from "../capability/releaseVerdict";
import { deriveCapabilityFlagsFromRedGates } from "../capability/deriveCapabilityFlagsFromRedGates";
import type { AcceptanceEvidenceRecord } from "./AcceptanceEvidenceRecord";
import type { EvidenceBundle } from "./EvidenceBundle";
import type { ProofSurface } from "./ProofSurface";
import { PROOF_SURFACES } from "./ProofSurface";
import { RED_GATE_CATALOG } from "./redGateCatalog";
import { isAcceptedEvidenceRecord } from "./acceptedEvidenceStates";
import type { AcceptanceScenarioRecord } from "./AcceptanceScenarioRecord";
import type { AcceptanceProofSurfaceInventoryRecord } from "./AcceptanceProofSurfaceInventoryRecord";
import type { AcceptanceEvidenceInventory } from "./AcceptanceEvidenceInventory";
import { DEFAULT_ACCEPTANCE_TARGET_PROFILE, type AcceptanceTargetProfile } from "./AcceptanceTargetProfile";
import { isEvidenceApplicableToTarget } from "./acceptanceEvidenceTarget";

export function buildAcceptanceReport(
  state: RuntimeState,
  generatedAt: string,
  targetProfile: AcceptanceTargetProfile = DEFAULT_ACCEPTANCE_TARGET_PROFILE,
): AcceptanceReport {
  const evidence = state.acceptanceEvidenceIndex.records.filter((record) => isEvidenceApplicableToTarget(record, targetProfile));
  const scenarios = createAcceptanceManifest();
  const scenarioEvidenceBundles = buildScenarioEvidenceBundles(evidence, scenarios, generatedAt);
  const reportScenarios = applyScenarioEvidence(scenarios, scenarioEvidenceBundles);
  const redGateDecisions = evaluateRedGates(evidence, generatedAt, targetProfile);
  const releaseCapabilityFlags = (state as Partial<RuntimeState>).releaseCapabilityFlags;
  const capabilityFlags = deriveCapabilityFlagsFromRedGates(Array.isArray(releaseCapabilityFlags) ? releaseCapabilityFlags : [], redGateDecisions, generatedAt, targetProfile);
  const releaseVerdict = buildReleaseVerdict(capabilityFlags, generatedAt, redGateDecisions, targetProfile);
  const evidenceBundles = buildEvidenceBundles(evidence, scenarioEvidenceBundles, generatedAt, targetProfile);
  return {
    acceptanceReportId: `acceptance_report_${targetProfile}_${state.sessionId}_${state.events.at(-1)?.eventSeq ?? 0}`,
    targetProfile,
    generatedAt,
    releaseVerdict,
    scenarios: reportScenarios,
    evidenceBundles,
    redGateDecisions,
    proofSurfaceInventory: buildProofSurfaceInventory(evidence, reportScenarios, targetProfile),
    evidenceInventory: buildEvidenceInventory(evidence, reportScenarios, targetProfile),
    knownLimitations: [
      ...redGateDecisions.filter((decision) => !decision.passed).map((decision) => decision.reasonCode),
      ...evidenceBundles.filter((bundle) => bundle.verdict === "missing" || bundle.verdict === "insufficient").map((bundle) => `${bundle.evidenceBundleId}:${bundle.verdict}`),
    ],
  };
}

function buildEvidenceInventory(
  evidence: AcceptanceEvidenceRecord[],
  scenarios: AcceptanceScenarioRecord[],
  targetProfile: AcceptanceTargetProfile,
): AcceptanceEvidenceInventory {
  return {
    fixtures: evidence
      .filter((record) => record.proofSurface === "saved_fixture_evidence" || record.fixtureName)
      .map((record) => ({
        evidenceId: record.evidenceId,
        scenarioId: record.scenarioId,
        releaseGateId: record.releaseGateId,
        fixtureName: record.fixtureName ?? record.evidenceId,
        artifactPath: record.artifactPath,
        state: record.state,
        validated: record.validated,
        validationRuleId: record.validationRuleId,
        operatorNote: record.operatorNote,
        fixtureFreshness: record.artifactPath ? "unknown" : "not_recorded",
        liveSmokeObligation: requiresProofSurface(record, scenarios, "live_smoke_evidence", targetProfile) ? "required" : "not_required",
        skippedWithReason: record.state === "blocked" ? record.operatorNote ?? "fixture_blocked" : undefined,
        createdAt: record.createdAt,
      })),
    harness: evidence
      .filter((record) => record.harnessRunId || record.proofSurface === "synthetic_harness_evidence")
      .map((record) => ({
        evidenceId: record.evidenceId,
        scenarioId: record.scenarioId,
        releaseGateId: record.releaseGateId,
        proofSurface: record.proofSurface,
        harnessRunId: record.harnessRunId,
        artifactPath: record.artifactPath,
        state: record.state,
        validated: record.validated,
        validationRuleId: record.validationRuleId,
        createdAt: record.createdAt,
      })),
    liveSmoke: evidence
      .filter((record) => record.proofSurface === "live_smoke_evidence" || record.liveSmokeNote)
      .map((record) => ({
        evidenceId: record.evidenceId,
        scenarioId: record.scenarioId,
        releaseGateId: record.releaseGateId,
        browserRunId: record.browserRunId,
        artifactPath: record.artifactPath,
        state: record.state,
        validated: record.validated,
        validationRuleId: record.validationRuleId,
        liveSmokeNote: record.liveSmokeNote,
        promptHash: record.promptHash,
        promptArtifactPath: record.promptArtifactPath,
        promptArtifactSha256: record.promptArtifactSha256,
        preSubmitAssistantCount: record.preSubmitAssistantCount,
        preSubmitAssistantHash: record.preSubmitAssistantHash,
        composerSubmitEvidenceHash: record.composerSubmitEvidenceHash,
        generationStartEvidenceHash: record.generationStartEvidenceHash,
        postSubmitAssistantKey: record.postSubmitAssistantKey,
        postSubmitAssistantHash: record.postSubmitAssistantHash,
        answerSourceMode: record.answerSourceMode,
        stabilityPollCount: record.stabilityPollCount,
        stableForMs: record.stableForMs,
        submitClickEvidenceHash: record.submitClickEvidenceHash,
        submitConfirmationEvidenceHash: record.submitConfirmationEvidenceHash,
        submitClickConfidence: record.submitClickConfidence,
        submitEvidenceKind: record.submitEvidenceKind,
        submitClickAt: record.submitClickAt,
        submitEvidenceObservedAt: record.submitEvidenceObservedAt,
        submitScopedEvidenceRefs: record.submitScopedEvidenceRefs,
        skippedWithReason: record.state === "blocked" ? record.liveSmokeNote ?? "live_smoke_blocked" : undefined,
        createdAt: record.createdAt,
      })),
    manualAccount: evidence
      .filter((record) => record.proofSurface === "manual_account_evidence" || record.manualAccountNote)
      .map((record) => ({
        evidenceId: record.evidenceId,
        scenarioId: record.scenarioId,
        releaseGateId: record.releaseGateId,
        state: record.state,
        validated: record.validated,
        validationRuleId: record.validationRuleId,
        manualAccountNote: record.manualAccountNote,
        manualAccountState: record.manualAccountState,
        skippedWithReason: record.state === "blocked" ? record.manualAccountNote ?? "manual_account_verification_blocked" : undefined,
        createdAt: record.createdAt,
      })),
  };
}

function requiresProofSurface(
  record: AcceptanceEvidenceRecord,
  scenarios: AcceptanceScenarioRecord[],
  proofSurface: ProofSurface,
  targetProfile: AcceptanceTargetProfile,
): boolean {
  const scenarioRequires = record.scenarioId
    ? scenarios.some((scenario) => scenario.scenarioId === record.scenarioId && scenario.proofSurfaces.includes(proofSurface))
    : false;
  const gateRequires = record.releaseGateId
    ? RED_GATE_CATALOG.some((gate) => gate.targetProfile === targetProfile && gate.releaseGateId === record.releaseGateId && gate.requiredProofSurfaces.includes(proofSurface))
    : false;
  return scenarioRequires || gateRequires;
}

function buildProofSurfaceInventory(
  evidence: AcceptanceEvidenceRecord[],
  scenarios: AcceptanceScenarioRecord[],
  targetProfile: AcceptanceTargetProfile,
): AcceptanceProofSurfaceInventoryRecord[] {
  return PROOF_SURFACES.map((proofSurface) => {
    const surfaceEvidence = evidence.filter((record) => record.proofSurface === proofSurface);
    const acceptedEvidence = surfaceEvidence.filter(isAcceptedEvidenceRecord);
    const acceptedScenarioIds = new Set(acceptedEvidence.map((record) => record.scenarioId).filter(Boolean));
    const acceptedReleaseGateIds = new Set(acceptedEvidence.map((record) => record.releaseGateId).filter(Boolean));
    const scenarioRequirements = scenarios.filter((scenario) => scenario.proofSurfaces.includes(proofSurface));
    const releaseGateRequirements = RED_GATE_CATALOG.filter((gate) => gate.targetProfile === targetProfile && gate.requiredProofSurfaces.includes(proofSurface));

    return {
      proofSurface,
      requiredByScenarios: scenarioRequirements.length,
      requiredByReleaseGates: releaseGateRequirements.length,
      evidenceRecords: surfaceEvidence.length,
      acceptedEvidenceRecords: acceptedEvidence.length,
      blockedEvidenceRecords: surfaceEvidence.filter((record) => record.state === "blocked").length,
      missingScenarioRequirements: scenarioRequirements.filter((scenario) => !acceptedScenarioIds.has(scenario.scenarioId)).length,
      missingReleaseGateRequirements: releaseGateRequirements.filter((gate) => !acceptedReleaseGateIds.has(gate.releaseGateId)).length,
    };
  });
}

function buildEvidenceBundles(
  evidence: AcceptanceEvidenceRecord[],
  scenarioEvidenceBundles: EvidenceBundle[],
  createdAt: string,
  targetProfile: AcceptanceTargetProfile,
): EvidenceBundle[] {
  return [
    ...scenarioEvidenceBundles,
    ...RED_GATE_CATALOG.filter((gate) => gate.targetProfile === targetProfile).map((gate): EvidenceBundle => {
      const gateEvidence = evidence.filter((record) => record.releaseGateId === gate.releaseGateId);
      return {
        evidenceBundleId: `release_gate_bundle_${gate.releaseGateId}`,
        releaseGateId: gate.releaseGateId,
        evidence: gateEvidence,
        verdict: evidenceVerdict(gateEvidence, gate.requiredProofSurfaces),
        createdAt,
      };
    }),
  ];
}

function buildScenarioEvidenceBundles(
  evidence: AcceptanceEvidenceRecord[],
  scenarios: AcceptanceScenarioRecord[],
  createdAt: string,
): EvidenceBundle[] {
  return scenarios.map((scenario): EvidenceBundle => {
    const scenarioEvidence = evidence.filter((record) => record.scenarioId === scenario.scenarioId);
    return {
      evidenceBundleId: `scenario_bundle_${scenario.scenarioId}`,
      scenarioId: scenario.scenarioId,
      evidence: scenarioEvidence,
      verdict: evidenceVerdict(scenarioEvidence, scenario.proofSurfaces),
      createdAt,
    };
  });
}

function applyScenarioEvidence(
  scenarios: AcceptanceScenarioRecord[],
  bundles: EvidenceBundle[],
): AcceptanceScenarioRecord[] {
  const bundleByScenarioId = new Map(bundles.flatMap((bundle) => bundle.scenarioId ? [[bundle.scenarioId, bundle]] as const : []));
  return scenarios.map((scenario) => {
    const bundle = bundleByScenarioId.get(scenario.scenarioId);
    if (!bundle || bundle.evidence.length === 0) return scenario;
    return {
      ...scenario,
      state: scenarioStateFromBundle(bundle),
      evidenceRefs: bundle.evidence.map((record) => record.evidenceId),
    };
  });
}

function scenarioStateFromBundle(bundle: EvidenceBundle): AcceptanceScenarioRecord["state"] {
  if (bundle.verdict === "accepted" || bundle.verdict === "limited" || bundle.verdict === "blocked") return bundle.verdict;
  return "implemented_unverified";
}

function evidenceVerdict(evidence: AcceptanceEvidenceRecord[], requiredProofSurfaces: ProofSurface[]): EvidenceBundle["verdict"] {
  if (evidence.length === 0) return "missing";
  if (evidence.some((record) => record.state === "blocked")) return "blocked";
  const accepted = evidence.filter(isAcceptedEvidenceRecord);
  const coveredSurfaces = new Set(accepted.map((record) => record.proofSurface));
  const coversRequiredSurfaces = requiredProofSurfaces.every((surface) => coveredSurfaces.has(surface));
  if (accepted.length > 0 && coversRequiredSurfaces) return "accepted";
  if (accepted.length > 0) return "limited";
  return "insufficient";
}
