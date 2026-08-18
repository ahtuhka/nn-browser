import { captureHhPageSurfaceSnapshot } from "../../adapters/hh/page-recognition/live-dom/captureHhPageSurfaceSnapshot";
import type { HhResumeInventoryObservation } from "../../adapters/hh/resume/HhResumeInventoryObservation";
import { readHhResumeInventory } from "../../adapters/hh/page-recognition/resume/readHhResumeInventory";
import { buildHhLiveSmokeEvidence, type HhLiveSmokeResult, type HhLiveSmokeSample } from "./HhLiveSmoke";

export function resumeInventoryLiveSmoke(sample: HhLiveSmokeSample, checkedAt?: string): HhLiveSmokeResult<HhResumeInventoryObservation> {
  const surface = captureHhPageSurfaceSnapshot(sample.document);
  const observation = readHhResumeInventory(sample.document);
  const recognized = surface.provider === "hh" && surface.pageKind === "resume_inventory" && observation.pageKind !== "unknown";
  const proof = buildHhLiveSmokeEvidence(sample, { contour: "resume_inventory", recognized, pageKind: surface.pageKind, checkedAt });
  return { contour: "resume_inventory", pageKind: surface.pageKind, recognized, observation, evidence: proof.evidence, diagnostics: [...observation.diagnostics, ...proof.diagnostics] };
}
