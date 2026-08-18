import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { steps as processSteps } from "../../../../interface/external-surfaces/start-modal-for-collect-plus-process/startModalForCollectPlusProcessModel";
import { steps as respondSteps } from "../../../../interface/external-surfaces/start-modal-for-collect-plus-process-plus-respond/startModalForCollectPlusProcessPlusRespondModel";
import { PANEL_LOGIN_ENABLED } from "../../../../interface/src/auth/panelAccess";

const appSource = readFileSync(resolve(process.cwd(), "../interface/src/App.tsx"), "utf8");

describe("desktop onboarding", () => {
  it("keeps candidate questions near the start and the placeholder login hidden", () => {
    expect(PANEL_LOGIN_ENABLED).toBe(false);
    expect(processSteps.slice(0, 3)).toContainEqual({ id: "profile", title: "Расскажите о себе" });
    expect(respondSteps.slice(0, 3)).toContainEqual({ id: "profile", title: "Расскажите о себе" });
    expect(processSteps.map((step) => step.id)).not.toContain("contract");
    expect(respondSteps.map((step) => step.id)).not.toContain("contract");
    expect(appSource).toContain('setOverlay("start")');
  });
});
