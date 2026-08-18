import { describe, expect, it } from "vitest";
import { isAuditedSourcePath, projectPath } from "./boundaryAudit";

describe("boundary audit paths", () => {
  it.each([
    ["src\\domain\\__tests__\\candidate.test.ts", false],
    ["src/domain/__tests__/candidate.test.ts", false],
    ["src\\testing\\runtimeFake.ts", false],
    ["src/testing/runtimeFake.ts", false],
    ["src\\domain\\candidate.test.ts", false],
    ["src/domain/candidate.spec.tsx", false],
    ["src\\domain\\candidate.ts", true],
    ["src/domain/candidate.ts", true],
  ])("classifies %s", (path, expected) => {
    expect(isAuditedSourcePath(path)).toBe(expected);
  });

  it("normalizes Windows separators before applying rules", () => {
    expect(projectPath("src\\runtime\\state\\RuntimeState.ts")).toBe("src/runtime/state/RuntimeState.ts");
  });
});
