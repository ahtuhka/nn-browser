import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(process.cwd(), "src/ui/electron/useCandidateCrmDesktopController.ts"), "utf8");
const situationSource = readFileSync(resolve(process.cwd(), "src/ui/electron/CandidateCrm2Situation.tsx"), "utf8");

describe("company research interaction", () => {
  it("starts from the research click without consent UI or snapshot polling", () => {
    const request = source.match(/const requestCompanyResearch =[\s\S]*?\n  };/)?.[0] ?? "";
    const polling = source.match(/const active =[\s\S]*?window\.setInterval/)?.[0] ?? "";

    expect(request).toContain("researchCandidateCrmCompany");
    expect(request).not.toContain("setConsentOpen");
    expect(polling).not.toContain("companyPendingId");
  });
});

describe("situation timeline interaction", () => {
  it("keeps the last timeline visible while a fresh request is retried", () => {
    expect(source).toContain("return result.ok ? result.value : situationTimelineRef.current");
    expect(source).toContain("return situationTimelineRef.current");
    expect(situationSource).toContain("retryTimer = window.setTimeout(load, 2_000)");
    expect(situationSource.indexOf("timeline ? hasFacts")).toBeLessThan(situationSource.indexOf(": failed ?"));
  });
});

describe("situation filters", () => {
  it("keeps filters interactive while fresher analytics are loading", () => {
    expect(situationSource).not.toContain("disabled={loading}");
  });

  it("does not rerun every aggregate after each scanned chat", () => {
    expect(source).not.toMatch(/progress\?\.visitedChats[\s\S]{0,300}loadSituation/);
  });
});
