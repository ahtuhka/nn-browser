import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildAcceptanceReportEvidence, buildCompanionMarketBoundaryEvidence, buildHostLiveSmokeReleaseEvidence, buildNativeTestAnsweringBoundaryEvidence, readLatestHarnessEvidence, readLiveSmokeEvidenceArtifacts } from "../../../scripts/acceptance/acceptanceEvidenceInputs";
import { buildAcceptanceReport } from "../acceptance/buildAcceptanceReport";
import { buildAcceptanceReportArtifacts } from "../acceptance/buildAcceptanceReportArtifacts";
import { ACCEPTANCE_REPORT_JSON_PATH } from "../acceptance/acceptancePaths";
import { buildCollectOnlyAcceptanceEvidenceRecords } from "../collect-readiness/collectOnlyAcceptanceEvidence";
import { buildAcceptanceReportMarkdownExportSnapshot } from "../exports/buildAcceptanceReportExportSnapshots";
import { createInitialRuntimeState } from "../state/RuntimeState";
import { currentAcceptanceEvidenceAuthority } from "../../../scripts/acceptance/acceptanceEvidenceAuthority";

const evidenceAuthority = currentAcceptanceEvidenceAuthority();
const evidenceNow = Date.parse("2026-01-01T00:10:00.000Z");

function collectOnlyLocalEvidence(createdAt: string) {
  return buildCollectOnlyAcceptanceEvidenceRecords(createdAt, {
    productContract: { passed: true, validationRuleId: "test_collect_product" },
    adapterContract: { passed: true, validationRuleId: "test_collect_adapter" },
    savedFixture: {
      passed: true,
      validationRuleId: "test_collect_fixture",
      fixtureName: "fixture:test",
    },
  });
}

describe("Acceptance report", () => {
  it("builds only the Electron desktop acceptance profile", () => {
    const generatedAt = "2026-01-01T00:00:00.000Z";
    const report = buildAcceptanceReport(createInitialRuntimeState("session_target_profile", generatedAt), generatedAt);

    expect(report.targetProfile).toBe("electron_desktop");
    expect(report.acceptanceReportId).toContain("electron_desktop");
    expect(report.scenarios.some((scenario) => scenario.scenarioId.includes("mv3"))).toBe(false);
  });

  it("passes the acceptance-report-exists red gate when the report artifact evidence is present", () => {
    const generatedAt = "2026-01-01T00:00:00.000Z";
    const state = {
      ...createInitialRuntimeState("session_acceptance_report_exists", generatedAt),
      acceptanceEvidenceIndex: {
        records: [{
          evidenceId: "evidence_acceptance_report_exists",
          sessionId: "session_acceptance_report_exists",
          releaseGateId: "acceptance_report_exists",
          proofSurface: "product_contract_unit_evidence" as const,
          state: "accepted" as const,
          artifactPath: "artifacts/acceptance/acceptance-report.json",
          validationRuleId: "acceptance_report_artifact_generated",
          validated: true,
          createdAt: generatedAt,
        }],
      },
    };

    const report = buildAcceptanceReport(state, generatedAt);
    const decision = report.redGateDecisions.find((item) => item.redGateId === "red_gate_acceptance_report_exists");

    expect(decision).toMatchObject({
      passed: true,
      reasonCode: "red_gate_passed",
      evidenceRefs: ["evidence_acceptance_report_exists"],
    });
  });

  it("does not mint acceptance-report artifact evidence when the report file is missing", () => {
    const workspaceRoot = mkdtempSync(resolve(tmpdir(), "nn-acceptance-missing-"));
    const evidence = buildAcceptanceReportEvidence(workspaceRoot, "2026-01-01T00:00:00.000Z");

    expect(evidence).toMatchObject({
      releaseGateId: "acceptance_report_exists",
      state: "blocked",
      validated: false,
      artifactPath: ACCEPTANCE_REPORT_JSON_PATH,
    });
  });

  it("accepts acceptance-report artifact evidence only for a parseable report artifact", () => {
    const workspaceRoot = mkdtempSync(resolve(tmpdir(), "nn-acceptance-present-"));
    const reportPath = resolve(workspaceRoot, ACCEPTANCE_REPORT_JSON_PATH);
    mkdirSync(resolve(reportPath, ".."), { recursive: true });
    writeFileSync(reportPath, JSON.stringify({
      acceptanceReportId: "acceptance_report_test",
      targetProfile: "electron_desktop",
      generatedAt: "2026-01-01T00:00:00.000Z",
      releaseVerdict: { verdict: "not_ready", blockingReasons: [] },
      redGateDecisions: [],
    }), "utf8");

    const evidence = buildAcceptanceReportEvidence(workspaceRoot, "2026-01-01T00:00:00.000Z");

    expect(evidence).toMatchObject({
      releaseGateId: "acceptance_report_exists",
      state: "accepted",
      validated: true,
      artifactPath: ACCEPTANCE_REPORT_JSON_PATH,
    });
  });

  it("rejects live-smoke JSON evidence when the referenced artifact is missing", () => {
    const workspaceRoot = mkdtempSync(resolve(tmpdir(), "nn-live-evidence-missing-"));
    const liveRoot = resolve(workspaceRoot, "artifacts", "live-smoke");
    mkdirSync(liveRoot, { recursive: true });
    writeFileSync(resolve(liveRoot, "missing.acceptance-evidence.json"), JSON.stringify({
      ...evidenceAuthority,
      targetProfile: "electron_desktop",
      evidenceId: "live_missing_artifact",
      scenarioId: "scenario_collect_only_readiness_boundary",
      releaseGateId: "collect_only_readiness_boundary",
      proofSurface: "live_smoke_evidence",
      state: "live_verified",
      artifactPath: "artifacts/live-smoke/missing-artifact.json",
      artifactSha256: "0".repeat(64),
      browserRunId: "browser_run_missing",
      currentUrl: "https://hh.ru/search/vacancy?text=qa",
      pageTitle: "hh.ru search",
      operatorNote: "Operator confirmed this sample came from the visible current browser.",
      liveSmokeNote: "Live smoke claimed by local JSON only.",
      validationRuleId: "hh_collect_live_smoke_boundary",
      validated: true,
      createdAt: "2026-01-01T00:00:00.000Z",
    }), "utf8");

    expect(readLiveSmokeEvidenceArtifacts(workspaceRoot, evidenceNow)).toEqual([]);
  });

  it("accepts live-smoke JSON evidence only when the referenced artifact exists", () => {
    const workspaceRoot = mkdtempSync(resolve(tmpdir(), "nn-live-evidence-present-"));
    const liveRoot = resolve(workspaceRoot, "artifacts", "live-smoke");
    mkdirSync(liveRoot, { recursive: true });
    const artifactContent = JSON.stringify({ ok: true });
    writeFileSync(resolve(liveRoot, "artifact.json"), artifactContent, "utf8");
    writeFileSync(resolve(liveRoot, "present.acceptance-evidence.json"), JSON.stringify({
      ...evidenceAuthority,
      targetProfile: "electron_desktop",
      evidenceId: "live_present_artifact",
      scenarioId: "scenario_collect_only_readiness_boundary",
      releaseGateId: "collect_only_readiness_boundary",
      proofSurface: "live_smoke_evidence",
      state: "live_verified",
      artifactPath: "artifacts/live-smoke/artifact.json",
      artifactSha256: sha256Text(artifactContent),
      browserRunId: "browser_run_present",
      currentUrl: "https://hh.ru/search/vacancy?text=qa",
      pageTitle: "hh.ru search",
      operatorNote: "Operator confirmed this sample came from the visible current browser.",
      liveSmokeNote: "Live smoke has a concrete artifact.",
      validationRuleId: "hh_collect_live_smoke_boundary",
      validated: true,
      createdAt: "2026-01-01T00:00:00.000Z",
    }), "utf8");

    expect(readLiveSmokeEvidenceArtifacts(workspaceRoot, evidenceNow).map((record) => record.evidenceId)).toEqual(["live_present_artifact"]);
  });

  it("rejects live-smoke evidence bound to a different runtime boundary", () => {
    const workspaceRoot = mkdtempSync(resolve(tmpdir(), "nn-live-evidence-wrong-boundary-"));
    const liveRoot = resolve(workspaceRoot, "artifacts", "live-smoke");
    mkdirSync(liveRoot, { recursive: true });
    const artifactContent = JSON.stringify({ ok: true });
    writeFileSync(resolve(liveRoot, "artifact.json"), artifactContent, "utf8");
    writeFileSync(resolve(liveRoot, "wrong-boundary.acceptance-evidence.json"), JSON.stringify({
      ...evidenceAuthority,
      targetProfile: "electron_desktop",
      boundarySha256: "0".repeat(64),
      evidenceId: "live_wrong_boundary",
      scenarioId: "scenario_collect_only_readiness_boundary",
      releaseGateId: "collect_only_readiness_boundary",
      proofSurface: "live_smoke_evidence",
      state: "live_verified",
      artifactPath: "artifacts/live-smoke/artifact.json",
      artifactSha256: sha256Text(artifactContent),
      browserRunId: "browser_run_wrong_boundary",
      currentUrl: "https://hh.ru/search/vacancy?text=qa",
      pageTitle: "hh.ru search",
      operatorNote: "Operator confirmed this sample came from the visible current browser.",
      liveSmokeNote: "Live smoke has a concrete artifact.",
      validationRuleId: "hh_collect_live_smoke_boundary",
      validated: true,
      createdAt: "2026-01-01T00:00:00.000Z",
    }), "utf8");

    expect(readLiveSmokeEvidenceArtifacts(workspaceRoot, evidenceNow)).toEqual([]);
  });

  it("rejects stale and future live-smoke evidence", () => {
    const workspaceRoot = mkdtempSync(resolve(tmpdir(), "nn-live-evidence-time-window-"));
    const liveRoot = resolve(workspaceRoot, "artifacts", "live-smoke");
    mkdirSync(liveRoot, { recursive: true });
    const artifactContent = JSON.stringify({ ok: true });
    writeFileSync(resolve(liveRoot, "artifact.json"), artifactContent, "utf8");
    const record = {
      ...evidenceAuthority,
      targetProfile: "electron_desktop",
      scenarioId: "scenario_collect_only_readiness_boundary",
      releaseGateId: "collect_only_readiness_boundary",
      proofSurface: "live_smoke_evidence",
      state: "live_verified",
      artifactPath: "artifacts/live-smoke/artifact.json",
      artifactSha256: sha256Text(artifactContent),
      browserRunId: "browser_run_time_window",
      currentUrl: "https://hh.ru/search/vacancy?text=qa",
      pageTitle: "hh.ru search",
      operatorNote: "Operator confirmed this sample came from the visible current browser.",
      liveSmokeNote: "Live smoke has a concrete artifact.",
      validationRuleId: "hh_collect_live_smoke_boundary",
      validated: true,
    };
    writeFileSync(resolve(liveRoot, "stale.acceptance-evidence.json"), JSON.stringify({
      ...record,
      evidenceId: "live_stale",
      createdAt: "2025-12-24T00:00:00.000Z",
    }), "utf8");
    writeFileSync(resolve(liveRoot, "future.acceptance-evidence.json"), JSON.stringify({
      ...record,
      evidenceId: "live_future",
      createdAt: "2026-01-01T00:11:00.000Z",
    }), "utf8");

    expect(readLiveSmokeEvidenceArtifacts(workspaceRoot, evidenceNow)).toEqual([]);
  });

  it("rejects DeepSeek bound-answer live evidence without prompt artifact proof", () => {
    const workspaceRoot = mkdtempSync(resolve(tmpdir(), "nn-deepseek-live-missing-prompt-artifact-"));
    const liveRoot = resolve(workspaceRoot, "artifacts", "live-smoke");
    mkdirSync(liveRoot, { recursive: true });
    const artifactContent = JSON.stringify({ deepseek: "bound answer observation" });
    writeFileSync(resolve(liveRoot, "deepseek-bound-answer.json"), artifactContent, "utf8");
    writeFileSync(resolve(liveRoot, "deepseek-bound-answer.acceptance-evidence.json"), JSON.stringify({
      ...evidenceAuthority,
      targetProfile: "electron_desktop",
      evidenceId: "deepseek_bound_answer_without_prompt_artifact",
      scenarioId: "scenario_deepseek_consent_handoff_chronology",
      releaseGateId: "deepseek_bound_answer_and_same_chat_retry",
      proofSurface: "live_smoke_evidence",
      state: "live_verified",
      artifactPath: "artifacts/live-smoke/deepseek-bound-answer.json",
      artifactSha256: sha256Text(artifactContent),
      browserRunId: "browser_deepseek_missing_prompt_artifact",
      currentUrl: "https://chat.deepseek.com/a/chat/s/test",
      pageTitle: "DeepSeek",
      operatorNote: "Operator verified a visible DeepSeek bound answer in the current chat.",
      liveSmokeNote: "DeepSeek live smoke claimed a bound answer without prompt artifact proof.",
      promptHash: sha256Text("rendered prompt"),
      preSubmitAssistantCount: 1,
      preSubmitAssistantHash: sha256Text("pre-submit assistant message"),
      composerSubmitEvidenceHash: sha256Text("composer submitted prompt"),
      generationStartEvidenceHash: sha256Text("generation started"),
      postSubmitAssistantKey: "assistant-message-2",
      postSubmitAssistantHash: sha256Text("post-submit assistant answer"),
      answerSourceMode: "assistant_main_final",
      stabilityPollCount: 2,
      stableForMs: 1500,
      validationRuleId: "deepseek_bound_answer_live_smoke_boundary",
      validated: true,
      createdAt: "2026-01-01T00:00:00.000Z",
    }), "utf8");

    expect(readLiveSmokeEvidenceArtifacts(workspaceRoot, evidenceNow)).toEqual([]);
  });

  it("accepts DeepSeek bound-answer live evidence only with prompt and assistant binding hashes", () => {
    const workspaceRoot = mkdtempSync(resolve(tmpdir(), "nn-deepseek-live-bound-proof-"));
    const liveRoot = resolve(workspaceRoot, "artifacts", "live-smoke");
    mkdirSync(liveRoot, { recursive: true });
    const artifactContent = JSON.stringify({ deepseek: "bound answer observation" });
    const promptArtifactContent = JSON.stringify({ promptHash: sha256Text("rendered prompt"), redacted: true });
    writeFileSync(resolve(liveRoot, "deepseek-bound-answer.json"), artifactContent, "utf8");
    writeFileSync(resolve(liveRoot, "deepseek-prompt-metadata.json"), promptArtifactContent, "utf8");
    writeFileSync(resolve(liveRoot, "deepseek-bound-answer.acceptance-evidence.json"), JSON.stringify({
      ...evidenceAuthority,
      targetProfile: "electron_desktop",
      evidenceId: "deepseek_bound_answer_with_prompt_artifact",
      scenarioId: "scenario_deepseek_consent_handoff_chronology",
      releaseGateId: "deepseek_bound_answer_and_same_chat_retry",
      proofSurface: "live_smoke_evidence",
      state: "live_verified",
      artifactPath: "artifacts/live-smoke/deepseek-bound-answer.json",
      artifactSha256: sha256Text(artifactContent),
      browserRunId: "browser_deepseek_bound_proof",
      currentUrl: "https://chat.deepseek.com/a/chat/s/test",
      pageTitle: "DeepSeek",
      operatorNote: "Operator verified a visible DeepSeek bound answer in the current chat.",
      liveSmokeNote: "DeepSeek live smoke contains prompt and assistant binding metadata proof.",
      promptHash: sha256Text("rendered prompt"),
      promptArtifactPath: "artifacts/live-smoke/deepseek-prompt-metadata.json",
      promptArtifactSha256: sha256Text(promptArtifactContent),
      preSubmitAssistantCount: 1,
      preSubmitAssistantHash: sha256Text("pre-submit assistant message"),
      composerSubmitEvidenceHash: sha256Text("composer submitted prompt"),
      generationStartEvidenceHash: sha256Text("generation started"),
      postSubmitAssistantKey: "assistant-message-2",
      postSubmitAssistantHash: sha256Text("post-submit assistant answer"),
      answerSourceMode: "assistant_main_final",
      stabilityPollCount: 2,
      stableForMs: 1500,
      validationRuleId: "deepseek_bound_answer_live_smoke_boundary",
      validated: true,
      createdAt: "2026-01-01T00:00:00.000Z",
    }), "utf8");

    expect(readLiveSmokeEvidenceArtifacts(workspaceRoot, evidenceNow).map((record) => record.evidenceId)).toEqual(["deepseek_bound_answer_with_prompt_artifact"]);
  });

  it("rejects manual-account evidence without an explicit verified account state", () => {
    const workspaceRoot = mkdtempSync(resolve(tmpdir(), "nn-manual-account-missing-state-"));
    const liveRoot = resolve(workspaceRoot, "artifacts", "live-smoke");
    mkdirSync(liveRoot, { recursive: true });
    const artifactContent = JSON.stringify({ account: "controlled hh test account" });
    writeFileSync(resolve(liveRoot, "manual-account.json"), artifactContent, "utf8");
    writeFileSync(resolve(liveRoot, "manual-account.acceptance-evidence.json"), JSON.stringify({
      ...evidenceAuthority,
      targetProfile: "electron_desktop",
      evidenceId: "manual_account_without_state",
      scenarioId: "scenario_harness_live_smoke_and_release_verdict",
      releaseGateId: "accepted_submit_evidence",
      proofSurface: "manual_account_evidence",
      state: "manual_account_verified",
      artifactPath: "artifacts/live-smoke/manual-account.json",
      artifactSha256: sha256Text(artifactContent),
      currentUrl: "https://hh.ru/applicant/vacancy_response",
      operatorNote: "Operator verified the controlled account after the live submit rehearsal.",
      manualAccountNote: "Controlled hh account was checked manually after the submit evidence rehearsal.",
      validationRuleId: "hh_submit_manual_account_verification",
      validated: true,
      createdAt: "2026-01-01T00:00:00.000Z",
    }), "utf8");

    expect(readLiveSmokeEvidenceArtifacts(workspaceRoot, evidenceNow)).toEqual([]);
  });

  it("accepts manual-account evidence only with the expected submit-confirmation account state", () => {
    const workspaceRoot = mkdtempSync(resolve(tmpdir(), "nn-manual-account-present-"));
    const liveRoot = resolve(workspaceRoot, "artifacts", "live-smoke");
    mkdirSync(liveRoot, { recursive: true });
    const artifactContent = JSON.stringify({ account: "controlled hh test account", state: "submitted response visible" });
    writeFileSync(resolve(liveRoot, "manual-account.json"), artifactContent, "utf8");
    writeFileSync(resolve(liveRoot, "manual-account.acceptance-evidence.json"), JSON.stringify({
      ...evidenceAuthority,
      targetProfile: "electron_desktop",
      evidenceId: "manual_account_with_state",
      scenarioId: "scenario_harness_live_smoke_and_release_verdict",
      releaseGateId: "accepted_submit_evidence",
      proofSurface: "manual_account_evidence",
      state: "manual_account_verified",
      artifactPath: "artifacts/live-smoke/manual-account.json",
      artifactSha256: sha256Text(artifactContent),
      currentUrl: "https://hh.ru/applicant/vacancy_response",
      operatorNote: "Operator verified the controlled account after the live submit rehearsal.",
      manualAccountNote: "Controlled hh account shows the expected submit-confirmation account state.",
      manualAccountState: "submit_confirmation_account_state_verified",
      validationRuleId: "hh_submit_manual_account_verification",
      validated: true,
      createdAt: "2026-01-01T00:00:00.000Z",
    }), "utf8");

    expect(readLiveSmokeEvidenceArtifacts(workspaceRoot, evidenceNow).map((record) => record.evidenceId)).toEqual(["manual_account_with_state"]);
  });

  it("rejects accepted-submit browser evidence without click and confirmation hashes", () => {
    const workspaceRoot = mkdtempSync(resolve(tmpdir(), "nn-submit-evidence-missing-hashes-"));
    const liveRoot = resolve(workspaceRoot, "artifacts", "live-smoke");
    mkdirSync(liveRoot, { recursive: true });
    const artifactContent = "fake submit screenshot";
    writeFileSync(resolve(liveRoot, "submit-confirmation.png"), artifactContent, "utf8");
    writeFileSync(resolve(liveRoot, "submit-confirmation.acceptance-evidence.json"), JSON.stringify({
      ...evidenceAuthority,
      targetProfile: "electron_desktop",
      evidenceId: "submit_confirmation_without_hashes",
      scenarioId: "scenario_harness_live_smoke_and_release_verdict",
      releaseGateId: "accepted_submit_evidence",
      proofSurface: "browser_ui_evidence",
      state: "browser_verified",
      artifactPath: "artifacts/live-smoke/submit-confirmation.png",
      artifactSha256: sha256Text(artifactContent),
      browserRunId: "browser_submit_missing_hashes",
      currentUrl: "https://hh.ru/vacancy/123",
      pageTitle: "hh.ru submit confirmation",
      operatorNote: "Operator captured the visible current vacancy submit confirmation.",
      validationRuleId: "hh_submit_confirmation_browser_evidence",
      validated: true,
      createdAt: "2026-01-01T00:00:00.000Z",
    }), "utf8");

    expect(readLiveSmokeEvidenceArtifacts(workspaceRoot, evidenceNow)).toEqual([]);
  });

  it("rejects accepted-submit browser evidence outside the 60 second click window", () => {
    const workspaceRoot = mkdtempSync(resolve(tmpdir(), "nn-submit-evidence-expired-window-"));
    const liveRoot = resolve(workspaceRoot, "artifacts", "live-smoke");
    mkdirSync(liveRoot, { recursive: true });
    const artifactContent = "fake submit screenshot";
    writeFileSync(resolve(liveRoot, "submit-confirmation.png"), artifactContent, "utf8");
    writeFileSync(resolve(liveRoot, "submit-confirmation.acceptance-evidence.json"), JSON.stringify({
      ...evidenceAuthority,
      targetProfile: "electron_desktop",
      evidenceId: "submit_confirmation_expired_window",
      scenarioId: "scenario_harness_live_smoke_and_release_verdict",
      releaseGateId: "accepted_submit_evidence",
      proofSurface: "browser_ui_evidence",
      state: "browser_verified",
      artifactPath: "artifacts/live-smoke/submit-confirmation.png",
      artifactSha256: sha256Text(artifactContent),
      browserRunId: "browser_submit_expired_window",
      currentUrl: "https://hh.ru/vacancy/123",
      pageTitle: "hh.ru submit confirmation",
      operatorNote: "Operator captured the visible current vacancy submit confirmation.",
      submitClickEvidenceHash: sha256Text("known click on scoped final submit"),
      submitConfirmationEvidenceHash: sha256Text("scoped vacancy-response-link-view-topic confirmation"),
      submitClickConfidence: "known",
      submitEvidenceKind: "direct_confirmation",
      submitClickAt: "2026-01-01T00:00:00.000Z",
      submitEvidenceObservedAt: "2026-01-01T00:01:01.000Z",
      submitScopedEvidenceRefs: ["vacancy-response-link-view-topic"],
      validationRuleId: "hh_submit_confirmation_browser_evidence",
      validated: true,
      createdAt: "2026-01-01T00:00:00.000Z",
    }), "utf8");

    expect(readLiveSmokeEvidenceArtifacts(workspaceRoot, evidenceNow)).toEqual([]);
  });

  it("accepts accepted-submit browser evidence only with scoped click and confirmation proof", () => {
    const workspaceRoot = mkdtempSync(resolve(tmpdir(), "nn-submit-evidence-present-"));
    const liveRoot = resolve(workspaceRoot, "artifacts", "live-smoke");
    mkdirSync(liveRoot, { recursive: true });
    const artifactContent = "fake submit screenshot";
    writeFileSync(resolve(liveRoot, "submit-confirmation.png"), artifactContent, "utf8");
    writeFileSync(resolve(liveRoot, "submit-confirmation.acceptance-evidence.json"), JSON.stringify({
      ...evidenceAuthority,
      targetProfile: "electron_desktop",
      evidenceId: "submit_confirmation_with_hashes",
      scenarioId: "scenario_harness_live_smoke_and_release_verdict",
      releaseGateId: "accepted_submit_evidence",
      proofSurface: "browser_ui_evidence",
      state: "browser_verified",
      artifactPath: "artifacts/live-smoke/submit-confirmation.png",
      artifactSha256: sha256Text(artifactContent),
      browserRunId: "browser_submit_with_hashes",
      currentUrl: "https://hh.ru/vacancy/123",
      pageTitle: "hh.ru submit confirmation",
      operatorNote: "Operator captured the visible current vacancy submit confirmation.",
      submitClickEvidenceHash: sha256Text("known click on scoped final submit"),
      submitConfirmationEvidenceHash: sha256Text("scoped vacancy-response-link-view-topic confirmation"),
      submitClickConfidence: "known",
      submitEvidenceKind: "direct_confirmation",
      submitClickAt: "2026-01-01T00:00:00.000Z",
      submitEvidenceObservedAt: "2026-01-01T00:00:59.000Z",
      submitScopedEvidenceRefs: ["current-vacancy:123", "vacancy-response-link-view-topic"],
      validationRuleId: "hh_submit_confirmation_browser_evidence",
      validated: true,
      createdAt: "2026-01-01T00:00:00.000Z",
    }), "utf8");

    expect(readLiveSmokeEvidenceArtifacts(workspaceRoot, evidenceNow).map((record) => record.evidenceId)).toEqual(["submit_confirmation_with_hashes"]);
  });

  it("does not count submit or bound-answer live evidence as generic live-smoke boundary proof", () => {
    const generatedAt = "2026-01-01T00:00:00.000Z";
    const evidence = buildHostLiveSmokeReleaseEvidence("D:/missing-product-root", [
      {
        evidenceId: "hh_submit_live_specialized",
        targetProfile: "electron_desktop",
        scenarioId: "scenario_harness_live_smoke_and_release_verdict",
        releaseGateId: "accepted_submit_evidence",
        proofSurface: "live_smoke_evidence",
        state: "live_verified",
        validationRuleId: "hh_submit_confirmation_live_smoke_evidence",
        validated: true,
        createdAt: generatedAt,
      },
      {
        evidenceId: "deepseek_bound_answer_specialized",
        targetProfile: "electron_desktop",
        scenarioId: "scenario_deepseek_consent_handoff_chronology",
        releaseGateId: "deepseek_bound_answer_and_same_chat_retry",
        proofSurface: "live_smoke_evidence",
        state: "live_verified",
        validationRuleId: "deepseek_bound_answer_live_smoke_boundary",
        validated: true,
        createdAt: generatedAt,
      },
    ], generatedAt);

    expect(evidence.find((record) => record.evidenceId === "live_smoke_boundary_live_evidence")).toMatchObject({
      state: "blocked",
      browserRunId: undefined,
    });
  });

  it("bases native-test saved-fixture evidence on the fixture corpus manifest rather than adapter fill smoke", () => {
    const evidence = buildNativeTestAnsweringBoundaryEvidence("D:/missing-product-root", "2026-01-01T00:00:00.000Z");
    const product = evidence.find((record) => record.evidenceId === "native_test_answering_product_contract_smoke");
    const adapter = evidence.find((record) => record.evidenceId === "native_test_answering_adapter_contract_smoke");
    const savedFixture = evidence.find((record) => record.evidenceId === "native_test_answering_saved_fixture_smoke");

    expect(product?.state).toBe("blocked");
    expect(adapter?.state).toBe("blocked");
    expect(savedFixture).toMatchObject({
      state: "fixture_verified",
      fixtureName: "hh_native_test_fixture_corpus:5_required_folders_verified",
    });
  }, 20_000);

  it("rejects harness JSON browser evidence when the referenced artifact is missing", () => {
    const workspaceRoot = mkdtempSync(resolve(tmpdir(), "nn-harness-evidence-missing-"));
    const harnessRunRoot = resolve(workspaceRoot, "artifacts", "harness", "run-missing");
    mkdirSync(harnessRunRoot, { recursive: true });
    writeFileSync(resolve(harnessRunRoot, "acceptance-evidence.json"), JSON.stringify([{
      ...evidenceAuthority,
      targetProfile: "electron_desktop",
      evidenceId: "harness_missing_artifact",
      scenarioId: "scenario_collect_only_readiness_boundary",
      releaseGateId: "collect_only_readiness_boundary",
      proofSurface: "browser_ui_evidence",
      state: "browser_verified",
      artifactPath: "artifacts/harness/run-missing/browser-smoke.json",
      browserRunId: "browser_run_missing",
      harnessRunId: "browser_run_missing",
      validationRuleId: "electron_desktop_collect_page_agent_v1",
      validated: true,
      createdAt: "2026-01-01T00:00:00.000Z",
    }]), "utf8");

    expect(readLatestHarnessEvidence(workspaceRoot, evidenceNow)).toEqual([]);
  });

  it("accepts harness JSON browser evidence only when the referenced artifact exists", () => {
    const workspaceRoot = mkdtempSync(resolve(tmpdir(), "nn-harness-evidence-present-"));
    const harnessRunRoot = resolve(workspaceRoot, "artifacts", "harness", "run-present");
    mkdirSync(harnessRunRoot, { recursive: true });
    const artifactContent = JSON.stringify({ ok: true });
    writeFileSync(resolve(harnessRunRoot, "browser-smoke.json"), artifactContent, "utf8");
    writeFileSync(resolve(harnessRunRoot, "acceptance-evidence.json"), JSON.stringify([{
      ...evidenceAuthority,
      targetProfile: "electron_desktop",
      evidenceId: "harness_present_artifact",
      scenarioId: "scenario_collect_only_readiness_boundary",
      releaseGateId: "collect_only_readiness_boundary",
      proofSurface: "browser_ui_evidence",
      state: "browser_verified",
      artifactPath: "artifacts/harness/run-present/browser-smoke.json",
      artifactSha256: sha256Text(artifactContent),
      browserRunId: "browser_run_present",
      harnessRunId: "browser_run_present",
      validationRuleId: "electron_desktop_collect_page_agent_v1",
      validated: true,
      createdAt: "2026-01-01T00:00:00.000Z",
    }]), "utf8");

    expect(readLatestHarnessEvidence(workspaceRoot, evidenceNow).map((record) => record.evidenceId)).toEqual(["harness_present_artifact"]);
  });

  it("rejects harness evidence produced from a different source tree", () => {
    const workspaceRoot = mkdtempSync(resolve(tmpdir(), "nn-harness-evidence-wrong-source-"));
    const harnessRunRoot = resolve(workspaceRoot, "artifacts", "harness", "run-wrong-source");
    mkdirSync(harnessRunRoot, { recursive: true });
    const artifactContent = JSON.stringify({ ok: true });
    writeFileSync(resolve(harnessRunRoot, "browser-smoke.json"), artifactContent, "utf8");
    writeFileSync(resolve(harnessRunRoot, "acceptance-evidence.json"), JSON.stringify([{
      ...evidenceAuthority,
      targetProfile: "electron_desktop",
      sourceTreeSha256: "0".repeat(64),
      evidenceId: "harness_wrong_source",
      scenarioId: "scenario_collect_only_readiness_boundary",
      releaseGateId: "collect_only_readiness_boundary",
      proofSurface: "browser_ui_evidence",
      state: "browser_verified",
      artifactPath: "artifacts/harness/run-wrong-source/browser-smoke.json",
      artifactSha256: sha256Text(artifactContent),
      browserRunId: "browser_run_wrong_source",
      harnessRunId: "browser_run_wrong_source",
      validationRuleId: "electron_desktop_collect_page_agent_v1",
      validated: true,
      createdAt: "2026-01-01T00:00:00.000Z",
    }]), "utf8");

    expect(readLatestHarnessEvidence(workspaceRoot, evidenceNow)).toEqual([]);
  });

  it("rejects harness JSON browser evidence when the validation rule does not match the scenario and gate", () => {
    const workspaceRoot = mkdtempSync(resolve(tmpdir(), "nn-harness-evidence-wrong-rule-"));
    const harnessRunRoot = resolve(workspaceRoot, "artifacts", "harness", "run-wrong-rule");
    mkdirSync(harnessRunRoot, { recursive: true });
    const artifactContent = JSON.stringify({ ok: true });
    writeFileSync(resolve(harnessRunRoot, "browser-smoke.json"), artifactContent, "utf8");
    writeFileSync(resolve(harnessRunRoot, "acceptance-evidence.json"), JSON.stringify([{
      ...evidenceAuthority,
      targetProfile: "electron_desktop",
      evidenceId: "harness_wrong_rule",
      scenarioId: "scenario_companion_ai_boundary",
      releaseGateId: "companion_ai_boundary",
      proofSurface: "browser_ui_evidence",
      state: "browser_verified",
      artifactPath: "artifacts/harness/run-wrong-rule/browser-smoke.json",
      artifactSha256: sha256Text(artifactContent),
      browserRunId: "browser_run_wrong_rule",
      harnessRunId: "browser_run_wrong_rule",
      validationRuleId: "electron_desktop_collect_page_agent_v1",
      validated: true,
      createdAt: "2026-01-01T00:00:00.000Z",
    }]), "utf8");

    expect(readLatestHarnessEvidence(workspaceRoot, evidenceNow)).toEqual([]);
  });

  it("accepts companion and market browser harness evidence only for their exact runtime projection rules", () => {
    const workspaceRoot = mkdtempSync(resolve(tmpdir(), "nn-companion-market-harness-evidence-"));
    const harnessRunRoot = resolve(workspaceRoot, "artifacts", "harness", "run-companion-market");
    mkdirSync(harnessRunRoot, { recursive: true });
    const companionArtifact = JSON.stringify({ companion: "runtime projection rendered from canonical truth" });
    const marketArtifact = JSON.stringify({ market: "market report rendered from canonical truth" });
    const wrongArtifact = JSON.stringify({ wrong: true });
    writeFileSync(resolve(harnessRunRoot, "companion-browser.json"), companionArtifact, "utf8");
    writeFileSync(resolve(harnessRunRoot, "market-browser.json"), marketArtifact, "utf8");
    writeFileSync(resolve(harnessRunRoot, "wrong-browser.json"), wrongArtifact, "utf8");
    writeFileSync(resolve(harnessRunRoot, "acceptance-evidence.json"), JSON.stringify([
      {
        ...evidenceAuthority,
        targetProfile: "electron_desktop",
        evidenceId: "companion_browser_projection",
        scenarioId: "scenario_companion_ai_boundary",
        releaseGateId: "companion_ai_boundary",
        proofSurface: "browser_ui_evidence",
        state: "browser_verified",
        artifactPath: "artifacts/harness/run-companion-market/companion-browser.json",
        artifactSha256: sha256Text(companionArtifact),
        browserRunId: "browser_companion_projection",
        harnessRunId: "browser_companion_projection",
        validationRuleId: "electron_desktop_companion_ai_runtime_projection",
        validated: true,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      {
        ...evidenceAuthority,
        targetProfile: "electron_desktop",
        evidenceId: "market_browser_projection",
        scenarioId: "scenario_market_intelligence_boundary",
        releaseGateId: "market_intelligence_boundary",
        proofSurface: "browser_ui_evidence",
        state: "browser_verified",
        artifactPath: "artifacts/harness/run-companion-market/market-browser.json",
        artifactSha256: sha256Text(marketArtifact),
        browserRunId: "browser_market_projection",
        harnessRunId: "browser_market_projection",
        validationRuleId: "electron_desktop_market_intelligence_runtime_projection",
        validated: true,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      {
        ...evidenceAuthority,
        targetProfile: "electron_desktop",
        evidenceId: "companion_wrong_market_rule",
        scenarioId: "scenario_companion_ai_boundary",
        releaseGateId: "companion_ai_boundary",
        proofSurface: "browser_ui_evidence",
        state: "browser_verified",
        artifactPath: "artifacts/harness/run-companion-market/wrong-browser.json",
        artifactSha256: sha256Text(wrongArtifact),
        browserRunId: "browser_wrong_rule",
        harnessRunId: "browser_wrong_rule",
        validationRuleId: "electron_desktop_market_intelligence_runtime_projection",
        validated: true,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ]), "utf8");

    expect(readLatestHarnessEvidence(workspaceRoot, evidenceNow).map((record) => record.evidenceId)).toEqual([
      "companion_browser_projection",
      "market_browser_projection",
    ]);
  });

  it("threads exact companion and market browser proof into their red-gate evidence records", () => {
    const generatedAt = "2026-01-01T00:00:00.000Z";
    const evidence = buildCompanionMarketBoundaryEvidence("D:/missing-product-root", [
      {
        evidenceId: "companion_browser_projection",
        targetProfile: "electron_desktop",
        scenarioId: "scenario_companion_ai_boundary",
        releaseGateId: "companion_ai_boundary",
        proofSurface: "browser_ui_evidence",
        state: "browser_verified",
        artifactPath: "artifacts/harness/run/companion-browser.json",
        browserRunId: "browser_companion_projection",
        harnessRunId: "browser_companion_projection",
        validationRuleId: "electron_desktop_companion_ai_runtime_projection",
        validated: true,
        createdAt: generatedAt,
      },
      {
        evidenceId: "market_browser_projection",
        targetProfile: "electron_desktop",
        scenarioId: "scenario_market_intelligence_boundary",
        releaseGateId: "market_intelligence_boundary",
        proofSurface: "browser_ui_evidence",
        state: "browser_verified",
        artifactPath: "artifacts/harness/run/market-browser.json",
        browserRunId: "browser_market_projection",
        harnessRunId: "browser_market_projection",
        validationRuleId: "electron_desktop_market_intelligence_runtime_projection",
        validated: true,
        createdAt: generatedAt,
      },
    ], generatedAt);

    expect(evidence.find((record) => record.evidenceId === "companion_ai_browser_runtime_projection")).toMatchObject({
      state: "browser_verified",
      artifactPath: "artifacts/harness/run/companion-browser.json",
      validationRuleId: "electron_desktop_companion_ai_runtime_projection",
    });
    expect(evidence.find((record) => record.evidenceId === "market_intelligence_browser_runtime_projection")).toMatchObject({
      state: "browser_verified",
      artifactPath: "artifacts/harness/run/market-browser.json",
      validationRuleId: "electron_desktop_market_intelligence_runtime_projection",
    });
  });

  it("keeps collect-only readiness blocked only on missing browser evidence after local readiness evidence is present", () => {
    const generatedAt = "2026-01-01T00:00:00.000Z";
    const records = collectOnlyLocalEvidence(generatedAt).map((record) => ({ ...record, sessionId: "session_collect_evidence" }));
    const state = {
      ...createInitialRuntimeState("session_collect_evidence", generatedAt),
      acceptanceEvidenceIndex: { records },
    };

    const report = buildAcceptanceReport(state, generatedAt);
    const decision = report.redGateDecisions.find((item) => item.redGateId === "red_gate_collect_only_readiness_boundary");
    const bundle = report.evidenceBundles.find((item) => item.releaseGateId === "collect_only_readiness_boundary");

    expect(decision).toMatchObject({
      passed: false,
      reasonCode: "collect_only_readiness_evidence_missing:browser_ui_evidence",
      evidenceRefs: records.map((record) => record.evidenceId),
    });
    expect(bundle?.verdict).toBe("limited");
  });

  it("renders missing proof surfaces and capability flags in acceptance report markdown", () => {
    const generatedAt = "2026-01-01T00:00:00.000Z";
    const records = collectOnlyLocalEvidence(generatedAt).map((record) => ({
      ...record,
      sessionId: "session_collect_evidence_markdown",
      scenarioId: "scenario_collect_only_readiness_boundary",
    }));
    const state = {
      ...createInitialRuntimeState("session_collect_evidence_markdown", generatedAt),
      acceptanceEvidenceIndex: { records },
    };

    const report = buildAcceptanceReport(state, generatedAt);
    const markdown = buildAcceptanceReportArtifacts(report).find((artifact) => artifact.format === "md")?.content ?? "";

    expect(markdown).toContain("## Capability Flags");
    expect(markdown).toContain("- cap.collect.enabled: disabled");
    expect(markdown).toContain("## Proof Surface Inventory");
    expect(markdown).toContain("- browser_ui_evidence:");
    expect(markdown).toContain("- scenario_collect_only_readiness_boundary: limited");
    expect(markdown).toContain("coveredProofSurfaces: product_contract_unit_evidence, adapter_contract_evidence, saved_fixture_evidence");
    expect(markdown).toContain("missingProofSurfaces: browser_ui_evidence");
  });

  it("summarizes proof surface coverage and missing release requirements in the acceptance report", () => {
    const generatedAt = "2026-01-01T00:00:00.000Z";
    const records = collectOnlyLocalEvidence(generatedAt).map((record) => ({
      ...record,
      sessionId: "session_proof_surface_inventory",
      scenarioId: "scenario_collect_only_readiness_boundary",
    }));
    const state = {
      ...createInitialRuntimeState("session_proof_surface_inventory", generatedAt),
      acceptanceEvidenceIndex: { records },
    };

    const report = buildAcceptanceReport(state, generatedAt);
    const product = report.proofSurfaceInventory.find((item) => item.proofSurface === "product_contract_unit_evidence");
    const browser = report.proofSurfaceInventory.find((item) => item.proofSurface === "browser_ui_evidence");
    const live = report.proofSurfaceInventory.find((item) => item.proofSurface === "live_smoke_evidence");

    expect(product).toMatchObject({
      evidenceRecords: 1,
      acceptedEvidenceRecords: 1,
      blockedEvidenceRecords: 0,
    });
    expect(browser?.requiredByReleaseGates).toBeGreaterThan(0);
    expect(browser?.missingReleaseGateRequirements).toBeGreaterThan(0);
    expect(live?.requiredByReleaseGates).toBeGreaterThan(0);
    expect(live?.missingReleaseGateRequirements).toBeGreaterThan(0);
  });

  it("renders fixture, harness, live-smoke, and manual-account evidence inventories", () => {
    const generatedAt = "2026-01-01T00:00:00.000Z";
    const records = [
      {
        evidenceId: "fixture_response_surface",
        sessionId: "session_evidence_inventory",
        scenarioId: "scenario_response_safety_fail_closed",
        releaseGateId: "response_safety_enforced",
        proofSurface: "saved_fixture_evidence" as const,
        state: "fixture_verified" as const,
        fixtureName: "hh_response_form_optional_cover_letter_one_resume_test_absent",
        artifactPath: "fixtures/hh_response_form_optional_cover_letter_one_resume_test_absent/index.html",
        validationRuleId: "hh_response_surface_followup_fixture_smoke",
        validated: true,
        createdAt: generatedAt,
      },
      {
        evidenceId: "harness_response_surface",
        targetProfile: "electron_desktop" as const,
        sessionId: "session_evidence_inventory",
        scenarioId: "scenario_response_safety_fail_closed",
        proofSurface: "synthetic_harness_evidence" as const,
        state: "harness_observed" as const,
        harnessRunId: "harness_inventory",
        artifactPath: "artifacts/harness/harness_inventory/response_surface.json",
        validationRuleId: "harness_inventory_rule",
        validated: true,
        createdAt: generatedAt,
      },
      {
        evidenceId: "live_response_surface_missing",
        targetProfile: "electron_desktop" as const,
        sessionId: "session_evidence_inventory",
        scenarioId: "scenario_harness_live_smoke_and_release_verdict",
        releaseGateId: "live_smoke_boundary",
        proofSurface: "live_smoke_evidence" as const,
        state: "blocked" as const,
        liveSmokeNote: "Live proof skipped: no current hh.ru browser sample.",
        validationRuleId: "live_smoke_boundary",
        validated: true,
        createdAt: generatedAt,
      },
      {
        evidenceId: "manual_account_missing",
        targetProfile: "electron_desktop" as const,
        sessionId: "session_evidence_inventory",
        scenarioId: "scenario_harness_live_smoke_and_release_verdict",
        releaseGateId: "accepted_submit_evidence",
        proofSurface: "manual_account_evidence" as const,
        state: "blocked" as const,
        manualAccountNote: "Manual account proof skipped: no operator note supplied.",
        validationRuleId: "manual_account_boundary",
        validated: true,
        createdAt: generatedAt,
      },
    ];
    const state = {
      ...createInitialRuntimeState("session_evidence_inventory", generatedAt),
      acceptanceEvidenceIndex: { records },
    };

    const report = buildAcceptanceReport(state, generatedAt);
    const markdown = buildAcceptanceReportArtifacts(report).find((artifact) => artifact.format === "md")?.content ?? "";

    expect(report.evidenceInventory.fixtures[0]).toMatchObject({
      fixtureName: "hh_response_form_optional_cover_letter_one_resume_test_absent",
      fixtureFreshness: "unknown",
      liveSmokeObligation: "required",
    });
    expect(report.evidenceInventory.harness[0]).toMatchObject({ harnessRunId: "harness_inventory" });
    expect(report.evidenceInventory.liveSmoke[0]).toMatchObject({
      skippedWithReason: "Live proof skipped: no current hh.ru browser sample.",
    });
    expect(report.evidenceInventory.manualAccount[0]).toMatchObject({
      skippedWithReason: "Manual account proof skipped: no operator note supplied.",
    });
    expect(markdown).toContain("## Fixture Inventory");
    expect(markdown).toContain("liveSmokeObligation: required");
    expect(markdown).toContain("## Harness Evidence");
    expect(markdown).toContain("## Live Smoke Records");
    expect(markdown).toContain("skippedWithReason: Live proof skipped: no current hh.ru browser sample.");
    expect(markdown).toContain("## Manual Account Records");
  });

  it("renders acceptance report markdown export as readable release truth rather than object stringification", () => {
    const generatedAt = "2026-01-01T00:00:00.000Z";
    const state = createInitialRuntimeState("session_acceptance_export_markdown", generatedAt);
    const report = buildAcceptanceReport(state, generatedAt);

    const snapshot = buildAcceptanceReportMarkdownExportSnapshot({
      sessionId: state.sessionId,
      generatedAt,
      acceptanceReport: report,
    });

    expect(snapshot.content).toContain("- releaseVerdict: not_ready");
    expect(snapshot.content).toContain("## Capability Flags");
    expect(snapshot.content).toContain("- cap.collect.enabled: disabled");
    expect(snapshot.content).toContain("disabledReason: red_gates_not_passed:");
    expect(snapshot.content).toContain("## Red Gates");
    expect(snapshot.content).toContain("## Proof Surface Inventory");
    expect(snapshot.content).toContain("## Fixture Inventory");
    expect(snapshot.content).toContain("## Live Smoke Records");
    expect(snapshot.content).toContain("## Manual Account Records");
    expect(snapshot.content).not.toContain("[object Object]");
  });

  it("keeps response safety blocked on browser evidence after local product and adapter smoke evidence is present", () => {
    const generatedAt = "2026-01-01T00:00:00.000Z";
    const records = [
      {
        evidenceId: "response_safety_product_contract_smoke",
        sessionId: "session_response_safety_evidence",
        scenarioId: "scenario_response_safety_fail_closed",
        releaseGateId: "response_safety_enforced",
        proofSurface: "product_contract_unit_evidence" as const,
        state: "accepted" as const,
        validationRuleId: "hh_response_safety_submit_evidence_smoke",
        validated: true,
        createdAt: generatedAt,
      },
      {
        evidenceId: "response_safety_adapter_contract_smoke",
        sessionId: "session_response_safety_evidence",
        scenarioId: "scenario_response_safety_fail_closed",
        releaseGateId: "response_safety_enforced",
        proofSurface: "adapter_contract_evidence" as const,
        state: "accepted" as const,
        validationRuleId: "hh_response_safety_submit_evidence_smoke",
        validated: true,
        createdAt: generatedAt,
      },
    ];
    const state = {
      ...createInitialRuntimeState("session_response_safety_evidence", generatedAt),
      acceptanceEvidenceIndex: { records },
    };

    const report = buildAcceptanceReport(state, generatedAt);
    const decision = report.redGateDecisions.find((item) => item.redGateId === "red_gate_response_safety_enforced");

    expect(decision).toMatchObject({
      passed: false,
      reasonCode: "response_safety_evidence_missing:browser_ui_evidence",
      evidenceRefs: records.map((record) => record.evidenceId),
    });
  });

  it("keeps accepted submit evidence blocked on browser evidence after local submit contracts are present", () => {
    const generatedAt = "2026-01-01T00:00:00.000Z";
    const records = [
      {
        evidenceId: "accepted_submit_product_contract_tests",
        sessionId: "session_submit_evidence",
        scenarioId: "scenario_response_safety_fail_closed",
        releaseGateId: "accepted_submit_evidence",
        proofSurface: "product_contract_unit_evidence" as const,
        state: "accepted" as const,
        validationRuleId: "response_submit_boundary_tests",
        validated: true,
        createdAt: generatedAt,
      },
      {
        evidenceId: "accepted_submit_adapter_contract_tests",
        sessionId: "session_submit_evidence",
        scenarioId: "scenario_response_safety_fail_closed",
        releaseGateId: "accepted_submit_evidence",
        proofSurface: "adapter_contract_evidence" as const,
        state: "accepted" as const,
        validationRuleId: "hh_submit_content_bridge_tests",
        validated: true,
        createdAt: generatedAt,
      },
    ];
    const state = {
      ...createInitialRuntimeState("session_submit_evidence", generatedAt),
      acceptanceEvidenceIndex: { records },
    };

    const report = buildAcceptanceReport(state, generatedAt);
    const decision = report.redGateDecisions.find((item) => item.redGateId === "red_gate_submit_evidence_accepted");
    const bundle = report.evidenceBundles.find((item) => item.releaseGateId === "accepted_submit_evidence");

    expect(decision).toMatchObject({
      passed: false,
      reasonCode: "accepted_submit_evidence_missing:browser_ui_evidence",
      evidenceRefs: records.map((record) => record.evidenceId),
    });
    expect(bundle?.verdict).toBe("limited");
  });

  it("passes authoritative ledger gate when product and adapter contract evidence are present", () => {
    const generatedAt = "2026-01-01T00:00:00.000Z";
    const records = [
      {
        evidenceId: "authoritative_ledgers_product_contract_smoke",
        sessionId: "session_authoritative_ledgers",
        scenarioId: "scenario_runtime_truth_authoritative_projection",
        releaseGateId: "authoritative_ledgers_and_projection",
        proofSurface: "product_contract_unit_evidence" as const,
        state: "accepted" as const,
        validationRuleId: "runtime_truth_boundary_smoke",
        validated: true,
        createdAt: generatedAt,
      },
      {
        evidenceId: "authoritative_ledgers_adapter_contract_tests",
        sessionId: "session_authoritative_ledgers",
        scenarioId: "scenario_runtime_truth_authoritative_projection",
        releaseGateId: "authoritative_ledgers_and_projection",
        proofSurface: "adapter_contract_evidence" as const,
        state: "accepted" as const,
        validationRuleId: "hh_and_ai_provider_port_contract_tests",
        validated: true,
        createdAt: generatedAt,
      },
    ];
    const state = {
      ...createInitialRuntimeState("session_authoritative_ledgers", generatedAt),
      acceptanceEvidenceIndex: { records },
    };

    const report = buildAcceptanceReport(state, generatedAt);
    const decision = report.redGateDecisions.find((item) => item.redGateId === "red_gate_authoritative_ledgers");
    const scenario = report.scenarios.find((item) => item.scenarioId === "scenario_runtime_truth_authoritative_projection");

    expect(decision).toMatchObject({
      passed: true,
      reasonCode: "red_gate_passed",
      evidenceRefs: records.map((record) => record.evidenceId),
    });
    expect(scenario).toMatchObject({
      state: "accepted",
      evidenceRefs: records.map((record) => record.evidenceId),
    });
  });

  it("derives collect capability from passed red gates and keeps missing-gate capabilities closed", () => {
    const generatedAt = "2026-01-01T00:00:00.000Z";
    const collectRecords = [
      ...collectOnlyLocalEvidence(generatedAt),
      {
        evidenceId: "collect_browser_ui_evidence",
        targetProfile: "electron_desktop" as const,
        releaseGateId: "collect_only_readiness_boundary",
        proofSurface: "browser_ui_evidence" as const,
        state: "browser_verified" as const,
        browserRunId: "browser_collect",
        validationRuleId: "electron_desktop_collect_page_agent_v1",
        validated: true,
        createdAt: generatedAt,
      },
      {
        evidenceId: "electron_host_protocol_evidence",
        targetProfile: "electron_desktop" as const,
        scenarioId: "scenario_electron_desktop_host_protocol",
        releaseGateId: "electron_host_protocol_boundary",
        proofSurface: "browser_ui_evidence" as const,
        state: "browser_verified" as const,
        browserRunId: "electron_host",
        harnessRunId: "electron_host",
        validationRuleId: "electron_desktop_host_protocol_v1",
        validated: true,
        createdAt: generatedAt,
      },
      {
        evidenceId: "acceptance_report_exists",
        releaseGateId: "acceptance_report_exists",
        proofSurface: "product_contract_unit_evidence" as const,
        state: "accepted" as const,
        validationRuleId: "acceptance_report_artifact_generated",
        validated: true,
        createdAt: generatedAt,
      },
      {
        evidenceId: "authoritative_ledgers_product_contract_smoke",
        releaseGateId: "authoritative_ledgers_and_projection",
        proofSurface: "product_contract_unit_evidence" as const,
        state: "accepted" as const,
        validationRuleId: "runtime_truth_boundary_smoke",
        validated: true,
        createdAt: generatedAt,
      },
      {
        evidenceId: "authoritative_ledgers_adapter_contract_tests",
        releaseGateId: "authoritative_ledgers_and_projection",
        proofSurface: "adapter_contract_evidence" as const,
        state: "accepted" as const,
        validationRuleId: "hh_and_ai_provider_port_contract_tests",
        validated: true,
        createdAt: generatedAt,
      },
    ].map((record) => ({ ...record, sessionId: "session_collect_ready" }));
    const state = {
      ...createInitialRuntimeState("session_collect_ready", generatedAt),
      acceptanceEvidenceIndex: { records: collectRecords },
    };

    const report = buildAcceptanceReport(state, generatedAt);
    const collectFlag = report.releaseVerdict.capabilityFlags.find((flag) => flag.name === "cap.collect.enabled");
    const aiFlag = report.releaseVerdict.capabilityFlags.find((flag) => flag.name === "cap.ai_processing.enabled");

    expect(collectFlag).toMatchObject({
      enabled: true,
      readiness: "ready_for_collect",
    });
    expect(collectFlag?.disabledReason).toBeUndefined();
    expect(collectFlag?.evidenceRefs).toContain("collect_browser_ui_evidence");
    expect(aiFlag).toMatchObject({
      enabled: false,
      readiness: "not_ready",
    });
    expect(aiFlag?.disabledReason).toContain("red_gates_not_passed:");
  });
});

function sha256Text(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
