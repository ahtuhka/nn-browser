import type { HhPageSurfaceSnapshot } from "../page-recognition/live-dom/HhPageSurfaceSnapshot";
import type { HhBlockerObservation } from "./HhBlockerObservation";

export function classifyHhVacancySpecificPermission(surface: HhPageSurfaceSnapshot, vacancyId: string, observedAt = new Date().toISOString()): HhBlockerObservation | null {
  if (surface.pageKind !== "vacancy_specific_permission_or_login") return null;
  return { observationName: "vacancy_specific_permission_or_login", blockerClass: "vacancy_specific_permission_or_login", scope: "vacancy", url: surface.observedUrl ?? undefined, checkId: vacancyId, diagnostics: ["vacancy_specific_permission_or_login"], evidenceRefs: [vacancyId, surface.observedUrl ?? "vacancy"], observedAt };
}
