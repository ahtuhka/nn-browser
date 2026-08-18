export type DesktopWorkspaceMode = "browser" | "candidate_crm" | "candidate_crm2";

export type DesktopWorkspaceLayout = {
  showBrowser: boolean;
  showCompanion: boolean;
  hideBrowserView: boolean;
};

export function isCandidateCrmDailyDigestWorkItem(workItemId: string | null | undefined): boolean {
  return workItemId?.startsWith("crm_daily_digest_") ?? false;
}

export function resolveDesktopWorkspace(mode: DesktopWorkspaceMode, companionPreferred: boolean): DesktopWorkspaceLayout {
  if (mode !== "browser") return { showBrowser: false, showCompanion: false, hideBrowserView: true };
  return { showBrowser: true, showCompanion: companionPreferred, hideBrowserView: false };
}
