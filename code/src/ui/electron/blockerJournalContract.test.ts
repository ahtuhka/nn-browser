import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("global blocker journal access", () => {
  it("keeps the session journal reachable while the blocker dialog is open", () => {
    const app = readFileSync(resolve(__dirname, "../../../../interface/src/App.tsx"), "utf8");
    const blocker = readFileSync(resolve(__dirname, "../../../../interface/external-surfaces/global-blocker-modal/GlobalBlockerDialog.tsx"), "utf8");

    expect(blocker).toContain("onOpenJournal");
    expect(blocker).toContain(">Журнал</button>");
    expect(app).toContain('dispatchCockpitCommand({ type: "blocker.leave_parked" })');
    expect(app).toContain('openOverlay("journal")');
    expect(app).not.toContain("dispatchCockpitCommand({ type: RUNTIME_COMMAND_ID_MAP.openJournalSurface })");
    expect(app).toContain("show()\n      if (details) void cockpitController.loadRuntimeDetails(details)");
  });
});
