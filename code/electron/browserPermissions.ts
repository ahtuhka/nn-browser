import { isAllowedSpaceUrl } from "../src/desktop/contracts";

export type BrowserPermissionDecision = "allow" | "prompt" | "deny";

export function browserPermissionDecision(permission: string, requestingUrl: string): BrowserPermissionDecision {
  if (!isAllowedSpaceUrl(requestingUrl)) return "deny";
  if (permission === "clipboard-sanitized-write" || permission === "fullscreen") return "allow";
  if (permission === "clipboard-read" || permission === "geolocation" || permission === "media" || permission === "notifications" || permission === "pointerLock") return "prompt";
  return "deny";
}
