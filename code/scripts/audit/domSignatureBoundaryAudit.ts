import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, normalize, relative, resolve } from "node:path";

type Violation = {
  file: string;
  importTarget?: string;
  resolvedTarget?: string;
  symbol?: string;
  reason: string;
};

const projectRoot = process.cwd();
const sourceRoots = [join(projectRoot, "src"), join(projectRoot, "electron")];
const signatureSymbols = [
  "HH_CURRENT_DOM_SIGNATURES",
  "DEEPSEEK_DOM_SIGNATURES",
  "DEEPSEEK_DOM_ATTRIBUTES",
  "DEEPSEEK_VISIBLE_TEXT_PATTERNS",
  "HH_SELECTOR_INTENTS",
];
const rawProviderSelectorNeedles = [
  'textarea[placeholder="Message DeepSeek"]',
  '[data-qa="account-login-form"]',
  'iframe[src*="captcha"',
  "cryptedUserId",
];

const sourceFiles = sourceRoots.flatMap(walk)
  .filter((file) => /\.[cm]?tsx?$/.test(file))
  .map(projectPath)
  .filter((file) => !isAllowedSignatureConsumer(file));

const violations: Violation[] = [];

for (const file of sourceFiles) {
  const text = readFileSync(file, "utf8");
  for (const record of collectImports(file, text)) {
    if (isDomSignatureTarget(record.resolvedTarget)) {
      violations.push({
        file,
        importTarget: record.importTarget,
        resolvedTarget: record.resolvedTarget,
        reason: "provider DOM signatures must stay inside adapter/page-recognition modules so hh.ru/DeepSeek selector patches remain localized",
      });
    }
  }

  for (const symbol of signatureSymbols) {
    if (new RegExp(`\\b${symbol}\\b`).test(text)) {
      violations.push({
        file,
        symbol,
        reason: "provider DOM signature constants must not be referenced from product/runtime/UI logic",
      });
    }
  }

  for (const needle of rawProviderSelectorNeedles) {
    if (text.includes(needle)) {
      violations.push({
        file,
        symbol: needle,
        reason: "raw HH/DeepSeek probe selectors and identity fields must stay in adapter page-recognition probe modules",
      });
    }
  }
}

const report = {
  auditedFiles: sourceFiles.length,
  auditedRoots: ["src", "electron"],
  allowedConsumers: ["src/adapters/**", "src/testing/**", "**/*.test.ts", "**/__tests__/**"],
  violations,
};

console.log(JSON.stringify(report, null, 2));
if (violations.length) process.exitCode = 1;

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

function projectPath(path: string): string {
  return normalize(relative(projectRoot, path)).replaceAll("\\", "/");
}

function isAllowedSignatureConsumer(file: string): boolean {
  return file.startsWith("src/adapters/")
    || file.startsWith("src/testing/")
    || file.includes("/__tests__/")
    || /\.test\.[cm]?tsx?$/.test(file);
}

function collectImports(file: string, text: string): Array<{ importTarget: string; resolvedTarget: string }> {
  const importMatches = [...text.matchAll(/(?:import|export)\s+(?:type\s+)?(?:[^"']*?\s+from\s+)?["']([^"']+)["']/g)];
  return importMatches.map((match) => ({
    importTarget: match[1],
    resolvedTarget: resolveImport(file, match[1]),
  }));
}

function resolveImport(fromFile: string, importTarget: string): string {
  if (!importTarget.startsWith(".")) return importTarget;
  const absoluteTarget = resolve(projectRoot, dirname(fromFile), importTarget);
  return normalize(relative(projectRoot, absoluteTarget)).replaceAll("\\", "/");
}

function isDomSignatureTarget(target: string): boolean {
  return /^src\/adapters\/(hh|deepseek)\/dom-signatures(\/|$)/.test(target)
    || /^src\/adapters\/hh\/selectors\/(hhCurrentDomSignatures|HhSelectorIntent)$/.test(target);
}
