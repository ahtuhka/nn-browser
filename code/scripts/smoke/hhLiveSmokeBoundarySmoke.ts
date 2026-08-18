import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseHTML } from "linkedom";
import { resolveWorkspacePath } from "../workspaceRoot";
import { collectLiveSmoke, responseSurfaceLiveSmoke, resumeInventoryLiveSmoke, vacancyLiveSmoke, type HhLiveSmokeSample } from "../../src/testing/hh-live-smoke";
import { attachCurrentEvidenceAuthority } from "../acceptance/acceptanceEvidenceAuthority";

const checkedAt = new Date().toISOString();
const searchHtml = `<link rel="canonical" href="https://hh.ru/search/vacancy?text=ts"><main><div data-qa="vacancy-serp__vacancy"><a data-qa="serp-item__title" href="https://hh.ru/vacancy/42">Role</a><a data-qa="vacancy-serp__vacancy-employer" href="/employer/7">Company</a><a data-qa="vacancy-serp__vacancy_response" href="/applicant/vacancy_response?vacancyId=42">\u041e\u0442\u043a\u043b\u0438\u043a\u043d\u0443\u0442\u044c\u0441\u044f</a></div></main>`;
const fixture = collectLiveSmoke(sample("saved_fixture", searchHtml, "https://hh.ru/search/vacancy?text=ts", checkedAt, { fixtureName: "controlled_search", artifactPath: "controlled_search.html" }), checkedAt);
const fakeLive = collectLiveSmoke(sample("current_live_browser", searchHtml, "file:///fake-search.html", checkedAt, { browserRunId: "fake", artifactPath: "fake-search.html" }), checkedAt);
const oldLive = collectLiveSmoke(sample("current_live_browser", searchHtml, "https://hh.ru/search/vacancy?text=ts", "2026-01-01T00:00:00.000Z", { browserRunId: "stale", artifactPath: "stale.html" }), checkedAt);
const vacancy = vacancyLiveSmoke(sample("saved_fixture", `<link rel="canonical" href="https://hh.ru/vacancy/42"><main><h1 data-qa="vacancy-title">Role</h1><div data-qa="vacancy-description">Description</div></main>`, "https://hh.ru/vacancy/42", checkedAt, { fixtureName: "controlled_vacancy", artifactPath: "controlled_vacancy.html" }), checkedAt);
const response = responseSurfaceLiveSmoke(sample("saved_fixture", `<link rel="canonical" href="https://hh.ru/vacancy/42"><div data-qa="modal-overlay"><form id="RESPONSE_MODAL_FORM_ID"><button type="submit" data-qa="vacancy-response-submit-popup">Submit</button></form></div>`, "https://hh.ru/vacancy/42", checkedAt, { fixtureName: "controlled_response", artifactPath: "controlled_response.html" }), checkedAt);
const resume = resumeInventoryLiveSmoke(sample("saved_fixture", `<link rel="canonical" href="https://hh.ru/applicant/resumes"><main><div data-qa="resume"><a data-qa="resume-title-link" href="https://hh.ru/resume/a">A</a></div></main>`, "https://hh.ru/applicant/resumes", checkedAt, { fixtureName: "controlled_resume", artifactPath: "controlled_resume.html" }), checkedAt);

const live = readOptionalLiveSample(checkedAt);
writeOptionalLiveEvidence(live);
const report = {
  fixtureProofSurfaces: fixture.evidence.map((record) => record.proofSurface),
  fakeLiveAccepted: fakeLive.evidence.some((record) => record.validated),
  staleLiveAccepted: oldLive.evidence.some((record) => record.validated),
  contours: { collect: fixture.recognized, vacancy: vacancy.recognized, response: response.recognized, resume: resume.recognized },
  currentLive: live ? {
    contour: live.contour,
    pageKind: live.pageKind,
    recognized: live.recognized,
    observationSummary: summarizeObservation(live.observation),
    evidence: live.evidence.map(({ proofSurface, state, validated, browserRunId }) => ({ proofSurface, state, validated, browserRunId })),
    diagnostics: live.diagnostics,
  } : "not_run_set_NN_HH_LIVE_SAMPLE_META",
};
console.log(JSON.stringify(report, null, 2));
if (
  fixture.evidence.length !== 1 || fixture.evidence[0]?.proofSurface !== "saved_fixture_evidence" || !fixture.evidence[0].validated ||
  fakeLive.evidence.some((record) => record.validated) || oldLive.evidence.some((record) => record.validated) ||
  !Object.values(report.contours).every(Boolean) ||
  (live && (!live.recognized || live.evidence.some((record) => !record.validated)))
) process.exitCode = 1;

function sample(provenance: HhLiveSmokeSample["provenance"], html: string, currentUrl: string, capturedAt: string, rest: Partial<HhLiveSmokeSample>): HhLiveSmokeSample {
  return { provenance, document: parseHTML(html).document, currentUrl, capturedAt, visibleSurfaceConfirmed: true, ...rest };
}

function readOptionalLiveSample(now: string) {
  const metaPath = process.env.NN_HH_LIVE_SAMPLE_META;
  if (!metaPath) return null;
  const path = resolve(metaPath);
  if (!existsSync(path)) throw new Error(`live smoke metadata missing: ${path}`);
  const meta = JSON.parse(readFileSync(path, "utf8")) as { artifactPath: string; browserArtifactPath?: string; contour?: string; url: string; title?: string; capturedAt: string; visible: boolean; browserRunId: string; operatorNote?: string; targetProfile?: string };
  if (meta.targetProfile !== "electron_desktop") throw new Error("live smoke metadata must identify targetProfile=electron_desktop");
  if (!existsSync(meta.artifactPath)) throw new Error(`live smoke html missing: ${meta.artifactPath}`);
  if (meta.browserArtifactPath && !existsSync(meta.browserArtifactPath)) throw new Error(`live smoke browser artifact missing: ${meta.browserArtifactPath}`);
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
  const contour = process.env.NN_HH_LIVE_SAMPLE_CONTOUR ?? meta.contour ?? "collect";
  if (contour === "response_surface") return responseSurfaceLiveSmoke(liveSample, now);
  if (contour === "vacancy") return vacancyLiveSmoke(liveSample, now);
  if (contour === "resume_inventory") return resumeInventoryLiveSmoke(liveSample, now);
  if (contour === "collect") return collectLiveSmoke(liveSample, now);
  throw new Error(`unsupported NN_HH_LIVE_SAMPLE_CONTOUR: ${contour}`);
}

function summarizeObservation(observation: unknown): Record<string, unknown> {
  if (!observation || typeof observation !== "object") return {};
  const value = observation as Record<string, unknown>;
  return {
    previewRecords: Array.isArray(value.previewRecords) ? value.previewRecords.length : undefined,
    phase: typeof value.observation === "object" && value.observation ? (value.observation as { phase?: unknown }).phase : undefined,
    diagnostics: Array.isArray(value.diagnostics) ? value.diagnostics.slice(0, 5) : undefined,
  };
}

function writeOptionalLiveEvidence(live: ReturnType<typeof readOptionalLiveSample>): void {
  if (!live || !live.evidence.some((record) => record.validated)) return;
  const browserRunId = live.evidence.find((record) => record.browserRunId)?.browserRunId ?? "unidentified";
  const evidencePath = resolve(process.env.NN_HH_LIVE_EVIDENCE_OUT ?? resolveWorkspacePath("artifacts", "live-smoke", `${safeFileName(browserRunId)}.acceptance-evidence.json`));
  mkdirSync(dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, `${JSON.stringify(attachCurrentEvidenceAuthority(live.evidence), null, 2)}\n`, "utf8");
}

function safeFileName(value: string): string {
  return value.replace(/[^a-zA-Z0-9_.-]/g, "_");
}

function sha256(content: Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}
