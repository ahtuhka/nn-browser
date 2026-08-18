import { isAbsolute, relative, resolve } from "node:path";

export const RETAIN_SENSITIVE_PROFILE_CONFIRMATION = "I_UNDERSTAND";

export type SmokeUserDataPolicy = {
  path: string;
  retained: boolean;
};

export function resolveSmokeUserDataPolicy({
  configuredPath,
  retainConfirmation,
  sourceRoot,
  tempRoot,
}: {
  configuredPath?: string;
  retainConfirmation?: string;
  sourceRoot: string;
  tempRoot: string;
}): SmokeUserDataPolicy | undefined {
  if (!configuredPath?.trim()) return undefined;
  const path = resolve(configuredPath);
  if (isInside(sourceRoot, path)) throw new Error("NN_DESKTOP_SMOKE_USER_DATA must be outside the source tree");
  if (isInside(tempRoot, path)) return { path, retained: false };
  if (retainConfirmation !== RETAIN_SENSITIVE_PROFILE_CONFIRMATION) {
    throw new Error(`A non-temporary smoke profile requires NN_DESKTOP_SMOKE_RETAIN_SENSITIVE=${RETAIN_SENSITIVE_PROFILE_CONFIRMATION}`);
  }
  return { path, retained: true };
}

export function retainedSmokeProfileManifest(now = new Date()) {
  return {
    schemaVersion: 1,
    sensitivity: "full_browser_profile",
    warning: "Contains browser credentials, storage and private page state. Do not place in a source archive.",
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 24 * 60 * 60_000).toISOString(),
  } as const;
}

function isInside(root: string, candidate: string): boolean {
  const path = relative(resolve(root), resolve(candidate));
  return path === "" || (!path.startsWith("..") && !isAbsolute(path));
}
