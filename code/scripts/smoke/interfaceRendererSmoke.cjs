const { app, BrowserWindow } = require("electron");
const { resolve } = require("node:path");

const userData = process.env.NN_INTERFACE_SMOKE_USER_DATA;
if (!userData) throw new Error("NN_INTERFACE_SMOKE_USER_DATA is required; run interfaceRendererSmokeRunner.cjs");
app.setPath("userData", userData);
app.commandLine.appendSwitch("disable-gpu");
app.commandLine.appendSwitch("force-prefers-reduced-motion");

const failures = [];

function fail(message) {
  failures.push(message);
}

function wait(ms = 50) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function evaluate(window, source) {
  return window.webContents.executeJavaScript(source, true);
}

function trace(stage) {
  process.stdout.write(`${JSON.stringify({ smoke: "interface_renderer", stage })}\n`);
}

async function loadCockpit(window) {
  const renderer = resolve(__dirname, "../../../interface/dist/index.html");
  trace("load_start");
  await window.loadFile(renderer);
  trace("load_initial_done");
  await evaluate(window, `localStorage.setItem("nn.fixturePreviewCockpit.workspace", JSON.stringify({ name: "UI smoke", pathLabel: "UI smoke" }))`);
  const reloaded = new Promise((resolvePromise, reject) => {
    const timer = setTimeout(() => reject(new Error("renderer reload timed out")), 10_000);
    window.webContents.once("did-finish-load", () => {
      clearTimeout(timer);
      resolvePromise();
    });
  });
  window.webContents.reload();
  await reloaded;
  trace("reload_done");
  await wait(250);
  const mounted = await evaluate(window, `Boolean(document.querySelector('[data-testid="sidepanel_app_shell"]') && document.querySelector('#cockpit-content'))`);
  if (!mounted) fail("real cockpit renderer did not mount");
}

async function assertSkipLink(window) {
  const focused = await evaluate(window, `new Promise((resolve) => {
    const link = [...document.querySelectorAll('a')].find((node) => node.textContent?.includes('Перейти к содержимому'));
    if (!(link instanceof HTMLElement)) return resolve(false);
    link.focus();
    link.click();
    setTimeout(() => resolve(document.activeElement?.id === 'cockpit-content'), 0);
  })`);
  if (!focused) fail("skip link did not focus #cockpit-content");
}

async function assertSettingsFocusRoundTrip(window) {
  // Настройки открываются шестерёнкой у адресной строки и пунктом бургер-меню,
  // то есть из оболочки, которой в этом автономном рендерере нет. Контракт
  // доступности от этого не изменился — модальная поверхность открывается с
  // фокусом внутри и возвращает фокус по Esc, — поэтому он проверяется на
  // журнале: это оставшийся модальный вход из самой панели.
  const opened = await evaluate(window, `new Promise((resolve) => {
    const trigger = document.querySelector('[data-testid="journal_button"]');
    if (!(trigger instanceof HTMLElement)) return resolve(false);
    trigger.dataset.uiSmokeTrigger = 'settings';
    trigger.focus();
    trigger.click();
    // Ждём появления диалога, а не фиксированную паузу.
    const deadline = Date.now() + 2000;
    const poll = () => {
      const dialog = document.querySelector('[role="dialog"]');
      if (dialog && dialog.contains(document.activeElement)) return resolve(true);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(poll, 25);
    };
    poll();
  })`);
  if (!opened) {
    fail("settings dialog did not open with focus inside");
    return;
  }
  window.show();
  window.focus();
  window.webContents.focus();
  window.webContents.sendInputEvent({ type: "keyDown", keyCode: "ESC" });
  window.webContents.sendInputEvent({ type: "keyUp", keyCode: "ESC" });
  const restored = await evaluate(window, `new Promise((resolve) => {
    setTimeout(() => resolve({
      dialogOpen: Boolean(document.querySelector('[role="dialog"]')),
      activeTag: document.activeElement?.tagName ?? null,
      activeText: document.activeElement?.textContent?.trim().slice(0, 80) ?? null,
      trigger: document.activeElement?.dataset.uiSmokeTrigger ?? null,
    }), 150);
  })`);
  window.hide();
  if (restored.dialogOpen || restored.trigger !== "settings") fail(`settings dialog did not close and restore trigger focus: ${JSON.stringify(restored)}`);
}

async function assertViewport(window, width, height, label) {
  window.setSize(width, height);
  await wait(100);
  const layout = await evaluate(window, `(() => {
    const root = document.querySelector('[data-testid="sidepanel_app_shell"]');
    const main = document.querySelector('#cockpit-content');
    const rect = main?.getBoundingClientRect();
    return {
      rootVisible: Boolean(root && root.getBoundingClientRect().height > 0),
      mainVisible: Boolean(rect && rect.width > 0 && rect.height > 0),
      horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    };
  })()`);
  if (!layout.rootVisible || !layout.mainVisible) fail(`${label} viewport rendered blank`);
  if (layout.horizontalOverflow) fail(`${label} viewport has document-level horizontal overflow`);
}

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false,
    opacity: 0,
    skipTaskbar: true,
    width: 1280,
    height: 900,
    webPreferences: { backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  window.webContents.on("did-fail-load", (_event, errorCode, errorDescription) => {
    fail(`renderer load failed (${errorCode}): ${errorDescription}`);
  });

  try {
    await Promise.race([
      (async () => {
        await loadCockpit(window);
        trace("mounted");
        await assertViewport(window, 1280, 900, "desktop");
        trace("desktop_checked");
        await assertSkipLink(window);
        trace("skip_checked");
        await assertSettingsFocusRoundTrip(window);
        trace("settings_checked");
        await assertViewport(window, 520, 780, "narrow");
        trace("narrow_checked");
      })(),
      new Promise((_resolve, reject) => setTimeout(() => reject(new Error("interface smoke watchdog timed out")), 20_000)),
    ]);
  } catch (error) {
    fail(error instanceof Error ? error.stack ?? error.message : String(error));
  } finally {
    window.destroy();
    console.log(JSON.stringify({ smoke: "interface_renderer", failures }, null, 2));
    process.exitCode = failures.length > 0 ? 1 : 0;
    app.exit(process.exitCode);
  }
}).catch((error) => {
  fail(error instanceof Error ? error.stack ?? error.message : String(error));
  console.error(JSON.stringify({ smoke: "interface_renderer", failures }, null, 2));
  app.exit(1);
});
