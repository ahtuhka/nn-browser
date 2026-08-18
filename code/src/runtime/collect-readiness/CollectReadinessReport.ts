import type { HhCurrentContextResolution } from "../../adapters/hh/contracts/hhObservations";
import type { SourceBatch } from "../../domain/source/SourceBatch";
import type { AcceptanceEvidenceRecord } from "../acceptance/AcceptanceEvidenceRecord";

export type CollectReadinessReport = {
  targetReadiness: "ready_for_collect";
  runMode: "collect";
  currentBrowserContextResolution: HhCurrentContextResolution;
  sourceBatch?: SourceBatch;
  sourceBatchAccepted: boolean;
  readOnlyCollectionVerified: boolean;
  vacancyObservationVerified: boolean;
  queueFreezeVerified: boolean;
  aiProcessingUsed: false;
  responseSubmitUsed: false;
  acceptanceEvidenceRecords: AcceptanceEvidenceRecord[];
  blockingReasons: string[];
};
