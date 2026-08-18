import type { AcceptanceEvidenceRecord } from "../../runtime/acceptance/AcceptanceEvidenceRecord";
import type { HhPageSurfaceKind } from "../../adapters/hh/page-recognition/live-dom/HhPageSurfaceSnapshot";
import type { AcceptanceTargetProfile } from "../../runtime/acceptance/AcceptanceTargetProfile";

export type HhLiveSmokeSample = {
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

export type HhLiveSmokeResult<T> = {
  contour: "collect" | "vacancy" | "response_surface" | "resume_inventory";
  pageKind: HhPageSurfaceKind;
  recognized: boolean;
  observation: T;
  evidence: AcceptanceEvidenceRecord[];
  diagnostics: string[];
};

export function buildHhLiveSmokeEvidence(sample: HhLiveSmokeSample, input: {
  contour: HhLiveSmokeResult<unknown>["contour"];
  recognized: boolean;
  pageKind: HhPageSurfaceKind;
  checkedAt?: string;
}): Pick<HhLiveSmokeResult<unknown>, "evidence" | "diagnostics"> {
  const checkedAt = input.checkedAt ?? new Date().toISOString();
  const live = sample.provenance === "current_live_browser";
  const currentLive = validCurrentLiveSample(sample, checkedAt);
  const valid = input.recognized && (live ? currentLive : Boolean(sample.fixtureName && sample.artifactPath));
  const diagnostics = [
    ...(input.recognized ? [] : [`${input.contour}_surface_unrecognized`]),
    ...(live && !currentLive ? ["current_live_browser_provenance_invalid"] : []),
  ];
  const base = {
    scenarioId: scenario(input.contour),
    releaseGateId: gate(input.contour),
    artifactPath: sample.artifactPath,
    artifactSha256: sample.artifactSha256,
    validationRuleId: `hh_${input.contour}_live_smoke_boundary`,
    validated: valid,
    createdAt: sample.capturedAt,
  };
  if (!live) return {
    diagnostics,
    evidence: [{
      ...base,
      evidenceId: `hh_${input.contour}_saved_fixture_${sample.fixtureName ?? "unidentified"}`,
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
      evidenceId: `hh_${input.contour}_${proofSurface}_${sample.browserRunId ?? "unidentified"}`,
      proofSurface,
      state: valid ? (proofSurface === "browser_ui_evidence" ? "browser_verified" : "live_verified") : "blocked",
      browserRunId: sample.browserRunId,
      targetProfile: sample.targetProfile,
      liveSmokeNote: valid ? `Current visible hh.ru ${input.pageKind} DOM sampled read-only.` : "Live proof rejected: current visible hh.ru browser provenance was not established.",
      currentUrl: sample.currentUrl,
      pageTitle: sample.pageTitle,
      operatorNote: sample.operatorNote,
    })),
  };
}

function validCurrentLiveSample(sample: HhLiveSmokeSample, checkedAt: string): boolean {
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
    (host === "hh.ru" || host.endsWith(".hh.ru")) &&
    Number.isFinite(captured) &&
    Number.isFinite(checked) &&
    captured <= checked &&
    checked - captured <= 15 * 60_000,
  );
}

function gate(contour: HhLiveSmokeResult<unknown>["contour"]): string {
  if (contour === "collect" || contour === "vacancy") return "collect_only_readiness_boundary";
  if (contour === "resume_inventory") return "resume_upkeep_boundary";
  return "response_safety_enforced";
}

function scenario(contour: HhLiveSmokeResult<unknown>["contour"]): string {
  if (contour === "collect" || contour === "vacancy") return "scenario_collect_only_readiness_boundary";
  if (contour === "resume_inventory") return "scenario_resume_upkeep_boundary";
  return "scenario_response_safety_fail_closed";
}
