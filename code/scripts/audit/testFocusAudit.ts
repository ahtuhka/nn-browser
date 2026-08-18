import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";

type TestFocusMatch = {
  file: string;
  line: number;
  marker: string;
};

const blockedMarkers = /\b(?:describe|it|test)\s*\.\s*(only|skip|todo)\s*\(/g;
const testFilePattern = /(?:^|[\\/])(?:__tests__[\\/].+|.+\.(?:test|spec)\.[cm]?[tj]sx?)$/;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      return ["node_modules", "dist", "dist-electron", "coverage", "artifacts"].includes(basename(path))
        ? []
        : walk(path);
    }
    return [path];
  });
}

function lineNumber(text: string, index: number): number {
  return text.slice(0, index).split("\n").length;
}

const files = ["src", "scripts", "electron", "../interface"]
  .flatMap((dir) => walk(dir))
  .filter((file) => testFilePattern.test(file));

const matches: TestFocusMatch[] = [];
for (const file of files) {
  const text = readFileSync(file, "utf8");
  for (const match of text.matchAll(blockedMarkers)) {
    matches.push({
      file,
      line: lineNumber(text, match.index ?? 0),
      marker: match[0],
    });
  }
}

console.log(JSON.stringify({
  audit: "test_focus_audit",
  auditedFiles: files.length,
  blockedMarkers: matches,
}, null, 2));

if (matches.length > 0) process.exitCode = 1;
