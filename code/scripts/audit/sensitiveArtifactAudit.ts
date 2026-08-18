import { closeSync, openSync, readSync, readdirSync } from "node:fs";
import { extname, relative, resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";

export type SensitiveArtifactFinding = {
  path: string;
  reason: string;
};

const excludedDirectories = new Set([".git", "fixtures", "node_modules", "dist", "dist-electron", "release-desktop"]);
const forbiddenProfileNames = new Set(["Cookies", "Login Data", "Web Data"]);
const riskyTextExtensions = new Set([".csv", ".html", ".json", ".jsonl", ".log", ".ndjson", ".txt"]);
const sensitiveTextPatterns: Array<[string, RegExp]> = [
  ["authorization credential", /\bauthorization\b\s*[":=]+\s*(?!\[redacted\])(?:bearer\s+)?[a-z0-9._~+/-]{8,}/iu],
  ["cookie credential", /\b(?:cookie|set-cookie)\b\s*[":=]+\s*(?!\[redacted\])[^\r\n]{8,}/iu],
  ["password value", /\bpassword\b\s*[":=]+\s*(?!\[redacted\])[^\s,}"']{4,}/iu],
  ["token query or field", /(?:[?&]|["'])(?:access_?token|refresh_?token|session|token)["'=:\s]+(?!\[redacted\])[a-z0-9._~+/-]{8,}/iu],
  ["email address", /\b[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+\b/iu],
  ["phone number", /(?:^|\D)\+?\d[\d ()-]{8,}\d(?:\D|$)/u],
];

export function scanSensitiveArtifacts(root: string): SensitiveArtifactFinding[] {
  const absoluteRoot = resolve(root);
  const findings: SensitiveArtifactFinding[] = [];
  walk(absoluteRoot, []);
  return findings.sort((left, right) => left.path.localeCompare(right.path) || left.reason.localeCompare(right.reason));

  function walk(directory: string, segments: string[]): void {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      const nextSegments = [...segments, entry.name];
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!excludedDirectories.has(entry.name)) walk(path, nextSegments);
        continue;
      }
      if (!entry.isFile()) continue;
      const displayPath = relative(absoluteRoot, path).replaceAll("\\", "/");
      if (forbiddenProfileNames.has(entry.name)) findings.push({ path: displayPath, reason: `browser profile database: ${entry.name}` });
      if (segments.includes("Local Storage") || segments.includes("Session Storage")) {
        findings.push({ path: displayPath, reason: "browser profile storage" });
      }
      const inArtifactContext = nextSegments.some((segment) => /^(?:artifacts?|outputs?)$/iu.test(segment) || /(?:diagnostic|user[-_ ]?data|browser[-_ ]?profile)/iu.test(segment));
      if (!inArtifactContext || !riskyTextExtensions.has(extname(entry.name).toLowerCase())) continue;
      for (const reason of scanTextFile(path)) findings.push({ path: displayPath, reason });
    }
  }
}

function scanTextFile(path: string): string[] {
  const pending = new Map(sensitiveTextPatterns);
  const found: string[] = [];
  const buffer = Buffer.allocUnsafe(256 * 1024);
  const decoder = new StringDecoder("utf8");
  let carry = "";
  let descriptor: number;
  try {
    descriptor = openSync(path, "r");
  } catch {
    return found;
  }
  try {
    for (;;) {
      const bytesRead = readSync(descriptor, buffer, 0, buffer.length, null);
      const text = carry + decoder.write(buffer.subarray(0, bytesRead));
      for (const [reason, pattern] of pending) {
        if (!pattern.test(text)) continue;
        found.push(reason);
        pending.delete(reason);
      }
      if (!bytesRead || !pending.size) break;
      carry = text.slice(-8_192);
    }
    const tail = carry + decoder.end();
    for (const [reason, pattern] of pending) if (pattern.test(tail)) found.push(reason);
  } catch {
    return found;
  } finally {
    closeSync(descriptor);
  }
  return found;
}

export function runSensitiveArtifactAudit(root = process.cwd()): void {
  const findings = scanSensitiveArtifacts(root);
  console.log(JSON.stringify({ root: resolve(root), findings }, null, 2));
  if (findings.length) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runSensitiveArtifactAudit(process.argv[2]);
}
