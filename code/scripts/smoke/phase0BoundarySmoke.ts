import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, normalize } from "node:path";

const files = walk("src").filter((file) => /\.[cm]?tsx?$/.test(file));
const appFiles = files.filter((file) => /^src[\\/](runtime|domain|ui|prompts)([\\/]|$)/.test(file));
const providerDomPatterns = [/querySelector(All)?\(/, /data-qa/, /data-magritte/, /vacancy-response-link|serp-item|resume-title/, /ds-markdown|ds-scroll|chat\.deepseek/, /\[class\*=|textarea\[|input\[|button\[|form\[/];
const providerDomLeak = appFiles.flatMap((file) => {
  const text = readFileSync(file, "utf8");
  return providerDomPatterns.filter((pattern) => pattern.test(text)).map((pattern) => ({ file, pattern: String(pattern) }));
});
const hhRawDomOutsideBoundary = files.filter((file) => /^src[\\/]adapters[\\/]hh[\\/]/.test(file) && !/^src[\\/]adapters[\\/]hh[\\/](browser-surface|dom-signatures|page-recognition)[\\/]/.test(file) && providerDomPatterns.some((pattern) => pattern.test(readFileSync(file, "utf8"))));
const deepSeekRawDomOutsideBoundary = files.filter((file) => /^src[\\/]adapters[\\/]deepseek[\\/]/.test(file) && !/^src[\\/]adapters[\\/]deepseek[\\/](browser-surface|dom-signatures|dom|page-recognition)[\\/]/.test(file) && providerDomPatterns.some((pattern) => pattern.test(readFileSync(file, "utf8"))));
const hhToDeepSeek = files.filter((file) => /^src[\\/]adapters[\\/]hh[\\/]/.test(file) && /deepseek/i.test(readFileSync(file, "utf8")));
const deepSeekToHh = files.filter((file) => /^src[\\/]adapters[\\/]deepseek[\\/]/.test(file) && /adapters\/hh|adapters\\hh/.test(readFileSync(file, "utf8")));
const report = { auditedFiles: files.length, providerDomLeak, hhRawDomOutsideBoundary, deepSeekRawDomOutsideBoundary, hhToDeepSeek, deepSeekToHh };
console.log(JSON.stringify(report, null, 2));
if (providerDomLeak.length || hhRawDomOutsideBoundary.length || deepSeekRawDomOutsideBoundary.length || hhToDeepSeek.length || deepSeekToHh.length) process.exitCode = 1;

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [normalize(path)];
  });
}
