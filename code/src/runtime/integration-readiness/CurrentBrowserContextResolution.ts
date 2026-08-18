import type { HhCurrentContextObservation, HhCurrentContextResolution } from "../../adapters/hh/contracts/hhObservations";
import type { SourceBatch } from "../../domain/source/SourceBatch";

export const CURRENT_BROWSER_CONTEXT_RESOLUTION_ORDER: HhCurrentContextResolution[] = [
  "active_hh_tab",
  "fallback_open_search_tabs",
  "fallback_open_vacancy_tabs",
  "no_source_available",
] as const;

export type CurrentBrowserContextResolutionResult = {
  resolution: HhCurrentContextResolution;
  sourceBatch?: SourceBatch;
  terminalReason?: "no_source_available";
  diagnostics: HhCurrentContextObservation["diagnostics"];
};

export function acceptCurrentBrowserContextObservation(
  observation: HhCurrentContextObservation,
): CurrentBrowserContextResolutionResult {
  if (observation.resolution === "no_source_available") {
    return { resolution: observation.resolution, terminalReason: "no_source_available", diagnostics: observation.diagnostics };
  }
  return {
    resolution: observation.resolution,
    sourceBatch: {
      sourceBatchId: observation.sourceBatchId ?? `source_batch_${observation.resolution}`,
      sources: [{
        sourceId: observation.sourceBatchId ?? observation.resolution,
        type: observation.sourceType === "hh_vacancy" ? "current_hh_vacancy" : "current_hh_search",
        url: observation.url ?? "",
        label: "current browser context",
        enabled: true,
        notes: "resolved by hh.inspect_current_context",
        tags: [observation.resolution],
        importRowNumber: null,
        validationState: "valid",
        originalUrl: observation.url ?? "",
        sourceAttributionKey: observation.sourceBatchId ?? observation.resolution,
        sourceResolutionBranch: observation.resolution,
      }],
      createdAt: new Date().toISOString(),
    },
    diagnostics: observation.diagnostics,
  };
}
