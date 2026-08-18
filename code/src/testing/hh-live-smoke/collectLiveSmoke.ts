import { readHhSearchPageTypedObservation } from "../../adapters/hh/page-recognition/search/readHhSearchPage";
import { captureHhPageSurfaceSnapshot } from "../../adapters/hh/page-recognition/live-dom/captureHhPageSurfaceSnapshot";
import type { HhSearchSourcePageObservation } from "../../adapters/hh/search/HhSearchSourceState";
import { buildHhLiveSmokeEvidence, type HhLiveSmokeResult, type HhLiveSmokeSample } from "./HhLiveSmoke";

export function collectLiveSmoke(sample: HhLiveSmokeSample, checkedAt?: string): HhLiveSmokeResult<HhSearchSourcePageObservation> {
  const surface = captureHhPageSurfaceSnapshot(sample.document);
  const typed = readHhSearchPageTypedObservation(sample.document, { normalizedPageUrl: sample.currentUrl, observedAt: sample.capturedAt, evidenceRef: sample.artifactPath });
  const recognized = surface.provider === "hh" && surface.pageKind === "search" &&
    (typed.observation.previewRecords.length > 0 || typed.observation.reliableEmpty) &&
    !typed.observation.diagnostics.some((code) => code === "local_source_unavailable" || code === "hydration_timeout" || code === "unknown_response_surface");
  const proof = buildHhLiveSmokeEvidence(sample, { contour: "collect", recognized, pageKind: surface.pageKind, checkedAt });
  return { contour: "collect", pageKind: surface.pageKind, recognized, observation: typed.observation, evidence: proof.evidence, diagnostics: [...typed.observation.diagnostics, ...proof.diagnostics] };
}
