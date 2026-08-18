import { describe, expect, it } from "vitest";

import { browserPermissionDecision } from "./browserPermissions";

describe("browser permission policy", () => {
  it("allows routine browser behavior, prompts for sensitive capabilities, and denies unsafe origins", () => {
    expect(browserPermissionDecision("fullscreen", "https://hh.ru/vacancy/1")).toBe("allow");
    expect(browserPermissionDecision("media", "https://chat.deepseek.com/")).toBe("prompt");
    expect(browserPermissionDecision("media", "file:///tmp/page.html")).toBe("deny");
    expect(browserPermissionDecision("midiSysex", "https://hh.ru/")).toBe("deny");
  });
});
