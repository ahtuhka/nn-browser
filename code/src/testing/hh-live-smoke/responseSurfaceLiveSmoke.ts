import { captureHhPageSurfaceSnapshot } from "../../adapters/hh/page-recognition/live-dom/captureHhPageSurfaceSnapshot";
import type { HhResponseMatrix } from "../../adapters/hh/contracts/HhResponseMatrix";
import { readHhResponseMatrix } from "../../adapters/hh/page-recognition/response/readHhResponseMatrix";
import { buildHhLiveSmokeEvidence, type HhLiveSmokeResult, type HhLiveSmokeSample } from "./HhLiveSmoke";

export function responseSurfaceLiveSmoke(sample: HhLiveSmokeSample, checkedAt?: string): HhLiveSmokeResult<HhResponseMatrix> {
  const surface = captureHhPageSurfaceSnapshot(sample.document);
  const observation = readHhResponseMatrix(sample.document, { observedAt: sample.capturedAt });
  const recognized = surface.provider === "hh" && surface.pageKind === "response_form" && observation.observation.phase !== "unknown";
  const proof = buildHhLiveSmokeEvidence(sample, { contour: "response_surface", recognized, pageKind: surface.pageKind, checkedAt });
  return { contour: "response_surface", pageKind: surface.pageKind, recognized, observation, evidence: proof.evidence, diagnostics: [...observation.observation.diagnostics, ...proof.diagnostics] };
}
