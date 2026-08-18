import { describe, expect, it } from "vitest";
import { nnBrowserUserAgent, oauthUserAgent } from "./userAgent";

describe("desktop user agent", () => {
  it("removes temporary app and Electron tokens and keeps the standard reduced Chrome token", () => {
    const defaultUserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) nn-runtime/0.0.0 Chrome/150.0.7871.47 Electron/43.1.0 Safari/537.36";

    expect(nnBrowserUserAgent(defaultUserAgent, "nn-runtime", "0.0.0")).toBe(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
    );
  });

  it("removes a legacy NNBrowser marker from an already customized fallback", () => {
    expect(nnBrowserUserAgent("Mozilla/5.0 Chrome/150.0.7871.47 Safari/537.36 NNBrowser/0.0.0", "nn-runtime", "0.0.0"))
      .toBe("Mozilla/5.0 Chrome/150.0.0.0 Safari/537.36");
  });

  it("keeps the ordinary application token for OAuth while removing Electron", () => {
    const defaultUserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) nn-runtime/0.0.0 Chrome/150.0.7871.47 Electron/43.1.0 Safari/537.36";

    expect(oauthUserAgent(defaultUserAgent)).toBe(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) nn-runtime/0.0.0 Chrome/150.0.7871.47 Safari/537.36",
    );
  });
});
