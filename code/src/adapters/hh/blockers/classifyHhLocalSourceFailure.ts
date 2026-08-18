import type { HhPageSurfaceSnapshot } from "../page-recognition/live-dom/HhPageSurfaceSnapshot";
import type { HhBlockerObservation } from "./HhBlockerObservation";

export function classifyHhLocalSourceFailure(surface: HhPageSurfaceSnapshot, sourceId: string, observedAt = new Date().toISOString()): HhBlockerObservation | null {
  if (surface.pageKind !== "archived_deleted_unavailable" && surface.riskState !== "local_unavailable") return null;
  return { observationName: "source_unavailable_or_error", blockerClass: "source_unavailable_or_error", scope: "source", url: surface.observedUrl ?? undefined, checkId: sourceId, diagnostics: ["local_source_unavailable"], evidenceRefs: [sourceId, surface.observedUrl ?? "source"], observedAt };
}
