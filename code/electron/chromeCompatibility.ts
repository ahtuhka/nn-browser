import type { WebContents } from "electron";
import { nnBrowserUserAgent } from "./userAgent";

type BrandVersion = { brand: string; version: string };

export type ChromeCompatibilityProfile = {
  userAgent: string;
  acceptLanguages: string;
  acceptLanguageHeader: string;
  platformToken: string;
  userAgentMetadata: {
    brands: BrandVersion[];
    fullVersionList: BrandVersion[];
    fullVersion: string;
    platform: string;
    platformVersion: string;
    architecture: string;
    model: string;
    mobile: boolean;
    bitness: string;
    wow64: boolean;
  };
};

export function createChromeCompatibilityProfile(input: {
  defaultUserAgent: string;
  fullVersion: string;
  locale: string;
  platform: NodeJS.Platform;
  arch: string;
}): ChromeCompatibilityProfile {
  const fullVersion = /^\d+\.\d+\.\d+\.\d+$/u.test(input.fullVersion) ? input.fullVersion : chromeVersion(input.defaultUserAgent);
  const major = fullVersion.split(".")[0];
  const locale = canonicalLocale(input.locale);
  const language = locale.split("-")[0];
  const acceptLanguages = language === locale ? locale : `${locale},${language}`;
  const platform = input.platform === "win32" ? "Windows" : input.platform === "darwin" ? "macOS" : "Linux";
  const architecture = input.arch === "arm64" ? "arm" : "x86";
  const bitness = input.arch === "ia32" ? "32" : "64";
  const brands = [
    { brand: "Not;A=Brand", version: "8" },
    { brand: "Chromium", version: major },
    { brand: "Google Chrome", version: major },
  ];
  return {
    userAgent: nnBrowserUserAgent(input.defaultUserAgent, "nn-runtime", "0.0.0"),
    acceptLanguages,
    acceptLanguageHeader: language === locale ? locale : `${locale},${language};q=0.9`,
    platformToken: input.platform === "win32" ? "Win32" : input.platform === "darwin" ? "MacIntel" : "Linux x86_64",
    userAgentMetadata: {
      brands,
      fullVersionList: brands.map(({ brand, version }) => ({ brand, version: brand === "Not;A=Brand" ? `${version}.0.0.0` : fullVersion })),
      fullVersion,
      platform,
      platformVersion: input.platform === "win32" ? "19.0.0" : "",
      architecture,
      model: "",
      mobile: false,
      bitness,
      wow64: false,
    },
  };
}

export function chromeCompatibleRequestHeaders(headers: Record<string, string>, profile: ChromeCompatibilityProfile): Record<string, string> {
  const replaced = new Set(["user-agent", "accept-language", "sec-ch-ua", "sec-ch-ua-mobile", "sec-ch-ua-platform"]);
  const next = Object.fromEntries(Object.entries(headers).filter(([name]) => !replaced.has(name.toLowerCase())));
  return {
    ...next,
    "User-Agent": profile.userAgent,
    "Accept-Language": profile.acceptLanguageHeader,
    "Sec-CH-UA": profile.userAgentMetadata.brands.map(({ brand, version }) => `"${brand}";v="${version}"`).join(", "),
    "Sec-CH-UA-Mobile": "?0",
    "Sec-CH-UA-Platform": `"${profile.userAgentMetadata.platform}"`,
  };
}

export async function applyChromeCompatibility(webContents: WebContents, profile: ChromeCompatibilityProfile): Promise<boolean> {
  if (webContents.isDestroyed()) return false;
  if (webContents.debugger.isAttached()) return true;
  try {
    if (!webContents.getURL()) await withTimeout(webContents.loadURL("about:blank"), 2_000);
    webContents.debugger.attach("1.3");
    await withTimeout(webContents.debugger.sendCommand("Emulation.setUserAgentOverride", {
      userAgent: profile.userAgent,
      acceptLanguage: profile.acceptLanguages,
      platform: profile.platformToken,
      userAgentMetadata: profile.userAgentMetadata,
    }), 2_000);
    return true;
  } catch {
    if (webContents.debugger.isAttached()) webContents.debugger.detach();
    return false;
  }
}

function withTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("chrome_compatibility_timeout")), timeoutMs);
    operation.then(
      (value) => { clearTimeout(timeout); resolve(value); },
      (error: unknown) => { clearTimeout(timeout); reject(error); },
    );
  });
}

function canonicalLocale(value: string): string {
  try {
    return new Intl.Locale(value || "en-US").toString();
  } catch {
    return "en-US";
  }
}

function chromeVersion(userAgent: string): string {
  return /Chrome\/(\d+\.\d+\.\d+\.\d+)/u.exec(userAgent)?.[1] ?? "0.0.0.0";
}
