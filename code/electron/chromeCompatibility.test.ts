import { describe, expect, it, vi } from "vitest";
import {
  applyChromeCompatibility,
  chromeCompatibleRequestHeaders,
  createChromeCompatibilityProfile,
} from "./chromeCompatibility";

describe("Chrome compatibility profile", () => {
  const profile = createChromeCompatibilityProfile({
    defaultUserAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) nn-runtime/0.0.0 Chrome/150.0.7871.47 Electron/43.1.0 Safari/537.36",
    fullVersion: "150.0.7871.47",
    locale: "en-US",
    platform: "win32",
    arch: "x64",
  });

  it("uses one coherent stable-Chrome identity", () => {
    expect(profile.userAgent).toBe("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36");
    expect(profile.acceptLanguages).toBe("en-US,en");
    expect(profile.acceptLanguageHeader).toBe("en-US,en;q=0.9");
    expect(profile.userAgentMetadata).toMatchObject({
      brands: [
        { brand: "Not;A=Brand", version: "8" },
        { brand: "Chromium", version: "150" },
        { brand: "Google Chrome", version: "150" },
      ],
      fullVersion: "150.0.7871.47",
      platform: "Windows",
      platformVersion: "19.0.0",
      architecture: "x86",
      bitness: "64",
      mobile: false,
    });
  });

  it("normalizes only low-entropy compatibility headers", () => {
    expect(chromeCompatibleRequestHeaders({ Accept: "text/html", "SEC-CH-UA": "old", "Accept-Language": "old" }, profile)).toEqual({
      Accept: "text/html",
      "User-Agent": profile.userAgent,
      "Accept-Language": "en-US,en;q=0.9",
      "Sec-CH-UA": '"Not;A=Brand";v="8", "Chromium";v="150", "Google Chrome";v="150"',
      "Sec-CH-UA-Mobile": "?0",
      "Sec-CH-UA-Platform": '"Windows"',
    });
  });

  it("applies native metadata with a short debugger attachment", async () => {
    let attached = false;
    const sendCommand = vi.fn(async () => undefined);
    const loadURL = vi.fn(async () => undefined);
    const webContents = {
      isDestroyed: () => false,
      getURL: () => "",
      loadURL,
      debugger: {
        isAttached: () => attached,
        attach: vi.fn(() => { attached = true; }),
        detach: vi.fn(() => { attached = false; }),
        sendCommand,
      },
    };

    await expect(applyChromeCompatibility(webContents as never, profile)).resolves.toBe(true);
    expect(loadURL).toHaveBeenCalledWith("about:blank");
    expect(sendCommand).toHaveBeenCalledWith("Emulation.setUserAgentOverride", {
      userAgent: profile.userAgent,
      acceptLanguage: profile.acceptLanguages,
      platform: "Win32",
      userAgentMetadata: profile.userAgentMetadata,
    });
    expect(webContents.debugger.detach).not.toHaveBeenCalled();
    expect(attached).toBe(true);
  });
});
