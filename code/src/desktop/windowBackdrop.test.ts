import { describe, expect, it } from "vitest";
import { selectWindowBackdrop } from "./windowBackdrop";

const windows11 = { platform: "win32" as NodeJS.Platform, osRelease: "10.0.26200", transparencyEffectsEnabled: true };

describe("window backdrop", () => {
  it("uses mica on Windows 11 22H2 and later", () => {
    expect(selectWindowBackdrop(windows11)).toBe("mica");
    expect(selectWindowBackdrop({ ...windows11, osRelease: "10.0.22621" })).toBe("mica");
  });

  it("keeps the window solid on Windows 10 and older builds", () => {
    expect(selectWindowBackdrop({ ...windows11, osRelease: "10.0.19045" })).toBe("none");
    expect(selectWindowBackdrop({ ...windows11, osRelease: "10.0.22000" })).toBe("none");
    expect(selectWindowBackdrop({ ...windows11, osRelease: "6.1.7601" })).toBe("none");
  });

  it("keeps the window solid when transparency effects are switched off", () => {
    // Иначе окно стало бы не матовым, а сквозным: DWM материал не рисует, а фон
    // уже прозрачный.
    expect(selectWindowBackdrop({ ...windows11, transparencyEffectsEnabled: false })).toBe("none");
  });

  it("keeps the window solid outside Windows", () => {
    expect(selectWindowBackdrop({ ...windows11, platform: "darwin" })).toBe("none");
    expect(selectWindowBackdrop({ ...windows11, platform: "linux" })).toBe("none");
  });

  it("keeps the window solid when the build number cannot be read", () => {
    expect(selectWindowBackdrop({ ...windows11, osRelease: "" })).toBe("none");
    expect(selectWindowBackdrop({ ...windows11, osRelease: "10.0" })).toBe("none");
  });
});
