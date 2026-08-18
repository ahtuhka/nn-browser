const { createServer } = require("node:http");
const { appendFileSync } = require("node:fs");
const { mkdir, writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const { app, BaseWindow, WebContentsView, screen, session, webContents } = require("electron");

const BOUNDS = { x: 0, y: 0, width: 1440, height: 900 };
const SAMPLE_MS = 4_000;
const WATCHDOG_MS = 45_000;
const PROGRESS_PATH = join(process.cwd(), "artifacts", "qa", "virtual-renderer-progress.ndjson");
const reports = new Map();
const requestHeaders = new Map();

app.on("window-all-closed", () => undefined);

async function main() {
  let watchdog;
  const watchdogFailure = new Promise((_, reject) => {
    watchdog = setTimeout(() => {
      log("watchdog_timeout");
      reject(new Error("virtual_renderer_watchdog_timeout"));
    }, WATCHDOG_MS);
  });
  let server;
  log("starting");
  try {
    const isolatedUserData = process.env.NN_VIRTUAL_RENDERER_USER_DATA;
    if (!isolatedUserData) throw new Error("virtual_renderer_user_data_missing");
    app.setPath("userData", isolatedUserData);
    await app.whenReady();
    log("app_ready");
    server = await startServer();
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("virtual_renderer_server_missing");
    const baseUrl = `http://127.0.0.1:${address.port}`;
    log("server_ready", { baseUrl });
    await Promise.race([(async () => {
      const baselineWindowCount = BaseWindow.getAllWindows().length;
      const hidden = await runScenario("hidden", baseUrl, true, baselineWindowCount);
      const visibleBaseline = await runScenario("visible_baseline", baseUrl, false, baselineWindowCount);
      const result = {
      schemaVersion: 3,
      generatedAt: new Date().toISOString(),
      electron: process.versions.electron,
      chromium: process.versions.chrome,
      viewport: BOUNDS,
      hidden,
      visibleBaseline,
      comparison: {
        hiddenToVisibleCpuAverageRatio: ratio(hidden.performance.cpuPercent.average, visibleBaseline.performance.cpuPercent.average),
        hiddenToVisibleWorkingSetAverageRatio: ratio(hidden.performance.workingSetMb.average, visibleBaseline.performance.workingSetMb.average),
        hiddenToVisibleTaskDurationRatio: ratio(hidden.performance.rendererSeconds.task, visibleBaseline.performance.rendererSeconds.task),
      },
      validation: {
        suspiciousSignals: [...hidden.suspiciousSignals, ...visibleBaseline.suspiciousSignals],
        rendererDestroyed: [hidden, visibleBaseline].every((scenario) => scenario.lifecycle.destroyedAfterRun && !scenario.lifecycle.liveWebContentsAfterRun),
        nativeHostsDestroyed: [hidden, visibleBaseline].every((scenario) => scenario.lifecycle.nativeWindowDestroyedAfterRun && !scenario.lifecycle.nativeWindowRegisteredAfterRun),
        nativeWindowCountRestored: BaseWindow.getAllWindows().length === baselineWindowCount,
      },
      };
      const artifactDir = join(process.cwd(), "artifacts", "qa");
      await mkdir(artifactDir, { recursive: true });
      const artifactPath = join(artifactDir, "virtual-renderer-probe.json");
      await writeFile(artifactPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
      process.stdout.write(`${JSON.stringify({ event: "virtual_renderer_probe_completed", artifactPath, validation: result.validation })}\n`);
      if (result.validation.suspiciousSignals.length > 0 || !result.validation.rendererDestroyed || !result.validation.nativeHostsDestroyed || !result.validation.nativeWindowCountRestored) {
        throw new Error(`virtual_renderer_validation_failed:${result.validation.suspiciousSignals.join(",") || "renderer_or_native_host_not_destroyed"}`);
      }
    })(), watchdogFailure]);
  } finally {
    clearTimeout(watchdog);
    if (server) await new Promise((resolve) => server.close(resolve));
    app.quit();
  }
}

async function runScenario(name, baseUrl, transparent, baselineWindowCount) {
  log("scenario_starting", { name });
  reports.set(name, []);
  requestHeaders.set(name, []);
  const partition = `temporary:nn-virtual-renderer-${name}-${Date.now()}`;
  const isolatedSession = session.fromPartition(partition, { cache: false });
  const profile = chromeProfile();
  isolatedSession.setUserAgent(profile.userAgent, profile.acceptLanguages);
  const view = new WebContentsView({
    webPreferences: {
      session: isolatedSession,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });
  const contents = view.webContents;
  view.setBounds(BOUNDS);
  const workArea = screen.getPrimaryDisplay().workArea;
  const window = new BaseWindow({
    x: workArea.x,
    y: workArea.y,
    width: BOUNDS.width,
    height: BOUNDS.height,
    show: false,
    opacity: transparent ? 0 : 0.001,
    title: "NN Background Worker",
    backgroundColor: "#201e24",
    skipTaskbar: true,
    focusable: false,
    frame: false,
    hasShadow: false,
  });
  window.setOpacity(transparent ? 0 : 0.001);
  if (transparent && window.getOpacity() > 0.001) throw new Error("virtual_renderer_transparency_unavailable");
  window.setIgnoreMouseEvents(true);
  window.contentView.addChildView(view);
  window.showInactive();
  const nativeHost = {
    visible: window.isVisible(),
    focused: window.isFocused(),
    opacity: window.getOpacity(),
    bounds: window.getBounds(),
    registeredWindowCount: BaseWindow.getAllWindows().length,
  };
  await applyChromeProfile(contents, profile);
  log("scenario_profile_applied", { name });
  await contents.debugger.sendCommand("Performance.enable");
  const url = `${baseUrl}/?case=${name}`;
  await contents.loadURL(url);
  log("scenario_loaded", { name });
  await waitForReport(name, "loaded", 10_000);
  log("scenario_reported_loaded", { name });
  const performance = await sampleRenderer(contents, SAMPLE_MS);
  log("scenario_sampled", { name });
  const siteReport = await waitForReport(name, "settled", 10_000);
  const extracted = await contents.executeJavaScript(`({
    marker: document.querySelector('[data-probe-marker]')?.textContent || null,
    rowCount: document.querySelectorAll('[data-row]').length,
    dynamicValue: document.querySelector('[data-dynamic]')?.textContent || null,
    bodyTextLength: document.body.innerText.length
  })`, true);
  const id = contents.id;
  const osProcessId = contents.getOSProcessId();
  if (!window.isDestroyed()) window.contentView.removeChildView(view);
  if (!contents.isDestroyed()) contents.close();
  if (!window.isDestroyed()) window.destroy();
  await delay(500);
  const nativeWindowDestroyedAfterRun = window.isDestroyed();
  const nativeWindowRegisteredAfterRun = BaseWindow.getAllWindows().includes(window);
  log("scenario_finished", { name });
  return {
    url,
    webContentsId: id,
    osProcessId,
    nativeWindowVisibleToChromium: true,
    nativeWindowVisibleToUser: nativeHost.visible && nativeHost.opacity > 0.001 && intersects(nativeHost.bounds, workArea),
    nativeHost,
    siteReport,
    requestHeaders: requestHeaders.get(name),
    extracted,
    performance,
    lifecycle: {
      destroyedAfterRun: contents.isDestroyed(),
      liveWebContentsAfterRun: webContents.getAllWebContents().some((contents) => contents.id === id),
      nativeWindowDestroyedAfterRun,
      nativeWindowRegisteredAfterRun,
      nativeWindowCountRestored: BaseWindow.getAllWindows().length === baselineWindowCount,
    },
    suspiciousSignals: suspiciousSignals(siteReport),
  };
}

async function sampleRenderer(contents, durationMs) {
  app.getAppMetrics();
  const before = metricsByName(await contents.debugger.sendCommand("Performance.getMetrics"));
  const cpu = [];
  const workingSetKb = [];
  const deadline = Date.now() + durationMs;
  while (Date.now() < deadline) {
    await delay(250);
    const processMetric = app.getAppMetrics().find((metric) => metric.pid === contents.getOSProcessId());
    if (!processMetric) continue;
    cpu.push(processMetric.cpu.percentCPUUsage);
    workingSetKb.push(processMetric.memory.workingSetSize);
  }
  const after = metricsByName(await contents.debugger.sendCommand("Performance.getMetrics"));
  return {
    sampleMs: durationMs,
    cpuPercent: { average: average(cpu), peak: cpu.length ? Math.max(...cpu) : 0, samples: cpu.length },
    workingSetMb: { average: average(workingSetKb) / 1024, peak: (workingSetKb.length ? Math.max(...workingSetKb) : 0) / 1024 },
    rendererSeconds: {
      task: delta(before, after, "TaskDuration"),
      script: delta(before, after, "ScriptDuration"),
      layout: delta(before, after, "LayoutDuration"),
      style: delta(before, after, "RecalcStyleDuration"),
    },
  };
}

function suspiciousSignals(report) {
  const fingerprint = report.fingerprint;
  return [
    fingerprint.webdriver === true ? "navigator.webdriver=true" : null,
    /Electron\//u.test(fingerprint.userAgent) ? "electron_user_agent_token" : null,
    fingerprint.innerWidth < 800 || fingerprint.innerHeight < 600 ? "small_viewport" : null,
    fingerprint.outerWidth <= 0 || fingerprint.outerHeight <= 0 ? "zero_outer_viewport" : null,
    fingerprint.visibilityState !== "visible" ? `visibility_${fingerprint.visibilityState}` : null,
  ].filter(Boolean);
}

function chromeProfile() {
  const fullVersion = process.versions.chrome;
  const major = fullVersion.split(".")[0];
  const userAgent = app.userAgentFallback
    .split(/\s+/u)
    .filter((token) => token && !token.startsWith("Electron/") && !token.startsWith("NNBrowser/") && !token.startsWith("Chromium/") && !token.startsWith("nn-runtime/"))
    .map((token) => /^Chrome\/\d+\.\d+\.\d+\.\d+$/u.test(token) ? `Chrome/${major}.0.0.0` : token)
    .join(" ");
  const locale = app.getLocale() || "en-US";
  const language = locale.split("-")[0];
  const brands = [{ brand: "Not;A=Brand", version: "8" }, { brand: "Chromium", version: major }, { brand: "Google Chrome", version: major }];
  return {
    userAgent,
    acceptLanguages: language === locale ? locale : `${locale},${language}`,
    metadata: {
      brands,
      fullVersionList: brands.map(({ brand, version }) => ({ brand, version: brand === "Not;A=Brand" ? `${version}.0.0.0` : fullVersion })),
      fullVersion,
      platform: process.platform === "win32" ? "Windows" : process.platform === "darwin" ? "macOS" : "Linux",
      platformVersion: process.platform === "win32" ? "19.0.0" : "",
      architecture: process.arch === "arm64" ? "arm" : "x86",
      model: "",
      mobile: false,
      bitness: process.arch === "ia32" ? "32" : "64",
      wow64: false,
    },
  };
}

async function applyChromeProfile(contents, profile) {
  await contents.loadURL("about:blank");
  log("profile_attaching", { webContentsId: contents.id });
  contents.debugger.attach("1.3");
  log("profile_attached", { webContentsId: contents.id });
  await withTimeout(contents.debugger.sendCommand("Emulation.setUserAgentOverride", {
    userAgent: profile.userAgent,
    acceptLanguage: profile.acceptLanguages,
    platform: process.platform === "win32" ? "Win32" : process.platform === "darwin" ? "MacIntel" : "Linux x86_64",
    userAgentMetadata: profile.metadata,
  }), 2_000, "chrome_profile_timeout");
}

async function startServer() {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    const name = url.searchParams.get("case") || "unknown";
    const headers = Object.fromEntries(Object.entries(request.headers).filter(([key]) => /^(?:user-agent|accept-language|sec-ch-ua|sec-fetch-|priority)/u.test(key)));
    requestHeaders.set(name, [...(requestHeaders.get(name) || []), { path: url.pathname, headers }]);
    if (request.method === "POST" && url.pathname === "/report") {
      let body = "";
      for await (const chunk of request) body += chunk;
      reports.set(name, [...(reports.get(name) || []), JSON.parse(body)]);
      response.writeHead(204).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    response.end(probePage(name));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server;
}

function probePage(name) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>NN virtual renderer probe</title></head><body>
  <main><h1 data-probe-marker>NN_PROBE_OK</h1><p data-dynamic>0</p><section id="rows"></section></main>
  <script>
  (() => {
    const probeCase = ${JSON.stringify(name)};
    const rows = document.querySelector('#rows');
    for (let index = 0; index < 250; index += 1) {
      const row = document.createElement('div'); row.dataset.row = String(index); row.textContent = 'candidate-crm-row-' + index; rows.append(row);
    }
    let rafCount = 0; let timerCount = 0;
    const frame = () => { rafCount += 1; if (performance.now() < 5000) requestAnimationFrame(frame); };
    requestAnimationFrame(frame);
    const timer = setInterval(() => {
      timerCount += 1;
      const row = rows.children[timerCount % rows.children.length];
      row.textContent = 'candidate-crm-row-' + timerCount;
      document.querySelector('[data-dynamic]').textContent = String(timerCount) + ':' + String(document.body.offsetHeight);
      if (timerCount >= 160) clearInterval(timer);
    }, 25);
    const fingerprint = () => ({
      case: probeCase,
      userAgent: navigator.userAgent,
      webdriver: navigator.webdriver,
      platform: navigator.platform,
      languages: navigator.languages,
      hardwareConcurrency: navigator.hardwareConcurrency,
      deviceMemory: navigator.deviceMemory || null,
      cookieEnabled: navigator.cookieEnabled,
      innerWidth, innerHeight, outerWidth, outerHeight,
      screenWidth: screen.width, screenHeight: screen.height,
      devicePixelRatio,
      visibilityState: document.visibilityState,
      hasFocus: document.hasFocus(),
      userActivation: { isActive: navigator.userActivation?.isActive || false, hasBeenActive: navigator.userActivation?.hasBeenActive || false },
      chromePresent: Boolean(globalThis.chrome),
      plugins: navigator.plugins.length,
      mimeTypes: navigator.mimeTypes.length,
      rafCount, timerCount,
      reportedAt: new Date().toISOString()
    });
    const report = (phase) => fetch('/report?case=' + probeCase, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phase, fingerprint: fingerprint() }) });
    report('loaded'); setTimeout(() => report('settled'), 4200);
  })();
  </script></body></html>`;
}

async function waitForReport(name, phase, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const report = (reports.get(name) || []).find((candidate) => candidate.phase === phase);
    if (report) return report;
    await delay(50);
  }
  throw new Error(`virtual_renderer_report_timeout:${name}:${phase}`);
}

function metricsByName(result) { return Object.fromEntries(result.metrics.map((metric) => [metric.name, metric.value])); }
function delta(before, after, key) { return Math.max(0, (after[key] || 0) - (before[key] || 0)); }
function average(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function ratio(value, baseline) { return baseline > 0 ? value / baseline : value === 0 ? 1 : null; }
function intersects(left, right) {
  return left.x < right.x + right.width && left.x + left.width > right.x && left.y < right.y + right.height && left.y + left.height > right.y;
}
function delay(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function withTimeout(operation, timeoutMs, errorCode) {
  return Promise.race([operation, delay(timeoutMs).then(() => { throw new Error(errorCode); })]);
}
function log(event, fields = {}) {
  const line = `${JSON.stringify({ event: `virtual_renderer_${event}`, at: new Date().toISOString(), ...fields })}\n`;
  process.stdout.write(line);
  try { appendFileSync(PROGRESS_PATH, line, "utf8"); } catch { /* Console remains the fallback before the artifact directory exists. */ }
}

main().catch((error) => {
  process.stderr.write(`${JSON.stringify({ event: "virtual_renderer_probe_failed", error: error instanceof Error ? error.message : String(error) })}\n`);
  app.exit(1);
});
