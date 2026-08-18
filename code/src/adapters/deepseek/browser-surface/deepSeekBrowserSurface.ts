export const DEEPSEEK_BROWSER_SURFACE = {
  rootUrl: "https://chat.deepseek.com/",
  hostName: "chat.deepseek.com",
  hostPermissionPatterns: ["https://chat.deepseek.com/*"],
  contentScriptMatches: ["https://chat.deepseek.com/*"],
} as const;

export function isDeepSeekBrowserUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    return new URL(value).hostname === DEEPSEEK_BROWSER_SURFACE.hostName;
  } catch {
    return false;
  }
}
