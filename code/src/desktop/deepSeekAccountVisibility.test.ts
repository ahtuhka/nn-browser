import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("DeepSeek account visibility", () => {
  it("passes every connected account to the start modal without a legacy roster cap", () => {
    const appSource = readFileSync(resolve(process.cwd(), "../interface/src/App.tsx"), "utf8");
    const desktopShellSource = readFileSync(resolve(process.cwd(), "src/ui/electron/DesktopShell.tsx"), "utf8");

    expect(appSource).not.toContain("nativeDeepSeekRosterIds");
    expect(appSource).toContain("deepSeekAccounts={nativeDeepSeekAccounts}");
    expect(desktopShellSource).not.toContain("nativeDeepSeekRosterIds=");
  });
});
