import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const SAFE_CDP_PARAM_KEYS = new Set(["requestId", "loaderId", "frameId", "type", "status", "errorText", "timestamp", "encodedDataLength"]);
export const SENSITIVE_DIAGNOSTIC_CONFIRMATION = "I_UNDERSTAND";
const MANIFEST_FILE = "NN-diagnostic-manifest.json";

export function diagnosticOutputRoot() {
  const configured = process.env.NN_DIAGNOSTIC_OUTPUT_DIR?.trim();
  const root = configured
    ? resolve(configured)
    : join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "NN", "diagnostics");
  mkdirSync(root, { recursive: true });
  pruneExpiredDiagnosticRuns(root);
  return root;
}

export function requireSensitiveDiagnosticOptIn(flag, args = process.argv, env = process.env) {
  if (!args.includes(flag)) return false;
  if (env.NN_ALLOW_SENSITIVE_DIAGNOSTICS !== SENSITIVE_DIAGNOSTIC_CONFIRMATION) {
    throw new Error(`${flag} requires NN_ALLOW_SENSITIVE_DIAGNOSTICS=${SENSITIVE_DIAGNOSTIC_CONFIRMATION}`);
  }
  return true;
}

export function writeDiagnosticManifest(runRoot, { kind, sensitive = false, retentionHours = sensitive ? 24 : 168 } = {}) {
  const createdAt = new Date();
  const manifest = {
    schemaVersion: 1,
    kind: String(kind ?? "manual_diagnostic"),
    sensitivity: sensitive ? "raw_sensitive" : "redacted",
    createdAt: createdAt.toISOString(),
    expiresAt: new Date(createdAt.getTime() + retentionHours * 60 * 60_000).toISOString(),
  };
  mkdirSync(runRoot, { recursive: true });
  writeFileSync(join(runRoot, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return manifest;
}

export function pruneExpiredDiagnosticRuns(root, now = Date.now()) {
  if (!safeDirectory(root)) return [];
  const removed = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith("NN_")) continue;
    const runRoot = join(root, entry.name);
    const manifestPath = join(runRoot, MANIFEST_FILE);
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
      const expiresAt = Date.parse(manifest.expiresAt);
      if (!Number.isFinite(expiresAt) || expiresAt > now) continue;
      rmSync(runRoot, { force: true, recursive: true });
      removed.push(runRoot);
    } catch {
      // Unmanifested material may predate this policy; never guess that it is disposable.
    }
  }
  return removed;
}

export function redactCdpEvent(message) {
  const params = message?.params && typeof message.params === "object"
    ? Object.fromEntries(Object.entries(message.params).filter(([key, value]) => SAFE_CDP_PARAM_KEYS.has(key) && ["string", "number", "boolean"].includes(typeof value)))
    : {};
  return { id: message?.id, method: message?.method, params };
}

export function redactDiagnosticText(value) {
  const text = String(value ?? "");
  return { redacted: true, length: text.length, sha256: createHash("sha256").update(text).digest("hex") };
}

export function redactUrl(value) {
  try {
    const url = new URL(String(value));
    url.username = "";
    url.password = "";
    for (const key of [...url.searchParams.keys()]) url.searchParams.set(key, "[redacted]");
    url.hash = "";
    return url.href;
  } catch {
    return "[invalid-or-redacted-url]";
  }
}

function redactOptionalText(value) {
  return value == null ? null : redactDiagnosticText(value);
}

export function redactPageSnapshot(data) {
  return {
    capturedAt: data?.capturedAt,
    url: redactUrl(data?.url),
    title: redactDiagnosticText(data?.title),
    readyState: data?.readyState,
    visibilityState: data?.visibilityState,
    hidden: data?.hidden,
    hasFocus: data?.hasFocus,
    bodyTextLength: data?.bodyTextLength,
    bodyTextHash: data?.bodyTextHash,
    bodyText: redactDiagnosticText(data?.bodyText),
    dataQa: data?.dataQa,
    testIds: data?.testIds,
    interactives: (data?.interactives ?? []).map((item) => ({
      index: item.index,
      tag: item.tag,
      text: redactOptionalText(item.text),
      ariaLabel: redactOptionalText(item.ariaLabel),
      placeholder: redactOptionalText(item.placeholder),
      title: redactOptionalText(item.title),
      href: item.href == null ? null : redactUrl(item.href),
      dataQa: item.dataQa,
      testId: item.testId,
      disabled: item.disabled,
    })),
    loaders: (data?.loaders ?? []).map((item) => ({
      text: redactOptionalText(item.text),
      dataQa: item.dataQa,
      testId: item.testId,
    })),
    headings: (data?.headings ?? []).map(redactDiagnosticText),
    dialogs: (data?.dialogs ?? []).map(redactDiagnosticText),
    liveRegions: (data?.liveRegions ?? []).map((item) => ({
      politeness: item.politeness,
      text: redactOptionalText(item.text),
    })),
    documentMetrics: data?.documentMetrics,
    navigation: data?.navigation == null ? null : {
      type: data.navigation.type,
      duration: data.navigation.duration,
      transferSize: data.navigation.transferSize,
      encodedBodySize: data.navigation.encodedBodySize,
      decodedBodySize: data.navigation.decodedBodySize,
    },
    navigationTiming: data?.navigationTiming == null ? null : {
      type: data.navigationTiming.type,
      domContentLoaded: data.navigationTiming.domContentLoaded,
      load: data.navigationTiming.load,
      responseStart: data.navigationTiming.responseStart,
      duration: data.navigationTiming.duration,
    },
  };
}

function safeDirectory(path) {
  try { return statSync(path).isDirectory(); } catch { return false; }
}
