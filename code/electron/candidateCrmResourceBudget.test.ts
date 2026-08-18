import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const coordinator = readFileSync(resolve(process.cwd(), "electron/candidateCrmCoordinator.ts"), "utf8");
const browserHost = readFileSync(resolve(process.cwd(), "electron/browserHost.ts"), "utf8");
const main = readFileSync(resolve(process.cwd(), "electron/main.ts"), "utf8");
const crmStyles = readFileSync(resolve(process.cwd(), "src/ui/electron/candidate-crm2.css"), "utf8");
const crmController = readFileSync(resolve(process.cwd(), "src/ui/electron/useCandidateCrmDesktopController.ts"), "utf8");

describe("browser resource budget", () => {
  it("bounds and recycles heavy CRM pages without throttling active automation", () => {
    expect(coordinator).toContain("const CANDIDATE_CRM_WORKER_COUNT = 2;");
    expect(coordinator).toContain("const CANDIDATE_CRM_CHAT_WORKER_RECYCLE_INTERVAL = 12;");
    expect(coordinator).toContain('browser.releaseBridgeOwner?.("hh", CANDIDATE_CRM_WORKER_OWNERS[workerIndex]!, spaceId)');
    expect(browserHost).toContain("backgroundThrottling: true");
    expect(browserHost).toContain("contents.setBackgroundThrottling(false)");
    expect(main).not.toContain('appendSwitch("disable-renderer-backgrounding")');
    expect(main).not.toContain('appendSwitch("disable-background-timer-throttling")');
    expect(crmStyles).toContain("content-visibility: auto");
  });

  it("refreshes visible CRM data during an active browser session", () => {
    expect(crmController).toContain("const executionActive = Boolean(executionSessionId);");
    expect(crmController).toContain("crm2SurfaceActive || workspaceMode !== \"browser\" ? 2_500 : 10_000");
    expect(crmController).toContain("snapshot?.crm.sourceUpdatedAt");
    expect(coordinator).toContain("situation: async (query) => readSituationAnalytics(query, !await autoApplyOwnsBrowser(runtimeStore))");
  });
});
