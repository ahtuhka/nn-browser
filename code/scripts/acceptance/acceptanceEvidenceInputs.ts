import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { ACCEPTANCE_REPORT_JSON_PATH } from "../../src/runtime/acceptance/acceptancePaths";
import type { AcceptanceEvidenceRecord } from "../../src/runtime/acceptance/AcceptanceEvidenceRecord";
import type { AcceptanceEvidenceIndexRecord } from "../../src/runtime/artifacts/AcceptanceEvidenceIndex";
import { createInitialRuntimeState } from "../../src/runtime/state/RuntimeState";
import { runCollectOnlyReadiness } from "../../src/runtime/collect-readiness/runCollectOnlyReadiness";
import { buildCollectOnlyAcceptanceEvidenceRecords } from "../../src/runtime/collect-readiness/collectOnlyAcceptanceEvidence";
import { createFakeHhPort } from "../../src/testing/fakes/fakeHhPort";
import { resolveSavedFixtureRoot } from "../workspaceRoot";
import { buildFixtureCorpusManifest, type FixtureCorpusDomain, type FixtureCorpusManifest } from "../smoke/fixtureCorpusManifest";
import { currentAcceptanceEvidenceAuthority, evidenceAuthorityMatches } from "./acceptanceEvidenceAuthority";

const HARNESS_EVIDENCE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const LIVE_EVIDENCE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function workspaceRootFromProductRoot(productRoot: string): string {
  let cursor = resolve(productRoot);
  for (let index = 0; index < 8; index += 1) {
    if (existsSync(resolve(cursor, "Specifications")) && existsSync(resolve(cursor, "code"))) return cursor;
    const next = resolve(cursor, "..");
    if (next === cursor) break;
    cursor = next;
  }
  return productRoot;
}

export function readLatestHarnessEvidence(workspaceRoot: string, now = Date.now()): AcceptanceEvidenceRecord[] {
  const harnessRoot = resolve(workspaceRoot, "artifacts", "harness");
  if (!existsSync(harnessRoot)) return [];
  const runRoots = readdirSync(harnessRoot)
    .map((name) => resolve(harnessRoot, name))
    .filter((path) => statSync(path).isDirectory());
  return latestHarnessEvidenceByRole(
    runRoots.flatMap((runRoot) => readHarnessEvidenceArtifact(runRoot, workspaceRoot, now))
      .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt)),
  );
}

function readHarnessEvidenceArtifact(runRoot: string, workspaceRoot: string, now: number): AcceptanceEvidenceRecord[] {
  const evidencePath = resolve(runRoot, "acceptance-evidence.json");
  if (!existsSync(evidencePath)) return [];
  const parsed = JSON.parse(readFileSync(evidencePath, "utf8")) as unknown;
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((record) => isTrustedHarnessEvidenceRecord(record, workspaceRoot, now));
}

function latestHarnessEvidenceByRole(records: AcceptanceEvidenceRecord[]): AcceptanceEvidenceRecord[] {
  const seenRoles = new Set<string>();
  return records.filter((record) => {
    const role = harnessEvidenceRole(record);
    if (seenRoles.has(role)) return false;
    seenRoles.add(role);
    return true;
  });
}

function harnessEvidenceRole(record: AcceptanceEvidenceRecord): string {
  return [
    record.targetProfile ?? "",
    record.proofSurface,
    record.scenarioId ?? "",
    record.releaseGateId ?? "",
    record.validationRuleId ?? "",
  ].join("\u0000");
}

export function readLiveSmokeEvidenceArtifacts(workspaceRoot: string, now = Date.now()): AcceptanceEvidenceRecord[] {
  const liveRoot = resolve(workspaceRoot, "artifacts", "live-smoke");
  if (!existsSync(liveRoot)) return [];
  return readdirSync(liveRoot)
    .filter((name) => name.endsWith(".acceptance-evidence.json"))
    .flatMap((name) => {
      const evidencePath = resolve(liveRoot, name);
      const parsed = JSON.parse(readFileSync(evidencePath, "utf8")) as unknown;
      const records = Array.isArray(parsed) ? parsed : [parsed];
      return records.filter((record) => isTrustedLiveSmokeEvidenceRecord(record, workspaceRoot, now));
    })
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
}

export function buildAcceptanceReportEvidence(workspaceRoot: string, createdAt: string): AcceptanceEvidenceRecord {
  const artifactPath = resolve(workspaceRoot, ACCEPTANCE_REPORT_JSON_PATH);
  const verified = acceptanceReportArtifactExists(artifactPath);
  return {
    evidenceId: `acceptance_report_artifact_${Date.parse(createdAt) || 0}`,
    releaseGateId: "acceptance_report_exists",
    proofSurface: "product_contract_unit_evidence",
    state: verified ? "accepted" : "blocked",
    artifactPath: ACCEPTANCE_REPORT_JSON_PATH,
    validationRuleId: "acceptance_report_artifact_generated",
    validated: verified,
    createdAt,
  };
}

function acceptanceReportArtifactExists(artifactPath: string): boolean {
  if (!existsSync(artifactPath)) return false;
  try {
    const parsed = JSON.parse(readFileSync(artifactPath, "utf8")) as Record<string, unknown>;
    return typeof parsed.acceptanceReportId === "string"
      && parsed.targetProfile === "electron_desktop"
      && typeof parsed.generatedAt === "string"
      && typeof parsed.releaseVerdict === "object"
      && Array.isArray(parsed.redGateDecisions);
  } catch {
    return false;
  }
}

export async function buildCollectOnlyReadinessEvidence(productRoot: string, createdAt: string): Promise<AcceptanceEvidenceRecord[]> {
  const state = createInitialRuntimeState("acceptance_collect_readiness", createdAt);
  const report = await runCollectOnlyReadiness(state, createFakeHhPort(), createdAt);
  const fixturePassed = runProductSmoke(productRoot, "scripts/smoke/hhFixtureCorpusSmoke.ts");
  const fixture = fixtureCorpusEvidenceDetails("hh");
  return buildCollectOnlyAcceptanceEvidenceRecords(createdAt, {
    productContract: {
      passed: report.blockingReasons.length === 0 && report.sourceBatchAccepted && report.queueFreezeVerified,
      validationRuleId: "collect_only_runtime_readiness_execution",
    },
    adapterContract: {
      passed: report.blockingReasons.length === 0 && report.readOnlyCollectionVerified,
      validationRuleId: "collect_only_fake_hh_port_contract_execution",
    },
    savedFixture: {
      passed: fixturePassed,
      validationRuleId: "hh_fixture_corpus_smoke",
      fixtureName: fixture.fixtureName ?? "hh_fixture_corpus",
      operatorNote: fixture.operatorNote,
    },
  });
}

export function buildResponseSafetyLocalSmokeEvidence(productRoot: string, createdAt: string): AcceptanceEvidenceRecord[] {
  const passed = runProductSmoke(productRoot, "scripts/smoke/hhResponseSafetySubmitEvidenceSmoke.ts");
  const state: AcceptanceEvidenceRecord["state"] = passed ? "accepted" : "blocked";
  return [
    {
      evidenceId: "response_safety_product_contract_smoke",
      scenarioId: "scenario_response_safety_fail_closed",
      releaseGateId: "response_safety_enforced",
      proofSurface: "product_contract_unit_evidence",
      state,
      validationRuleId: "hh_response_safety_submit_evidence_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "response_safety_adapter_contract_smoke",
      scenarioId: "scenario_response_safety_fail_closed",
      releaseGateId: "response_safety_enforced",
      proofSurface: "adapter_contract_evidence",
      state,
      validationRuleId: "hh_response_safety_submit_evidence_smoke",
      validated: true,
      createdAt,
    },
  ];
}

export function buildAcceptedSubmitLocalContractEvidence(productRoot: string, createdAt: string): AcceptanceEvidenceRecord[] {
  const productPassed = runVitest(productRoot, ["src/runtime/__tests__/responseSubmitBoundary.test.ts"]);
  const adapterPassed = runVitest(productRoot, [
    "src/page-agent/jobs/runHhPageAgentJob.test.ts",
    "src/desktop/electronRuntimePorts.test.ts",
    "src/desktop/pageAgentProtocol.test.ts",
  ]);
  return [
    {
      evidenceId: "accepted_submit_product_contract_tests",
      scenarioId: "scenario_response_safety_fail_closed",
      releaseGateId: "accepted_submit_evidence",
      proofSurface: "product_contract_unit_evidence",
      state: productPassed ? "accepted" : "blocked",
      validationRuleId: "response_submit_boundary_tests",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "accepted_submit_adapter_contract_tests",
      scenarioId: "scenario_response_safety_fail_closed",
      releaseGateId: "accepted_submit_evidence",
      proofSurface: "adapter_contract_evidence",
      state: adapterPassed ? "accepted" : "blocked",
      validationRuleId: "hh_submit_electron_page_agent_tests",
      validated: true,
      createdAt,
    },
  ];
}

export function buildAuthoritativeLedgersEvidence(productRoot: string, createdAt: string): AcceptanceEvidenceRecord[] {
  const productPassed = runProductSmoke(productRoot, "scripts/smoke/runtimeTruthBoundarySmoke.ts");
  const adapterPassed = runVitest(productRoot, [
    "src/runtime/__tests__/hhPortContract.test.ts",
    "src/runtime/__tests__/aiProviderPortContract.test.ts",
  ]);
  return [
    {
      evidenceId: "authoritative_ledgers_product_contract_smoke",
      scenarioId: "scenario_runtime_truth_authoritative_projection",
      releaseGateId: "authoritative_ledgers_and_projection",
      proofSurface: "product_contract_unit_evidence",
      state: productPassed ? "accepted" : "blocked",
      validationRuleId: "runtime_truth_boundary_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "authoritative_ledgers_adapter_contract_tests",
      scenarioId: "scenario_runtime_truth_authoritative_projection",
      releaseGateId: "authoritative_ledgers_and_projection",
      proofSurface: "adapter_contract_evidence",
      state: adapterPassed ? "accepted" : "blocked",
      validationRuleId: "hh_and_ai_provider_port_contract_tests",
      validated: true,
      createdAt,
    },
  ];
}

export function buildResultsAndFinalReportEvidence(productRoot: string, createdAt: string): AcceptanceEvidenceRecord[] {
  const productPassed = runProductSmoke(productRoot, "scripts/smoke/interfaceRuntimeTruthResultsSmoke.ts");
  return [
    {
      evidenceId: "results_final_report_runtime_truth_product_smoke",
      scenarioId: "scenario_results_exports_and_final_report_authoritative",
      proofSurface: "product_contract_unit_evidence",
      state: productPassed ? "accepted" : "blocked",
      validationRuleId: "interface_runtime_truth_results_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "results_final_report_runtime_truth_synthetic_artifact_smoke",
      scenarioId: "scenario_results_exports_and_final_report_authoritative",
      proofSurface: "synthetic_harness_evidence",
      state: productPassed ? "harness_observed" : "blocked",
      validationRuleId: "interface_runtime_truth_results_export_journal_smoke",
      validated: true,
      createdAt,
    },
  ];
}

export function buildHhCollectionQueueFreezeEvidence(productRoot: string, createdAt: string): AcceptanceEvidenceRecord[] {
  const productPassed = runProductSmoke(productRoot, "scripts/smoke/hhQueueFreezeSmoke.ts")
    && runProductSmoke(productRoot, "scripts/smoke/hhSearchCollectionModelSmoke.ts");
  const adapterPassed = runProductSmoke(productRoot, "scripts/smoke/hhSearchDomReaderSmoke.ts");
  const savedFixturePassed = runProductSmoke(productRoot, "scripts/smoke/hhFixtureCorpusSmoke.ts");
  const hhFixtureDetails = fixtureCorpusEvidenceDetails("hh");
  return [
    {
      evidenceId: "hh_collection_queue_freeze_product_smoke",
      scenarioId: "scenario_hh_collection_and_queue_freeze",
      proofSurface: "product_contract_unit_evidence",
      state: productPassed ? "accepted" : "blocked",
      validationRuleId: "hh_collection_model_queue_freeze_smokes",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "hh_collection_search_dom_adapter_smoke",
      scenarioId: "scenario_hh_collection_and_queue_freeze",
      proofSurface: "adapter_contract_evidence",
      state: adapterPassed ? "accepted" : "blocked",
      validationRuleId: "hh_search_dom_reader_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "hh_collection_fixture_corpus_smoke",
      scenarioId: "scenario_hh_collection_and_queue_freeze",
      proofSurface: "saved_fixture_evidence",
      state: savedFixturePassed ? "fixture_verified" : "blocked",
      validationRuleId: "hh_fixture_corpus_smoke",
      ...hhFixtureDetails,
      validated: true,
      createdAt,
    },
  ];
}

export function buildResponsePacingScheduleEvidence(productRoot: string, createdAt: string): AcceptanceEvidenceRecord[] {
  const productPassed = runProductSmoke(productRoot, "scripts/smoke/hhResponsePacingSmoke.ts");
  const adapterPassed = runProductSmoke(productRoot, "scripts/smoke/hhResponseSafetySubmitEvidenceSmoke.ts");
  return [
    {
      evidenceId: "response_pacing_schedule_product_smoke",
      scenarioId: "scenario_response_pacing_schedule_limits",
      proofSurface: "product_contract_unit_evidence",
      state: productPassed ? "accepted" : "blocked",
      validationRuleId: "hh_response_pacing_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "response_pacing_response_safety_adapter_smoke",
      scenarioId: "scenario_response_pacing_schedule_limits",
      proofSurface: "adapter_contract_evidence",
      state: adapterPassed ? "accepted" : "blocked",
      validationRuleId: "hh_response_safety_submit_evidence_smoke",
      validated: true,
      createdAt,
    },
  ];
}

export function buildWorkspaceArtifactsAndDataDeleteEvidence(productRoot: string, createdAt: string): AcceptanceEvidenceRecord[] {
  const productPassed = runProductSmoke(productRoot, "scripts/smoke/workspaceArtifactsDataDeleteSmoke.ts");
  return [
    {
      evidenceId: "workspace_artifacts_data_delete_product_smoke",
      scenarioId: "scenario_workspace_artifacts_and_local_data_delete",
      proofSurface: "product_contract_unit_evidence",
      state: productPassed ? "accepted" : "blocked",
      validationRuleId: "workspace_artifacts_data_delete_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "workspace_artifacts_relative_path_risk_smoke",
      scenarioId: "scenario_workspace_artifacts_and_local_data_delete",
      proofSurface: "implementation_risk_evidence",
      state: productPassed ? "accepted" : "blocked",
      validationRuleId: "workspace_artifacts_data_delete_smoke",
      validated: true,
      createdAt,
    },
  ];
}

export function buildUiAccessibilityCopyContractEvidence(productRoot: string, createdAt: string): AcceptanceEvidenceRecord[] {
  const syntheticPassed = runProductSmoke(productRoot, "scripts/smoke/uiAccessibilityCopyContractSmoke.ts");
  return [
    {
      evidenceId: "ui_accessibility_copy_contract_static_smoke",
      scenarioId: "scenario_ui_accessibility_design_copy_contract",
      proofSurface: "synthetic_harness_evidence",
      state: syntheticPassed ? "harness_observed" : "blocked",
      validationRuleId: "ui_accessibility_copy_contract_smoke",
      validated: true,
      createdAt,
    },
  ];
}

export function buildNativeTestAnsweringBoundaryEvidence(productRoot: string, createdAt: string): AcceptanceEvidenceRecord[] {
  const controlledFillPassed = runProductSmoke(productRoot, "scripts/smoke/hhLayer24ControlledFillSmoke.ts");
  const promptAssetPassed = runProductSmoke(productRoot, "scripts/smoke/deepseekPromptAssetsSmoke.ts");
  const productPassed = controlledFillPassed && promptAssetPassed;
  const nativeFixtureDetails = fixtureCorpusSubsetEvidenceDetails("hh", (folder) => folder.includes("native_test"), "hh_native_test_fixture_corpus");
  return [
    {
      evidenceId: "native_test_answering_product_contract_smoke",
      scenarioId: "scenario_native_test_answering_boundary",
      releaseGateId: "native_test_answering_boundary",
      proofSurface: "product_contract_unit_evidence",
      state: productPassed ? "accepted" : "blocked",
      validationRuleId: "hh_native_test_fill_and_deepseek_prompt_asset_smokes",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "native_test_answering_adapter_contract_smoke",
      scenarioId: "scenario_native_test_answering_boundary",
      releaseGateId: "native_test_answering_boundary",
      proofSurface: "adapter_contract_evidence",
      state: controlledFillPassed ? "accepted" : "blocked",
      validationRuleId: "hh_layer24_controlled_fill_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "native_test_answering_saved_fixture_smoke",
      scenarioId: "scenario_native_test_answering_boundary",
      releaseGateId: "native_test_answering_boundary",
      proofSurface: "saved_fixture_evidence",
      state: nativeFixtureDetails.fixtureVerified ? "fixture_verified" : "blocked",
      validationRuleId: "hh_native_test_fixture_corpus_smoke",
      fixtureName: nativeFixtureDetails.fixtureName,
      operatorNote: nativeFixtureDetails.operatorNote,
      validated: true,
      createdAt,
    },
  ];
}

export function buildFollowupLetterAttachmentBoundaryEvidence(productRoot: string, createdAt: string): AcceptanceEvidenceRecord[] {
  const followupPassed = runProductSmoke(productRoot, "scripts/smoke/hhResponseSurfaceReadOnlySmoke.ts");
  const savedFixturePassed = runProductSmoke(productRoot, "scripts/smoke/hhResponseSafetySubmitEvidenceSmoke.ts");
  return [
    {
      evidenceId: "followup_letter_attachment_product_contract_smoke",
      scenarioId: "scenario_followup_letter_attachment_boundary",
      releaseGateId: "followup_letter_attachment_boundary",
      proofSurface: "product_contract_unit_evidence",
      state: followupPassed ? "accepted" : "blocked",
      validationRuleId: "hh_response_surface_followup_fill_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "followup_letter_attachment_adapter_contract_smoke",
      scenarioId: "scenario_followup_letter_attachment_boundary",
      releaseGateId: "followup_letter_attachment_boundary",
      proofSurface: "adapter_contract_evidence",
      state: followupPassed ? "accepted" : "blocked",
      validationRuleId: "hh_response_surface_followup_dom_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "followup_letter_attachment_adapter_mini_fixture_contract_smoke",
      scenarioId: "scenario_followup_letter_attachment_boundary",
      releaseGateId: "followup_letter_attachment_boundary",
      proofSurface: "adapter_contract_evidence",
      state: followupPassed ? "accepted" : "blocked",
      validationRuleId: "hh_response_surface_followup_mini_fixture_contract_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "followup_letter_attachment_saved_fixture_smoke",
      scenarioId: "scenario_followup_letter_attachment_boundary",
      releaseGateId: "followup_letter_attachment_boundary",
      proofSurface: "saved_fixture_evidence",
      state: savedFixturePassed ? "fixture_verified" : "blocked",
      validationRuleId: "hh_response_surface_followup_saved_fixture_smoke",
      fixtureName: "hh_response_followup_cover_letter_surface_after_immediate_send;hh_response_immediate_send_before_cover_letter_surface;hh_response_followup_cover_letter_attached_success",
      operatorNote: "Saved hh.ru response fixtures verify post-submit follow-up letter surface detection and attached-success evidence. Browser and live proof remain required.",
      validated: true,
      createdAt,
    },
  ];
}

export function buildResumeUpkeepBoundaryEvidence(productRoot: string, createdAt: string): AcceptanceEvidenceRecord[] {
  const productPassed = runVitest(productRoot, ["src/runtime/__tests__/ministriesOwnership.test.ts"]);
  const adapterPassed = runProductSmoke(productRoot, "scripts/smoke/hhResumeBlockerSmoke.ts");
  const fixturePassed = runProductSmoke(productRoot, "scripts/smoke/hhFixtureCorpusSmoke.ts");
  const hhFixtureDetails = fixtureCorpusEvidenceDetails("hh");
  return [
    {
      evidenceId: "resume_upkeep_product_contract_tests",
      scenarioId: "scenario_resume_upkeep_boundary",
      releaseGateId: "resume_upkeep_boundary",
      proofSurface: "product_contract_unit_evidence",
      state: productPassed ? "accepted" : "blocked",
      validationRuleId: "resume_upkeep_ministry_ownership_tests",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "resume_upkeep_adapter_contract_smoke",
      scenarioId: "scenario_resume_upkeep_boundary",
      releaseGateId: "resume_upkeep_boundary",
      proofSurface: "adapter_contract_evidence",
      state: adapterPassed ? "accepted" : "blocked",
      validationRuleId: "hh_resume_blocker_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "resume_upkeep_saved_fixture_corpus_smoke",
      scenarioId: "scenario_resume_upkeep_boundary",
      releaseGateId: "resume_upkeep_boundary",
      proofSurface: "saved_fixture_evidence",
      state: fixturePassed ? "fixture_verified" : "blocked",
      validationRuleId: "hh_fixture_corpus_smoke",
      ...hhFixtureDetails,
      validated: true,
      createdAt,
    },
  ];
}

export function buildCompanionMarketBoundaryEvidence(productRoot: string, externalHarnessEvidence: AcceptanceEvidenceRecord[], createdAt: string): AcceptanceEvidenceRecord[] {
  const ownershipPassed = runVitest(productRoot, ["src/runtime/__tests__/ministriesOwnership.test.ts"]);
  const promptAssetsPassed = runProductSmoke(productRoot, "scripts/smoke/deepseekPromptAssetsSmoke.ts");
  const resultsProjectionPassed = runProductSmoke(productRoot, "scripts/smoke/interfaceRuntimeTruthResultsSmoke.ts");
  const companionMarketFixturePassed = runProductSmoke(productRoot, "scripts/smoke/deepseekCompanionMarketFixtureContractsSmoke.ts");
  const productPassed = ownershipPassed && resultsProjectionPassed;
  const companionBrowser = findDesktopBrowserEvidence(externalHarnessEvidence, "scenario_companion_ai_boundary", "companion_ai_boundary");
  const marketBrowser = findDesktopBrowserEvidence(externalHarnessEvidence, "scenario_market_intelligence_boundary", "market_intelligence_boundary");
  return [
    {
      evidenceId: "companion_ai_product_contract_tests",
      scenarioId: "scenario_companion_ai_boundary",
      releaseGateId: "companion_ai_boundary",
      proofSurface: "product_contract_unit_evidence",
      state: productPassed ? "accepted" : "blocked",
      validationRuleId: "companion_projection_and_report_contracts",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "companion_ai_adapter_prompt_assets_smoke",
      scenarioId: "scenario_companion_ai_boundary",
      releaseGateId: "companion_ai_boundary",
      proofSurface: "adapter_contract_evidence",
      state: promptAssetsPassed ? "accepted" : "blocked",
      validationRuleId: "deepseek_companion_prompt_assets_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "companion_ai_saved_fixture_contracts_smoke",
      scenarioId: "scenario_companion_ai_boundary",
      releaseGateId: "companion_ai_boundary",
      proofSurface: "saved_fixture_evidence",
      state: companionMarketFixturePassed ? "fixture_verified" : "blocked",
      validationRuleId: "deepseek_companion_market_fixture_contracts_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "companion_ai_browser_runtime_projection",
      scenarioId: "scenario_companion_ai_boundary",
      releaseGateId: "companion_ai_boundary",
      proofSurface: "browser_ui_evidence",
      state: companionBrowser ? "browser_verified" : "blocked",
      artifactPath: companionBrowser?.artifactPath,
      browserRunId: companionBrowser?.browserRunId,
      harnessRunId: companionBrowser?.harnessRunId,
      validationRuleId: "electron_desktop_companion_ai_runtime_projection",
      targetProfile: "electron_desktop",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "market_intelligence_product_contract_tests",
      scenarioId: "scenario_market_intelligence_boundary",
      releaseGateId: "market_intelligence_boundary",
      proofSurface: "product_contract_unit_evidence",
      state: productPassed ? "accepted" : "blocked",
      validationRuleId: "market_projection_and_report_contracts",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "market_intelligence_adapter_prompt_assets_smoke",
      scenarioId: "scenario_market_intelligence_boundary",
      releaseGateId: "market_intelligence_boundary",
      proofSurface: "adapter_contract_evidence",
      state: promptAssetsPassed ? "accepted" : "blocked",
      validationRuleId: "deepseek_market_prompt_assets_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "market_intelligence_saved_fixture_contracts_smoke",
      scenarioId: "scenario_market_intelligence_boundary",
      releaseGateId: "market_intelligence_boundary",
      proofSurface: "saved_fixture_evidence",
      state: companionMarketFixturePassed ? "fixture_verified" : "blocked",
      validationRuleId: "deepseek_companion_market_fixture_contracts_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "market_intelligence_browser_runtime_projection",
      scenarioId: "scenario_market_intelligence_boundary",
      releaseGateId: "market_intelligence_boundary",
      proofSurface: "browser_ui_evidence",
      state: marketBrowser ? "browser_verified" : "blocked",
      artifactPath: marketBrowser?.artifactPath,
      browserRunId: marketBrowser?.browserRunId,
      harnessRunId: marketBrowser?.harnessRunId,
      validationRuleId: "electron_desktop_market_intelligence_runtime_projection",
      targetProfile: "electron_desktop",
      validated: true,
      createdAt,
    },
  ];
}

export function buildHostLiveSmokeReleaseEvidence(
  productRoot: string,
  externalLiveSmokeEvidence: AcceptanceEvidenceRecord[],
  createdAt: string,
): AcceptanceEvidenceRecord[] {
  return buildLiveSmokeBoundaryEvidence(productRoot, externalLiveSmokeEvidence, createdAt);
}

function buildLiveSmokeBoundaryEvidence(productRoot: string, externalLiveSmokeEvidence: AcceptanceEvidenceRecord[], createdAt: string): AcceptanceEvidenceRecord[] {
  const productPassed = runProductSmoke(productRoot, "scripts/smoke/hhLiveSmokeBoundarySmoke.ts")
    && runProductSmoke(productRoot, "scripts/smoke/deepseekLiveSmokeBoundarySmoke.ts");
  const hhLive = findLiveBoundaryEvidence(externalLiveSmokeEvidence, "live_smoke_evidence", "hh");
  const deepSeekLive = findLiveBoundaryEvidence(externalLiveSmokeEvidence, "live_smoke_evidence", "deepseek");
  const hhBrowser = findLiveBoundaryEvidence(externalLiveSmokeEvidence, "browser_ui_evidence", "hh");
  const deepSeekBrowser = findLiveBoundaryEvidence(externalLiveSmokeEvidence, "browser_ui_evidence", "deepseek");
  const livePassed = Boolean(hhLive && deepSeekLive);
  const browserPassed = Boolean(hhBrowser && deepSeekBrowser);
  return [
    {
      evidenceId: "live_smoke_boundary_product_smoke",
      scenarioId: "scenario_harness_live_smoke_and_release_verdict",
      releaseGateId: "live_smoke_boundary",
      proofSurface: "product_contract_unit_evidence",
      state: productPassed ? "accepted" : "blocked",
      validationRuleId: "hh_and_deepseek_live_smoke_boundary_smokes",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "live_smoke_boundary_browser_evidence",
      scenarioId: "scenario_harness_live_smoke_and_release_verdict",
      releaseGateId: "live_smoke_boundary",
      proofSurface: "browser_ui_evidence",
      targetProfile: "electron_desktop",
      state: browserPassed ? "browser_verified" : "blocked",
      artifactPath: hhBrowser?.artifactPath ?? deepSeekBrowser?.artifactPath,
      browserRunId: [hhBrowser?.browserRunId, deepSeekBrowser?.browserRunId].filter(Boolean).join("+") || undefined,
      validationRuleId: "hh_and_deepseek_current_browser_live_smoke_evidence",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "live_smoke_boundary_live_evidence",
      scenarioId: "scenario_harness_live_smoke_and_release_verdict",
      releaseGateId: "live_smoke_boundary",
      proofSurface: "live_smoke_evidence",
      targetProfile: "electron_desktop",
      state: livePassed ? "live_verified" : "blocked",
      artifactPath: hhLive?.artifactPath ?? deepSeekLive?.artifactPath,
      browserRunId: [hhLive?.browserRunId, deepSeekLive?.browserRunId].filter(Boolean).join("+") || undefined,
      liveSmokeNote: livePassed ? "Current visible hh.ru and DeepSeek samples were both validated by live smoke boundary scripts." : "Live proof remains missing until both hh.ru and DeepSeek current-browser samples are validated.",
      validationRuleId: "hh_and_deepseek_current_live_smoke_evidence",
      validated: true,
      createdAt,
    },
  ];
}

export function buildAiConsentGateEvidence(productRoot: string, createdAt: string): AcceptanceEvidenceRecord[] {
  const productPassed = runProductSmoke(productRoot, "scripts/smoke/hhAiHandoffStagesSmoke.ts");
  const adapterPassed = runVitest(productRoot, ["src/runtime/__tests__/aiProviderPortContract.test.ts"]);
  return [
    {
      evidenceId: "ai_consent_product_contract_smoke",
      scenarioId: "scenario_deepseek_consent_handoff_chronology",
      releaseGateId: "ai_consent_before_provider_transfer",
      proofSurface: "product_contract_unit_evidence",
      state: productPassed ? "accepted" : "blocked",
      validationRuleId: "hh_ai_handoff_stages_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "ai_consent_adapter_contract_test",
      scenarioId: "scenario_deepseek_consent_handoff_chronology",
      releaseGateId: "ai_consent_before_provider_transfer",
      proofSurface: "adapter_contract_evidence",
      state: adapterPassed ? "accepted" : "blocked",
      validationRuleId: "ai_provider_port_contract_test",
      validated: true,
      createdAt,
    },
  ];
}

export function buildDeepSeekLocalContractEvidence(productRoot: string, createdAt: string): AcceptanceEvidenceRecord[] {
  const promptAssetsPassed = runProductSmoke(productRoot, "scripts/smoke/deepseekPromptAssetsSmoke.ts");
  const freshChatProductPassed = runVitest(productRoot, ["src/runtime/__tests__/hhAiStageCommand.test.ts"]);
  const freshChatAdapterPassed = runProductSmoke(productRoot, "scripts/smoke/deepseekFreshChatSettingsFixtureSmoke.ts");
  const adapterContractsPassed = runProductSmoke(productRoot, "scripts/smoke/deepseekAdapterContractsSmoke.ts");
  const parserProductPassed = runVitest(productRoot, ["src/prompts/parsers/__tests__/aiStageParsers.test.ts"]);
  const stage0ProductPassed = runVitest(productRoot, [
    "src/prompts/parsers/__tests__/aiStageParsers.test.ts",
    "src/runtime/__tests__/promptInjectionStage0Workflow.test.ts",
  ]);
  const bindingProductPassed = runVitest(productRoot, [
    "src/runtime/__tests__/deepSeekPageBinding.test.ts",
    "src/runtime/__tests__/hhAiStageCommand.test.ts",
  ]);
  const refusalProductPassed = runVitest(productRoot, [
    "src/runtime/__tests__/hhAiStageCommand.test.ts",
    "src/runtime/__tests__/providerHealthEscalation.test.ts",
  ]);
  const chronologyAdapterPassed = runProductSmoke(productRoot, "scripts/smoke/deepseekChronologySmoke.ts");
  const fixtureCorpusPassed = runProductSmoke(productRoot, "scripts/smoke/deepseekFixtureCorpusSmoke.ts");
  const stageFixtureContractsPassed = runProductSmoke(productRoot, "scripts/smoke/deepseekStageFixtureContractsSmoke.ts");
  const deepSeekFixtureDetails = fixtureCorpusEvidenceDetails("deepseek");
  return [
    {
      evidenceId: "deepseek_prompt_assets_product_smoke",
      scenarioId: "scenario_deepseek_consent_handoff_chronology",
      releaseGateId: "deepseek_author_approved_prompt_assets",
      proofSurface: "product_contract_unit_evidence",
      state: promptAssetsPassed ? "accepted" : "blocked",
      validationRuleId: "deepseek_prompt_assets_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "deepseek_prompt_assets_adapter_smoke",
      scenarioId: "scenario_deepseek_consent_handoff_chronology",
      releaseGateId: "deepseek_author_approved_prompt_assets",
      proofSurface: "adapter_contract_evidence",
      state: promptAssetsPassed ? "accepted" : "blocked",
      validationRuleId: "deepseek_prompt_assets_render_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "deepseek_fresh_chat_settings_product_tests",
      scenarioId: "scenario_deepseek_consent_handoff_chronology",
      releaseGateId: "deepseek_fresh_chat_and_settings_verified",
      proofSurface: "product_contract_unit_evidence",
      state: freshChatProductPassed ? "accepted" : "blocked",
      validationRuleId: "hh_ai_stage_fresh_chat_setup_tests",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "deepseek_fresh_chat_settings_adapter_fixture_smoke",
      scenarioId: "scenario_deepseek_consent_handoff_chronology",
      releaseGateId: "deepseek_fresh_chat_and_settings_verified",
      proofSurface: "adapter_contract_evidence",
      state: freshChatAdapterPassed ? "accepted" : "blocked",
      validationRuleId: "deepseek_fresh_chat_settings_fixture_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "deepseek_stage_parser_product_tests",
      scenarioId: "scenario_deepseek_consent_handoff_chronology",
      releaseGateId: "deepseek_stage_parser_contracts",
      proofSurface: "product_contract_unit_evidence",
      state: parserProductPassed ? "accepted" : "blocked",
      validationRuleId: "ai_stage_parsers_test",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "deepseek_stage_parser_adapter_smoke",
      scenarioId: "scenario_deepseek_consent_handoff_chronology",
      releaseGateId: "deepseek_stage_parser_contracts",
      proofSurface: "adapter_contract_evidence",
      state: adapterContractsPassed ? "accepted" : "blocked",
      validationRuleId: "deepseek_adapter_contracts_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "deepseek_stage_parser_saved_fixture_smoke",
      scenarioId: "scenario_deepseek_consent_handoff_chronology",
      releaseGateId: "deepseek_stage_parser_contracts",
      proofSurface: "saved_fixture_evidence",
      state: stageFixtureContractsPassed ? "fixture_verified" : "blocked",
      validationRuleId: "deepseek_stage_fixture_contracts_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "deepseek_stage0_product_tests",
      scenarioId: "scenario_deepseek_consent_handoff_chronology",
      releaseGateId: "deepseek_stage0_prompt_injection_sanitizer",
      proofSurface: "product_contract_unit_evidence",
      state: stage0ProductPassed ? "accepted" : "blocked",
      validationRuleId: "stage0_prompt_injection_sanitize_parser_and_workflow_tests",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "deepseek_stage0_adapter_smoke",
      scenarioId: "scenario_deepseek_consent_handoff_chronology",
      releaseGateId: "deepseek_stage0_prompt_injection_sanitizer",
      proofSurface: "adapter_contract_evidence",
      state: adapterContractsPassed ? "accepted" : "blocked",
      validationRuleId: "deepseek_adapter_contracts_stage0_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "deepseek_stage0_saved_fixture_smoke",
      scenarioId: "scenario_deepseek_consent_handoff_chronology",
      releaseGateId: "deepseek_stage0_prompt_injection_sanitizer",
      proofSurface: "saved_fixture_evidence",
      state: stageFixtureContractsPassed ? "fixture_verified" : "blocked",
      validationRuleId: "deepseek_stage_fixture_contracts_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "deepseek_binding_retry_product_tests",
      scenarioId: "scenario_deepseek_consent_handoff_chronology",
      releaseGateId: "deepseek_bound_answer_and_same_chat_retry",
      proofSurface: "product_contract_unit_evidence",
      state: bindingProductPassed ? "accepted" : "blocked",
      validationRuleId: "deepseek_page_binding_and_stage_command_tests",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "deepseek_binding_retry_adapter_smoke",
      scenarioId: "scenario_deepseek_consent_handoff_chronology",
      releaseGateId: "deepseek_bound_answer_and_same_chat_retry",
      proofSurface: "adapter_contract_evidence",
      state: chronologyAdapterPassed ? "accepted" : "blocked",
      validationRuleId: "deepseek_chronology_smoke",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "deepseek_binding_retry_saved_fixture_smoke",
      scenarioId: "scenario_deepseek_consent_handoff_chronology",
      releaseGateId: "deepseek_bound_answer_and_same_chat_retry",
      proofSurface: "saved_fixture_evidence",
      state: fixtureCorpusPassed ? "fixture_verified" : "blocked",
      validationRuleId: "deepseek_fixture_corpus_smoke",
      ...deepSeekFixtureDetails,
      validated: true,
      createdAt,
    },
    {
      evidenceId: "deepseek_refusal_provider_health_product_tests",
      scenarioId: "scenario_deepseek_consent_handoff_chronology",
      releaseGateId: "deepseek_refusal_and_provider_health",
      proofSurface: "product_contract_unit_evidence",
      state: refusalProductPassed ? "accepted" : "blocked",
      validationRuleId: "deepseek_refusal_and_provider_health_tests",
      validated: true,
      createdAt,
    },
    {
      evidenceId: "deepseek_refusal_saved_fixture_smoke",
      scenarioId: "scenario_deepseek_consent_handoff_chronology",
      releaseGateId: "deepseek_refusal_and_provider_health",
      proofSurface: "saved_fixture_evidence",
      state: fixtureCorpusPassed ? "fixture_verified" : "blocked",
      validationRuleId: "deepseek_fixture_corpus_smoke",
      ...deepSeekFixtureDetails,
      validated: true,
      createdAt,
    },
    {
      evidenceId: "deepseek_refusal_provider_health_adapter_smoke",
      scenarioId: "scenario_deepseek_consent_handoff_chronology",
      releaseGateId: "deepseek_refusal_and_provider_health",
      proofSurface: "adapter_contract_evidence",
      state: adapterContractsPassed ? "accepted" : "blocked",
      validationRuleId: "deepseek_adapter_contracts_refusal_provider_smoke",
      validated: true,
      createdAt,
    },
  ];
}

function findLiveBoundaryEvidence(records: AcceptanceEvidenceRecord[], proofSurface: "browser_ui_evidence" | "live_smoke_evidence", domain: "hh" | "deepseek"): AcceptanceEvidenceRecord | undefined {
  const boundaryRules = domain === "hh"
    ? new Set(["hh_collect_live_smoke_boundary", "hh_vacancy_live_smoke_boundary", "hh_response_surface_live_smoke_boundary", "hh_resume_inventory_live_smoke_boundary"])
    : new Set(["deepseek_fresh_settings_live_smoke_boundary"]);
  return records.find((record) =>
    record.proofSurface === proofSurface &&
    record.targetProfile === "electron_desktop" &&
    record.validated &&
    typeof record.validationRuleId === "string" &&
    boundaryRules.has(record.validationRuleId) &&
    (proofSurface === "browser_ui_evidence" ? record.state === "browser_verified" : record.state === "live_verified"),
  );
}

function fixtureCorpusEvidenceDetails(domain: FixtureCorpusDomain): Pick<AcceptanceEvidenceRecord, "fixtureName" | "operatorNote"> {
  try {
    const manifest = cachedFixtureCorpusManifest();
    const rows = manifest.rows.filter((row) => row.domain === domain && row.required);
    const blockingRows = rows.filter((row) => row.blockingReasons.length > 0);
    if (blockingRows.length === 0) {
      return {
        fixtureName: `${domain}_fixture_corpus:${rows.length}_required_folders_verified`,
        operatorNote: `Fixture corpus manifest checked ${rows.length} required ${domain} folders; no blocking rows.`,
      };
    }
    const blockers = blockingRows
      .map((row) => `${row.folder}(${row.blockingReasons.join("+")}; expected=${row.expectedState ?? "missing"}; actual=${row.actualClassifications.join("|") || "missing"})`)
      .join("; ");
    return {
      fixtureName: blockers.slice(0, 900),
      operatorNote: `Fixture corpus manifest blocked ${blockingRows.length}/${rows.length} required ${domain} folders: ${blockers}`.slice(0, 1800),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      fixtureName: `${domain}_fixture_corpus_manifest_unavailable`,
      operatorNote: `Fixture corpus manifest unavailable: ${message}`,
    };
  }
}

function fixtureCorpusSubsetEvidenceDetails(
  domain: FixtureCorpusDomain,
  folderMatches: (folder: string) => boolean,
  label: string,
): Pick<AcceptanceEvidenceRecord, "fixtureName" | "operatorNote"> & { fixtureVerified: boolean } {
  try {
    const manifest = buildFixtureCorpusManifest({ fixtureRoot: resolveSavedFixtureRoot(), folderFilter: folderMatches });
    const rows = manifest.rows.filter((row) => row.domain === domain && row.required);
    const blockingRows = rows.filter((row) => row.blockingReasons.length > 0);
    if (rows.length > 0 && blockingRows.length === 0) {
      return {
        fixtureVerified: true,
        fixtureName: `${label}:${rows.length}_required_folders_verified`,
        operatorNote: `Fixture corpus manifest checked ${rows.length} required ${domain} folders for ${label}; no blocking rows.`,
      };
    }
    const blockers = blockingRows
      .map((row) => `${row.folder}(${row.blockingReasons.join("+")}; expected=${row.expectedState ?? "missing"}; actual=${row.actualClassifications.join("|") || "missing"})`)
      .join("; ");
    const reason = rows.length === 0 ? `no required ${domain} folders matched ${label}` : blockers;
    return {
      fixtureVerified: false,
      fixtureName: `${label}:${rows.length}_required_folders_checked`,
      operatorNote: `Fixture corpus manifest blocked ${blockingRows.length}/${rows.length} required ${domain} folders for ${label}: ${reason}`.slice(0, 1800),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      fixtureVerified: false,
      fixtureName: `${label}_manifest_unavailable`,
      operatorNote: `Fixture corpus manifest unavailable for ${label}: ${message}`,
    };
  }
}

let fixtureCorpusManifestCache: { fixtureRoot: string; manifest: FixtureCorpusManifest } | undefined;

function cachedFixtureCorpusManifest(): FixtureCorpusManifest {
  const fixtureRoot = resolveSavedFixtureRoot();
  if (fixtureCorpusManifestCache?.fixtureRoot !== fixtureRoot) {
    fixtureCorpusManifestCache = {
      fixtureRoot,
      manifest: buildFixtureCorpusManifest({ fixtureRoot }),
    };
  }
  return fixtureCorpusManifestCache.manifest;
}

function findDesktopBrowserEvidence(records: AcceptanceEvidenceRecord[], scenarioId: string, releaseGateId?: string): AcceptanceEvidenceRecord | undefined {
  return records.find((record) =>
    record.scenarioId === scenarioId &&
    (releaseGateId === undefined || record.releaseGateId === releaseGateId) &&
    record.proofSurface === "browser_ui_evidence" &&
    record.targetProfile === "electron_desktop" &&
    record.state === "browser_verified" &&
    record.validated === true &&
    typeof record.artifactPath === "string" &&
    typeof record.harnessRunId === "string",
  );
}

function runProductSmoke(productRoot: string, smokeScript: string): boolean {
  const cacheKey = `${resolve(productRoot)}\u0000${smokeScript}`;
  const cached = productSmokeResultCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const tsxEntry = resolve(productRoot, "node_modules", "tsx", "dist", "cli.mjs");
  if (!existsSync(tsxEntry)) {
    productSmokeResultCache.set(cacheKey, false);
    return false;
  }
  const child = spawnSync(process.execPath, [tsxEntry, smokeScript], {
    cwd: productRoot,
    encoding: "utf8",
  });
  const passed = child.status === 0;
  productSmokeResultCache.set(cacheKey, passed);
  return passed;
}

function runVitest(productRoot: string, testPaths: string[]): boolean {
  const cacheKey = `${resolve(productRoot)}\u0000${testPaths.join("\u0000")}`;
  const cached = vitestResultCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const vitestEntry = resolve(productRoot, "node_modules", "vitest", "vitest.mjs");
  if (!existsSync(vitestEntry)) {
    vitestResultCache.set(cacheKey, false);
    return false;
  }
  const child = spawnSync(process.execPath, [vitestEntry, "run", ...testPaths], {
    cwd: productRoot,
    encoding: "utf8",
  });
  const passed = child.status === 0;
  vitestResultCache.set(cacheKey, passed);
  return passed;
}

const productSmokeResultCache = new Map<string, boolean>();
const vitestResultCache = new Map<string, boolean>();

function isAcceptanceEvidenceRecord(record: unknown): record is AcceptanceEvidenceIndexRecord {
  if (!record || typeof record !== "object") return false;
  const value = record as Record<string, unknown>;
  return typeof value.evidenceId === "string"
    && typeof value.proofSurface === "string"
    && typeof value.state === "string"
    && typeof value.createdAt === "string"
    && typeof value.validated === "boolean";
}

function isTrustedLiveSmokeEvidenceRecord(record: unknown, workspaceRoot: string, now: number): record is AcceptanceEvidenceRecord {
  if (!isAcceptanceEvidenceRecord(record)) return false;
  const value = record as Record<string, unknown>;
  if (value.validated !== true || typeof value.releaseGateId !== "string" || typeof value.scenarioId !== "string" || !freshTimestamp(value.createdAt, now, LIVE_EVIDENCE_MAX_AGE_MS)) return false;
  if (value.targetProfile !== "electron_desktop") return false;
  if (!evidenceAuthorityMatches(value, currentAcceptanceEvidenceAuthority(), false)) return false;
  if (value.proofSurface === "manual_account_evidence") return isTrustedManualAccountEvidenceRecord(value, workspaceRoot);
  const rule = liveSmokeEvidenceRule(value);
  if (!rule) return false;
  if (!hasTrustedLiveContext(value, rule, workspaceRoot)) return false;
  if (typeof value.artifactPath !== "string" || !evidenceArtifactHashMatches(workspaceRoot, value.artifactPath, value.artifactSha256)) return false;
  if (value.proofSurface === "live_smoke_evidence") {
    return value.state === "live_verified"
      && typeof value.browserRunId === "string"
      && value.browserRunId.trim().length > 0
      && typeof value.liveSmokeNote === "string"
      && value.liveSmokeNote.trim().length >= 20;
  }
  if (value.proofSurface === "browser_ui_evidence") {
    return value.state === "browser_verified"
      && isBrowserMediaArtifactPath(value.artifactPath)
      && typeof value.browserRunId === "string"
      && value.browserRunId.trim().length > 0;
  }
  return false;
}

function isTrustedManualAccountEvidenceRecord(value: Record<string, unknown>, workspaceRoot: string): value is AcceptanceEvidenceRecord {
  const rule = manualAccountEvidenceRule(value);
  if (!rule) return false;
  return value.state === "manual_account_verified"
    && typeof value.artifactPath === "string"
    && evidenceArtifactHashMatches(workspaceRoot, value.artifactPath, value.artifactSha256)
    && typeof value.currentUrl === "string"
    && currentUrlMatchesHost(value.currentUrl, rule.hostKind)
    && typeof value.operatorNote === "string"
    && value.operatorNote.trim().length >= 10
    && typeof value.manualAccountNote === "string"
    && value.manualAccountNote.trim().length >= 20
    && value.manualAccountState === rule.manualAccountState;
}

function isTrustedHarnessEvidenceRecord(record: unknown, workspaceRoot: string, now: number): record is AcceptanceEvidenceRecord {
  if (!isAcceptanceEvidenceRecord(record)) return false;
  const value = record as Record<string, unknown>;
  if (value.validated !== true || typeof value.createdAt !== "string" || !freshTimestamp(value.createdAt, now, HARNESS_EVIDENCE_MAX_AGE_MS)) return false;
  if (!evidenceAuthorityMatches(value, currentAcceptanceEvidenceAuthority(), true)) return false;
  if (typeof value.scenarioId !== "string" || typeof value.releaseGateId !== "string") return false;
  if (typeof value.artifactPath !== "string" || !evidenceArtifactHashMatches(workspaceRoot, value.artifactPath, value.artifactSha256)) return false;
  const rule = harnessEvidenceRule(value);
  if (!rule) return false;
  if (value.targetProfile !== rule.targetProfile) return false;
  if (value.proofSurface === "browser_ui_evidence") {
    return value.state === "browser_verified"
      && typeof value.browserRunId === "string"
      && value.browserRunId.trim().length > 0
      && typeof value.harnessRunId === "string"
      && value.harnessRunId.trim().length > 0;
  }
  if (value.proofSurface === "synthetic_harness_evidence") {
    return value.state === "harness_observed"
      && typeof value.harnessRunId === "string"
      && value.harnessRunId.trim().length > 0;
  }
  return false;
}

function harnessEvidenceRule(value: Record<string, unknown>): {
  proofSurface: "browser_ui_evidence" | "synthetic_harness_evidence";
  scenarioId: string;
  releaseGateId: string;
  targetProfile: "electron_desktop";
  validationRuleId: string;
} | undefined {
  const rules = [
    { proofSurface: "browser_ui_evidence" as const, scenarioId: "scenario_electron_desktop_host_protocol", releaseGateId: "electron_host_protocol_boundary", targetProfile: "electron_desktop" as const, validationRuleId: "electron_desktop_host_protocol_v1" },
    { proofSurface: "browser_ui_evidence" as const, scenarioId: "scenario_collect_only_readiness_boundary", releaseGateId: "collect_only_readiness_boundary", targetProfile: "electron_desktop" as const, validationRuleId: "electron_desktop_collect_page_agent_v1" },
    { proofSurface: "browser_ui_evidence" as const, scenarioId: "scenario_companion_ai_boundary", releaseGateId: "companion_ai_boundary", targetProfile: "electron_desktop" as const, validationRuleId: "electron_desktop_companion_ai_runtime_projection" },
    { proofSurface: "browser_ui_evidence" as const, scenarioId: "scenario_market_intelligence_boundary", releaseGateId: "market_intelligence_boundary", targetProfile: "electron_desktop" as const, validationRuleId: "electron_desktop_market_intelligence_runtime_projection" },
  ];
  return rules.find((rule) =>
    value.proofSurface === rule.proofSurface &&
    value.scenarioId === rule.scenarioId &&
    value.releaseGateId === rule.releaseGateId &&
    value.validationRuleId === rule.validationRuleId
  );
}

function liveSmokeEvidenceRule(value: Record<string, unknown>): {
  validationRuleId: string;
  scenarioId: string;
  releaseGateId: string;
  hostKind: "hh" | "deepseek";
  requiresPromptBinding?: boolean;
  requiresSubmitEvidence?: boolean;
} | undefined {
  const rules = [
    { validationRuleId: "hh_collect_live_smoke_boundary", scenarioId: "scenario_collect_only_readiness_boundary", releaseGateId: "collect_only_readiness_boundary", hostKind: "hh" as const },
    { validationRuleId: "hh_vacancy_live_smoke_boundary", scenarioId: "scenario_collect_only_readiness_boundary", releaseGateId: "collect_only_readiness_boundary", hostKind: "hh" as const },
    { validationRuleId: "hh_response_surface_live_smoke_boundary", scenarioId: "scenario_response_safety_fail_closed", releaseGateId: "response_safety_enforced", hostKind: "hh" as const },
    { validationRuleId: "hh_submit_confirmation_browser_evidence", scenarioId: "scenario_harness_live_smoke_and_release_verdict", releaseGateId: "accepted_submit_evidence", hostKind: "hh" as const, requiresSubmitEvidence: true },
    { validationRuleId: "hh_submit_confirmation_live_smoke_evidence", scenarioId: "scenario_harness_live_smoke_and_release_verdict", releaseGateId: "accepted_submit_evidence", hostKind: "hh" as const, requiresSubmitEvidence: true },
    { validationRuleId: "hh_resume_inventory_live_smoke_boundary", scenarioId: "scenario_resume_upkeep_boundary", releaseGateId: "resume_upkeep_boundary", hostKind: "hh" as const },
    { validationRuleId: "deepseek_fresh_settings_live_smoke_boundary", scenarioId: "scenario_deepseek_consent_handoff_chronology", releaseGateId: "deepseek_fresh_chat_and_settings_verified", hostKind: "deepseek" as const },
    { validationRuleId: "deepseek_bound_answer_live_smoke_boundary", scenarioId: "scenario_deepseek_consent_handoff_chronology", releaseGateId: "deepseek_bound_answer_and_same_chat_retry", hostKind: "deepseek" as const, requiresPromptBinding: true },
    { validationRuleId: "deepseek_provider_health_live_smoke_boundary", scenarioId: "scenario_deepseek_consent_handoff_chronology", releaseGateId: "deepseek_refusal_and_provider_health", hostKind: "deepseek" as const, requiresPromptBinding: true },
  ];
  return rules.find((rule) =>
    value.validationRuleId === rule.validationRuleId &&
    value.scenarioId === rule.scenarioId &&
    value.releaseGateId === rule.releaseGateId
  );
}

function manualAccountEvidenceRule(value: Record<string, unknown>): {
  validationRuleId: string;
  scenarioId: string;
  releaseGateId: string;
  hostKind: "hh" | "deepseek";
  manualAccountState: string;
} | undefined {
  const rules = [
    {
      validationRuleId: "hh_submit_manual_account_verification",
      scenarioId: "scenario_harness_live_smoke_and_release_verdict",
      releaseGateId: "accepted_submit_evidence",
      hostKind: "hh" as const,
      manualAccountState: "submit_confirmation_account_state_verified",
    },
  ];
  return rules.find((rule) =>
    value.validationRuleId === rule.validationRuleId &&
    value.scenarioId === rule.scenarioId &&
    value.releaseGateId === rule.releaseGateId
  );
}

function hasTrustedLiveContext(value: Record<string, unknown>, rule: ReturnType<typeof liveSmokeEvidenceRule> & {}, workspaceRoot: string): boolean {
  if (typeof value.currentUrl !== "string" || !currentUrlMatchesHost(value.currentUrl, rule.hostKind)) return false;
  if (typeof value.pageTitle !== "string" || value.pageTitle.trim().length === 0) return false;
  if (typeof value.operatorNote !== "string" || value.operatorNote.trim().length < 10) return false;
  if (rule.requiresPromptBinding) return hasTrustedDeepSeekPromptBinding(value, workspaceRoot);
  if (rule.requiresSubmitEvidence) return hasTrustedSubmitEvidence(value);
  return true;
}

function hasTrustedDeepSeekPromptBinding(value: Record<string, unknown>, workspaceRoot: string): boolean {
  return validSha256(value.promptHash)
    && typeof value.promptArtifactPath === "string"
    && evidenceArtifactHashMatches(workspaceRoot, value.promptArtifactPath, value.promptArtifactSha256)
    && typeof value.preSubmitAssistantCount === "number"
    && Number.isInteger(value.preSubmitAssistantCount)
    && value.preSubmitAssistantCount >= 0
    && validSha256(value.preSubmitAssistantHash)
    && validSha256(value.composerSubmitEvidenceHash)
    && validSha256(value.generationStartEvidenceHash)
    && typeof value.postSubmitAssistantKey === "string"
    && value.postSubmitAssistantKey.trim().length > 0
    && validSha256(value.postSubmitAssistantHash)
    && (value.answerSourceMode === "assistant_main_final" || value.answerSourceMode === "assistant_main_recovered" || value.answerSourceMode === "assistant_main_refusal")
    && typeof value.stabilityPollCount === "number"
    && Number.isInteger(value.stabilityPollCount)
    && value.stabilityPollCount >= 2
    && typeof value.stableForMs === "number"
    && Number.isInteger(value.stableForMs)
    && value.stableForMs >= 0;
}

function hasTrustedSubmitEvidence(value: Record<string, unknown>): boolean {
  if (!validSha256(value.submitClickEvidenceHash) || !validSha256(value.submitConfirmationEvidenceHash)) return false;
  if (value.submitClickConfidence !== "known" && value.submitClickConfidence !== "likely") return false;
  if (value.submitEvidenceKind !== "direct_confirmation" && value.submitEvidenceKind !== "post_click_applied_state") return false;
  if (!validIsoDate(value.submitClickAt) || !validIsoDate(value.submitEvidenceObservedAt)) return false;
  const evidenceWindowMs = Date.parse(value.submitEvidenceObservedAt as string) - Date.parse(value.submitClickAt as string);
  if (evidenceWindowMs < 0 || evidenceWindowMs > 60_000) return false;
  return hasScopedHhSubmitEvidenceRefs(value.submitScopedEvidenceRefs);
}

function hasScopedHhSubmitEvidenceRefs(value: unknown): boolean {
  if (!Array.isArray(value) || value.length === 0) return false;
  const refs = value.filter((item): item is string => typeof item === "string").map((item) => item.toLowerCase());
  if (refs.length !== value.length) return false;
  return refs.some((item) =>
    item.includes("vacancy-response-link-view-topic") ||
    item.includes("responses-streak") ||
    item.includes("current-vacancy") ||
    item.includes("response-modal") ||
    item.includes("followup-letter")
  );
}

function validSha256(value: unknown): boolean {
  return typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);
}

function currentUrlMatchesHost(currentUrl: string, hostKind: "hh" | "deepseek"): boolean {
  try {
    const host = new URL(currentUrl).hostname;
    return hostKind === "hh" ? host === "hh.ru" || host.endsWith(".hh.ru") : host === "chat.deepseek.com";
  } catch {
    return false;
  }
}

function isBrowserMediaArtifactPath(artifactPath: unknown): boolean {
  return typeof artifactPath === "string" && /\.(png|jpe?g|webp|mp4|webm)$/i.test(artifactPath);
}

function evidenceArtifactHashMatches(workspaceRoot: string, artifactPath: string, expectedSha256: unknown): boolean {
  const resolvedArtifact = resolveEvidenceArtifactPath(workspaceRoot, artifactPath);
  if (!resolvedArtifact || typeof expectedSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(expectedSha256)) return false;
  return createHash("sha256").update(readFileSync(resolvedArtifact)).digest("hex") === expectedSha256.toLowerCase();
}

function resolveEvidenceArtifactPath(workspaceRoot: string, artifactPath: string): string | null {
  const resolvedWorkspace = resolve(workspaceRoot);
  const resolvedArtifact = resolve(resolvedWorkspace, artifactPath);
  const artifactRelativePath = relative(resolvedWorkspace, resolvedArtifact);
  if (artifactRelativePath === "" || artifactRelativePath.startsWith("..") || isAbsolute(artifactRelativePath)) return null;
  return existsSync(resolvedArtifact) ? resolvedArtifact : null;
}

function validIsoDate(value: unknown): boolean {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function freshTimestamp(value: unknown, now: number, maxAgeMs: number): boolean {
  if (!validIsoDate(value) || !Number.isFinite(now)) return false;
  const timestamp = Date.parse(value as string);
  return timestamp <= now && now - timestamp <= maxAgeMs;
}
