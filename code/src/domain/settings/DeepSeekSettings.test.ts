import { describe, expect, it } from "vitest";

import { resolveDeepSeekSettingsForSpace } from "./DeepSeekSettings";

describe("resolveDeepSeekSettingsForSpace", () => {
  it("uses the selected account settings without leaking another account's mode", () => {
    const bySpace = {
      a: { deepThinkEnabled: false, searchEnabled: true, responseMode: "instant" as const },
      b: { deepThinkEnabled: true, searchEnabled: false, responseMode: "expert" as const },
    };

    expect(resolveDeepSeekSettingsForSpace(bySpace, "a")).toEqual(bySpace.a);
    expect(resolveDeepSeekSettingsForSpace(bySpace, "b")).toEqual(bySpace.b);
    expect(resolveDeepSeekSettingsForSpace(bySpace, "missing")).toEqual({ deepThinkEnabled: true, searchEnabled: false, responseMode: "expert" });
  });
});
