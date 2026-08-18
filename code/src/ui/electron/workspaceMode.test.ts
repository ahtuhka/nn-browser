import { describe, expect, it } from "vitest";
import { isCandidateCrmDailyDigestWorkItem, resolveDesktopWorkspace } from "./workspaceMode";

describe("desktop workspace mode", () => {
  it("removes both the browser view and Companion while Candidate CRM is open", () => {
    expect(resolveDesktopWorkspace("candidate_crm", true)).toEqual({
      showBrowser: false,
      showCompanion: false,
      hideBrowserView: true,
    });
    expect(resolveDesktopWorkspace("candidate_crm2", true)).toEqual({
      showBrowser: false,
      showCompanion: false,
      hideBrowserView: true,
    });
  });

  it("restores the browser and preserves the user's Companion preference", () => {
    expect(resolveDesktopWorkspace("browser", true)).toEqual({
      showBrowser: true,
      showCompanion: true,
      hideBrowserView: false,
    });
    expect(resolveDesktopWorkspace("browser", false).showCompanion).toBe(false);
  });

  it("keeps a daily digest inside CRM instead of forcing the browser workspace", () => {
    expect(isCandidateCrmDailyDigestWorkItem("crm_daily_digest_0123456789abcdef")).toBe(true);
    expect(isCandidateCrmDailyDigestWorkItem("chat_reply_0123456789abcdef")).toBe(false);
    expect(isCandidateCrmDailyDigestWorkItem(undefined)).toBe(false);
  });
});
