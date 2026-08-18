export function nnBrowserUserAgent(defaultUserAgent: string, runtimeName: string, _version: string): string {
  const tokens = defaultUserAgent
    .split(/\s+/u)
    .filter((token) => token
      && !token.startsWith("Electron/")
      && !token.startsWith("NNBrowser/")
      && !token.startsWith("Chromium/")
      && !token.startsWith(`${runtimeName}/`));
  const chromeIndex = tokens.findIndex((token) => /^Chrome\/\d+\.\d+\.\d+\.\d+$/u.test(token));
  if (chromeIndex < 0) return tokens.join(" ");
  const major = tokens[chromeIndex].slice("Chrome/".length).split(".")[0];
  tokens[chromeIndex] = `Chrome/${major}.0.0.0`;
  return tokens.join(" ");
}

export function oauthUserAgent(defaultUserAgent: string): string {
  return defaultUserAgent
    .split(/\s+/u)
    .filter((token) => token && !token.startsWith("Electron/") && !token.startsWith("NNBrowser/"))
    .join(" ");
}
