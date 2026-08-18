import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("desktop build pipeline", () => {
  it("keeps fast desktop compilation separate from immutable release verification", () => {
    const packageJson = JSON.parse(readFileSync(resolve(process.cwd(), "package.json"), "utf8")) as { scripts?: Record<string, string> };
    const scripts = packageJson.scripts ?? {};
    const compile = scripts["desktop:compile"] ?? "";
    const releaseBuild = scripts["desktop:release:build"] ?? "";

    expect(compile).toContain("vite build --config vite.electron.renderer.config.ts");
    expect(compile).toContain("vite build --config vite.electron.main.config.ts");
    expect(compile).toContain("vite build --config vite.electron.authentication-preload.config.ts");
    expect(compile).not.toContain("acceptance:");
    expect(scripts["desktop:build"]).toBe("pnpm desktop:compile");
    expect(scripts.build).toBe("pnpm desktop:compile");
    expect(scripts.prebuild).toBeUndefined();
    expect(scripts["desktop:dev"]).toContain("pnpm desktop:compile");
    expect(scripts["test:browser"]).toBe("pnpm test:browser:electron");
    expect(scripts["test:browser:electron"]).toContain("desktop:host-smoke:build");
    expect(scripts["test:browser"]).toBe("pnpm test:browser:electron");
    expect(scripts["acceptance:refresh"]).toBe("pnpm acceptance:report");
    expect(releaseBuild.indexOf("pnpm acceptance:verify")).toBeGreaterThan(-1);
    expect(releaseBuild.indexOf("pnpm acceptance:verify")).toBeLessThan(releaseBuild.indexOf("pnpm desktop:compile"));
  });
});
