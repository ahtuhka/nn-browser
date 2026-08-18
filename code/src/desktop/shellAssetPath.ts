import { isAbsolute, relative, resolve } from "node:path";

export function resolveShellAssetPath(rendererRoot: string, rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "nn:" || url.hostname !== "app" || url.username || url.password || url.port || url.search || url.hash) return null;
    const root = resolve(rendererRoot);
    const asset = resolve(root, `.${decodeURIComponent(url.pathname)}`);
    const fromRoot = relative(root, asset);
    return fromRoot.startsWith("..") || isAbsolute(fromRoot) ? null : asset;
  } catch {
    return null;
  }
}
