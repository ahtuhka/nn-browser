import type { HhPageSurfaceSnapshot } from "../page-recognition/live-dom/HhPageSurfaceSnapshot";
import type { HhBlockerObservation } from "./HhBlockerObservation";

export function classifyHhGlobalBlockerCandidate(surface: HhPageSurfaceSnapshot, observedAt = new Date().toISOString()): HhBlockerObservation | null {
  if (surface.pageKind !== "captcha" && surface.pageKind !== "global_login") return null;
  const login = surface.pageKind === "global_login";
  return {
    observationName: login ? "global_login_candidate" : "global_captcha_candidate",
    blockerClass: login ? "hh_global_login" : "hh_captcha",
    scope: "global",
    url: surface.observedUrl ?? undefined,
    diagnostics: [login ? "global_login_candidate" : "captcha_candidate"],
    evidenceRefs: [surface.observedUrl ?? surface.title ?? surface.pageKind],
    observedAt,
  };
}
