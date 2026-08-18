import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseHTML } from "linkedom";
import { resolveWorkspacePath } from "../workspaceRoot";
import { DEEPSEEK_COMMAND_IDS, readDeepSeekFreshChatSetup, readDeepSeekPageObservation } from "../../src/adapters/deepseek";
import { DEEPSEEK_BROWSER_SURFACE } from "../../src/adapters/deepseek/browser-surface/deepSeekBrowserSurface";
import type { DeepSeekRunStageCommand } from "../../src/adapters/deepseek/contracts/deepseekCommands";
import type { DeepSeekSettings } from "../../src/domain/settings/DeepSeekSettings";
import type { AcceptanceEvidenceRecord } from "../../src/runtime/acceptance/AcceptanceEvidenceRecord";
import { readProviderGate } from "../../src/adapters/deepseek/dom/readProviderGate";
import { isExactDeepSeekLocalRefusal } from "../../src/runtime/hh-ai-stages/deepSeekRefusal";
import { deepSeekAssistantMainHtml, deepSeekConversationUrl, deepSeekFreshSettingsHtml, deepSeekRootUrl } from "../../src/testing/providerDomTestFixtures";
import { attachCurrentEvidenceAuthority } from "../acceptance/acceptanceEvidenceAuthority";
import type { AcceptanceTargetProfile } from "../../src/runtime/acceptance/AcceptanceTargetProfile";

type DeepSeekLiveContour = "fresh_settings" | "bound_answer" | "provider_health";

type DeepSeekLiveSmokeSample = {
  provenance: "saved_fixture" | "current_live_browser";
  document: Document;
  currentUrl: string;
  capturedAt: string;
  visibleSurfaceConfirmed: boolean;
  artifactPath?: string;
  artifactSha256?: string;
  browserArtifactPath?: string;
  browserArtifactSha256?: string;
  fixtureName?: string;
  browserRunId?: string;
  pageTitle?: string;
  operatorNote?: string;
  targetProfile?: AcceptanceTargetProfile;
};

type DeepSeekLiveSmokeResult = {
  contour: DeepSeekLiveContour;
  recognized: boolean;
  observationSummary: Record<string, unknown>;
  evidence: AcceptanceEvidenceRecord[];
  diagnostics: string[];
};

type DeepSeekLiveMeta = {
  artifactPath: string;
  browserArtifactPath?: string;
  contour?: DeepSeekLiveContour;
  url: string;
  title?: string;
  capturedAt: string;
  visible: boolean;
  browserRunId: string;
  operatorNote?: string;
  settings?: DeepSeekSettings;
  preSubmitAssistantCount?: number;
  stage?: DeepSeekRunStageCommand["stage"];
  promptHash?: string;
  promptText?: string;
  targetProfile?: AcceptanceTargetProfile;
};

const checkedAt = new Date().toISOString();
const defaultSettings: DeepSeekSettings = { deepThinkEnabled: false, searchEnabled: false, responseMode: "instant" };
const controlledStage1Answer = [
  "ROUTE_GOOD",
  "FIT_CAPSULE_START",
  "primaryFactor=strong_match",
  "confidence=high",
  "FIT_CAPSULE_END",
].join("\n");

const freshFixture = freshSettingsLiveSmoke(sample(
  "saved_fixture",
  deepSeekFreshSettingsHtml(defaultSettings),
  deepSeekRootUrl(),
  checkedAt,
  { fixtureName: "controlled_fresh_settings", artifactPath: "controlled_fresh_settings.html" },
), checkedAt, defaultSettings);

const boundFixture = boundAnswerLiveSmoke(sample(
  "saved_fixture",
  deepSeekAssistantMainHtml(controlledStage1Answer),
  deepSeekConversationUrl("fixture"),
  checkedAt,
  { fixtureName: "controlled_bound_answer", artifactPath: "controlled_bound_answer.html" },
), checkedAt, { preSubmitAssistantCount: 0 });

const providerFixture = providerHealthLiveSmoke(sample(
  "saved_fixture",
  `<!doctype html><html><body><main>Sign in to continue with DeepSeek <input type="password" aria-label="password"></main></body></html>`,
  deepSeekRootUrl(),
  checkedAt,
  { fixtureName: "controlled_provider_gate", artifactPath: "controlled_provider_gate.html" },
), checkedAt, {});

const fakeLive = freshSettingsLiveSmoke(sample(
  "current_live_browser",
  deepSeekFreshSettingsHtml(defaultSettings),
  "file:///fake-deepseek.html",
  checkedAt,
  { browserRunId: "fake", artifactPath: "fake-deepseek.html" },
), checkedAt, defaultSettings);

const staleLive = freshSettingsLiveSmoke(sample(
  "current_live_browser",
  deepSeekFreshSettingsHtml(defaultSettings),
  deepSeekRootUrl(),
  "2026-01-01T00:00:00.000Z",
  { browserRunId: "stale", artifactPath: "stale-deepseek.html" },
), checkedAt, defaultSettings);

const live = readOptionalLiveSample(checkedAt);
writeOptionalLiveEvidence(live);

const report = {
  controlledContours: {
    freshSettings: freshFixture.recognized,
    boundAnswer: boundFixture.recognized,
    providerHealth: providerFixture.recognized,
  },
  fixtureProofSurfaces: [freshFixture, boundFixture, providerFixture].flatMap((result) => result.evidence.map((record) => record.proofSurface)),
  fakeLiveAccepted: fakeLive.evidence.some((record) => record.validated),
  staleLiveAccepted: staleLive.evidence.some((record) => record.validated),
  currentLive: live ? {
    contour: live.contour,
    recognized: live.recognized,
    observationSummary: live.observationSummary,
    evidence: live.evidence.map(({ proofSurface, state, validated, browserRunId }) => ({ proofSurface, state, validated, browserRunId })),
    diagnostics: live.diagnostics,
  } : "not_run_set_NN_DEEPSEEK_LIVE_SAMPLE_META",
};

console.log(JSON.stringify(report, null, 2));

if (
  !freshFixture.recognized ||
  !boundFixture.recognized ||
  !providerFixture.recognized ||
  fakeLive.evidence.some((record) => record.validated) ||
  staleLive.evidence.some((record) => record.validated) ||
  (live && (!live.recognized || live.evidence.some((record) => !record.validated)))
) process.exitCode = 1;

function freshSettingsLiveSmoke(sample: DeepSeekLiveSmokeSample, checkedAt: string, settings: DeepSeekSettings): DeepSeekLiveSmokeResult {
  const result = readDeepSeekFreshChatSetup(sample.document, {
    commandId: DEEPSEEK_COMMAND_IDS.createFreshChat,
    operationId: "op_deepseek_live_fresh_settings",
    sessionId: "session_deepseek_live_smoke",
    correlationId: "corr_deepseek_live_smoke",
    aiTaskId: "ai_deepseek_live_fresh_settings",
    settings,
    timeoutMs: 120000,
  });
  const recognized = result.ok;
  const evidence = buildDeepSeekLiveSmokeEvidence(sample, {
    checkedAt,
    contour: "fresh_settings",
    recognized,
    detail: recognized ? "fresh chat settings verified" : result.reason,
  });
  return {
    contour: "fresh_settings",
    recognized,
    observationSummary: recognized ? { observedSettings: result.observation.observedSettings } : {},
    evidence: evidence.evidence,
    diagnostics: [...result.diagnostics, ...evidence.diagnostics],
  };
}

function boundAnswerLiveSmoke(
  sample: DeepSeekLiveSmokeSample,
  checkedAt: string,
  options: Pick<DeepSeekLiveMeta, "preSubmitAssistantCount" | "stage" | "promptHash" | "promptText">,
): DeepSeekLiveSmokeResult {
  const { observation, boundAnswer } = readDeepSeekPageObservation(sample.document, command(options));
  const recognized = Boolean(boundAnswer);
  const evidence = buildDeepSeekLiveSmokeEvidence(sample, {
    checkedAt,
    contour: "bound_answer",
    recognized,
    detail: recognized ? `bound assistant answer at index ${boundAnswer?.bindingEvidence.assistantAnswerIndex}` : observation.observationName,
    promptHash: options.promptHash ?? "live_smoke_prompt_hash",
    preSubmitAssistantCount: options.preSubmitAssistantCount ?? 0,
  });
  return {
    contour: "bound_answer",
    recognized,
    observationSummary: {
      observationName: observation.observationName,
      assistantAnswerIndex: boundAnswer?.bindingEvidence.assistantAnswerIndex,
      answerHash: boundAnswer?.answerHash,
    },
    evidence: evidence.evidence,
    diagnostics: [...observation.diagnostics, ...evidence.diagnostics],
  };
}

function providerHealthLiveSmoke(
  sample: DeepSeekLiveSmokeSample,
  checkedAt: string,
  options: Pick<DeepSeekLiveMeta, "preSubmitAssistantCount" | "stage" | "promptHash" | "promptText">,
): DeepSeekLiveSmokeResult {
  const providerGate = readProviderGate(sample.document, sample.capturedAt);
  const { observation, boundAnswer } = readDeepSeekPageObservation(sample.document, command(options));
  const exactRefusal = Boolean(boundAnswer && isExactDeepSeekLocalRefusal(boundAnswer.text));
  const recognized = providerGate.state !== "usable" || exactRefusal;
  const detail = exactRefusal ? "exact DeepSeek local refusal observed" : providerGate.state;
  const evidence = buildDeepSeekLiveSmokeEvidence(sample, {
    checkedAt,
    contour: "provider_health",
    recognized,
    detail,
    promptHash: options.promptHash ?? "live_smoke_prompt_hash",
    preSubmitAssistantCount: options.preSubmitAssistantCount ?? 0,
  });
  return {
    contour: "provider_health",
    recognized,
    observationSummary: {
      providerState: providerGate.state,
      diagnosticSubreason: providerGate.diagnosticSubreason,
      exactRefusal,
      observationName: observation.observationName,
    },
    evidence: evidence.evidence,
    diagnostics: [...observation.diagnostics, ...evidence.diagnostics],
  };
}

function buildDeepSeekLiveSmokeEvidence(sample: DeepSeekLiveSmokeSample, input: {
  contour: DeepSeekLiveContour;
  recognized: boolean;
  checkedAt: string;
  detail: string;
  promptHash?: string;
  preSubmitAssistantCount?: number;
}): Pick<DeepSeekLiveSmokeResult, "evidence" | "diagnostics"> {
  const live = sample.provenance === "current_live_browser";
  const currentLive = validCurrentLiveSample(sample, input.checkedAt);
  const valid = input.recognized && (live ? currentLive : Boolean(sample.fixtureName && sample.artifactPath));
  const diagnostics = [
    ...(input.recognized ? [] : [`deepseek_${input.contour}_surface_unrecognized`]),
    ...(live && !currentLive ? ["current_live_browser_provenance_invalid"] : []),
  ];
  const base = {
    scenarioId: "scenario_deepseek_consent_handoff_chronology",
    releaseGateId: gate(input.contour),
    artifactPath: sample.artifactPath,
    artifactSha256: sample.artifactSha256,
    validationRuleId: `deepseek_${input.contour}_live_smoke_boundary`,
    validated: valid,
    createdAt: sample.capturedAt,
  };
  if (!live) return {
    diagnostics,
    evidence: [{
      ...base,
      evidenceId: `deepseek_${input.contour}_saved_fixture_${sample.fixtureName ?? "unidentified"}`,
      proofSurface: "saved_fixture_evidence",
      state: valid ? "fixture_verified" : "blocked",
      fixtureName: sample.fixtureName,
    }],
  };
  return {
    diagnostics,
    evidence: (["browser_ui_evidence", "live_smoke_evidence"] as const).map((proofSurface) => ({
      ...base,
      artifactPath: proofSurface === "browser_ui_evidence" ? sample.browserArtifactPath ?? sample.artifactPath : sample.artifactPath,
      artifactSha256: proofSurface === "browser_ui_evidence" ? sample.browserArtifactSha256 ?? sample.artifactSha256 : sample.artifactSha256,
      evidenceId: `deepseek_${input.contour}_${proofSurface}_${sample.browserRunId ?? "unidentified"}`,
      proofSurface,
      state: valid ? (proofSurface === "browser_ui_evidence" ? "browser_verified" : "live_verified") : "blocked",
      browserRunId: sample.browserRunId,
      targetProfile: sample.targetProfile,
      liveSmokeNote: valid ? `Current visible DeepSeek DOM sampled read-only: ${input.detail}.` : "Live proof rejected: current visible DeepSeek browser provenance was not established.",
      currentUrl: sample.currentUrl,
      pageTitle: sample.pageTitle,
      operatorNote: sample.operatorNote,
      promptHash: input.promptHash,
      preSubmitAssistantCount: input.preSubmitAssistantCount,
    })),
  };
}

function gate(contour: DeepSeekLiveContour): string {
  if (contour === "fresh_settings") return "deepseek_fresh_chat_and_settings_verified";
  if (contour === "bound_answer") return "deepseek_bound_answer_and_same_chat_retry";
  return "deepseek_refusal_and_provider_health";
}

function validCurrentLiveSample(sample: DeepSeekLiveSmokeSample, checkedAt: string): boolean {
  const captured = Date.parse(sample.capturedAt);
  const checked = Date.parse(checkedAt);
  let host = "";
  try { host = new URL(sample.currentUrl).hostname; } catch { return false; }
  return Boolean(
    sample.browserRunId &&
    sample.artifactPath &&
    sample.artifactSha256 &&
    sample.browserArtifactPath &&
    sample.browserArtifactSha256 &&
    sample.pageTitle?.trim() &&
    sample.operatorNote?.trim() &&
    sample.operatorNote.trim().length >= 10 &&
    sample.visibleSurfaceConfirmed &&
    sample.targetProfile === "electron_desktop" &&
    host === DEEPSEEK_BROWSER_SURFACE.hostName &&
    Number.isFinite(captured) &&
    Number.isFinite(checked) &&
    captured <= checked &&
    checked - captured <= 15 * 60_000,
  );
}

function readOptionalLiveSample(now: string): DeepSeekLiveSmokeResult | null {
  const metaPath = process.env.NN_DEEPSEEK_LIVE_SAMPLE_META;
  if (!metaPath) return null;
  const path = resolve(metaPath);
  if (!existsSync(path)) throw new Error(`DeepSeek live smoke metadata missing: ${path}`);
  const meta = JSON.parse(readFileSync(path, "utf8")) as DeepSeekLiveMeta;
  if (meta.targetProfile !== "electron_desktop") throw new Error("live smoke metadata must identify targetProfile=electron_desktop");
  if (!existsSync(meta.artifactPath)) throw new Error(`DeepSeek live smoke html missing: ${meta.artifactPath}`);
  if (meta.browserArtifactPath && !existsSync(meta.browserArtifactPath)) throw new Error(`DeepSeek live smoke browser artifact missing: ${meta.browserArtifactPath}`);
  const html = readFileSync(meta.artifactPath, "utf8");
  const liveSample = sample("current_live_browser", html, meta.url, meta.capturedAt, {
    artifactPath: meta.artifactPath,
    artifactSha256: sha256(Buffer.from(html, "utf8")),
    browserArtifactPath: meta.browserArtifactPath,
    browserArtifactSha256: meta.browserArtifactPath ? sha256(readFileSync(meta.browserArtifactPath)) : undefined,
    browserRunId: meta.browserRunId,
    visibleSurfaceConfirmed: meta.visible,
    pageTitle: meta.title,
    operatorNote: meta.operatorNote,
    targetProfile: meta.targetProfile,
  });
  const contour = process.env.NN_DEEPSEEK_LIVE_SAMPLE_CONTOUR ?? meta.contour ?? "fresh_settings";
  if (contour === "fresh_settings") return freshSettingsLiveSmoke(liveSample, now, meta.settings ?? defaultSettings);
  if (contour === "bound_answer") return boundAnswerLiveSmoke(liveSample, now, meta);
  if (contour === "provider_health") return providerHealthLiveSmoke(liveSample, now, meta);
  throw new Error(`unsupported NN_DEEPSEEK_LIVE_SAMPLE_CONTOUR: ${contour}`);
}

function writeOptionalLiveEvidence(live: DeepSeekLiveSmokeResult | null): void {
  if (!live || !live.evidence.some((record) => record.validated)) return;
  const browserRunId = live.evidence.find((record) => record.browserRunId)?.browserRunId ?? "unidentified";
  const evidencePath = resolve(process.env.NN_DEEPSEEK_LIVE_EVIDENCE_OUT ?? resolveWorkspacePath("artifacts", "live-smoke", `${safeFileName(browserRunId)}.acceptance-evidence.json`));
  mkdirSync(dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, `${JSON.stringify(attachCurrentEvidenceAuthority(live.evidence), null, 2)}\n`, "utf8");
}

function sample(provenance: DeepSeekLiveSmokeSample["provenance"], html: string, currentUrl: string, capturedAt: string, rest: Partial<DeepSeekLiveSmokeSample>): DeepSeekLiveSmokeSample {
  return { provenance, document: parseHTML(html).document, currentUrl, capturedAt, visibleSurfaceConfirmed: true, ...rest };
}

function command(options: Pick<DeepSeekLiveMeta, "preSubmitAssistantCount" | "stage" | "promptHash" | "promptText">): DeepSeekRunStageCommand {
  return {
    commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
    operationId: "op_deepseek_live_bound_answer",
    sessionId: "session_deepseek_live_smoke",
    correlationId: "corr_deepseek_live_smoke",
    aiTaskId: "ai_deepseek_live_bound_answer",
    stage: options.stage ?? "stage1_route_fit_capsule",
    promptText: options.promptText ?? "live smoke prompt",
    promptHash: options.promptHash ?? "live_smoke_prompt_hash",
    timeoutMs: 300000,
    attemptNumber: 1,
    preSubmitAssistantCount: options.preSubmitAssistantCount ?? 0,
  };
}

function safeFileName(value: string): string {
  return value.replace(/[^a-zA-Z0-9_.-]/g, "_");
}

function sha256(content: Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}
