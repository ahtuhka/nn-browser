import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveShellAssetPath } from "./shellAssetPath";

const root = resolve("renderer");

describe("desktop shell asset path", () => {
  it("maps only nn://app assets inside the renderer root", () => {
    expect(resolveShellAssetPath(root, "nn://app/electron.html")).toBe(resolve(root, "electron.html"));
    expect(resolveShellAssetPath(root, "nn://app/assets/app.js")).toBe(resolve(root, "assets/app.js"));
    expect(resolveShellAssetPath(root, "https://app/electron.html")).toBeNull();
    expect(resolveShellAssetPath(root, "nn://other/electron.html")).toBeNull();
    expect(resolveShellAssetPath(root, "nn://app/%2f..%2fsecret.txt")).toBeNull();
    expect(resolveShellAssetPath(root, "nn://app/electron.html?override=1")).toBeNull();
  });
});
