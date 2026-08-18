import type { SourceBatch } from "../../../domain/source/SourceBatch";
import type { SourceInput, SourceResolutionBranch } from "../../../domain/source/SourceInput";
import type { HhSourceInputObservation } from "../source/HhSourceInputObservation";
import type { HhUrlClassification } from "../url/HhUrlClassification";
import type { HhSourceAcquisitionMode } from "../protocol/HhSourceAcquisitionMode";
import type { HhTabOwnership } from "../protocol/HhTabOwnership";
import type { HhCurrentContextTabSnapshot } from "./HhCurrentContextTabSnapshot";

export type HhCurrentContextResolutionObservationStatus = "resolved" | "no_source_available";

export type HhCurrentContextCandidate = {
  branch: SourceResolutionBranch;
  tab: HhCurrentContextTabSnapshot;
  urlClassification: HhUrlClassification;
  tabOwnership: HhTabOwnership;
  sourceAcquisitionMode: HhSourceAcquisitionMode;
  diagnostics: string[];
};

export type HhCurrentContextResolutionObservation = {
  status: HhCurrentContextResolutionObservationStatus;
  sourceResolutionBranch: SourceResolutionBranch;
  selectedCandidate: HhCurrentContextCandidate | null;
  sourceInput: SourceInput | null;
  sourceBatch: SourceBatch;
  sourceInputObservation: HhSourceInputObservation | null;
  candidates: HhCurrentContextCandidate[];
  diagnostics: string[];
};
