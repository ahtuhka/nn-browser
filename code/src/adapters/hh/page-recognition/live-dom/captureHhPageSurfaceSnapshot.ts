import { captureHhDomSignalSnapshot } from "./captureHhDomSignalSnapshot";
import { captureHhPageGlobalSignals } from "./captureHhPageGlobalSignals";
import { classifyHhPageSurface } from "./classifyHhPageSurface";
import type { HhPageSurfaceSnapshot } from "./HhPageSurfaceSnapshot";

export function captureHhPageSurfaceSnapshot(document: Document): HhPageSurfaceSnapshot {
  const classification = classifyHhPageSurface(document);
  return {
    ...classification,
    observedUrl: document.location?.href ?? null,
    title: document.title || null,
    signals: captureHhDomSignalSnapshot(document),
    pageGlobals: captureHhPageGlobalSignals(document),
  };
}
