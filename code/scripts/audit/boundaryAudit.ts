import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, normalize, relative, resolve } from "node:path";

type BoundaryRule = {
  name: string;
  from: (path: string) => boolean;
  to: (path: string) => boolean;
  reason: string;
  allowTypeOnly?: boolean;
};

type ImportRecord = {
  fromFile: string;
  importTarget: string;
  resolvedTarget: string;
  typeOnly: boolean;
};

const projectRoot = process.cwd();

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

export function projectPath(path: string): string {
  return normalize(path).replaceAll("\\", "/");
}

export function isAuditedSourcePath(path: string): boolean {
  const normalizedPath = projectPath(path);
  return (normalizedPath.endsWith(".ts") || normalizedPath.endsWith(".tsx"))
    && !/\.(?:test|spec)\.tsx?$/.test(normalizedPath)
    && !normalizedPath.includes("/__tests__/")
    && !normalizedPath.startsWith("src/testing/");
}

function resolveImport(fromFile: string, importTarget: string): string {
  if (!importTarget.startsWith(".")) return importTarget;
  const absoluteTarget = resolve(projectRoot, dirname(fromFile), importTarget);
  return projectPath(relative(projectRoot, absoluteTarget));
}

function collectImports(file: string): ImportRecord[] {
  const text = readFileSync(file, "utf8");
  const importMatches = [...text.matchAll(/(?:import|export)\s+(type\s+)?(?:[^"']*?\s+from\s+)?["']([^"']+)["']/g)];
  return importMatches.map((match) => ({
    fromFile: projectPath(file),
    importTarget: match[2],
    resolvedTarget: resolveImport(file, match[2]),
    typeOnly: Boolean(match[1]),
  }));
}

function starts(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

function valueImportCycles(sourceFiles: string[], imports: ImportRecord[]): string[][] {
  const canonicalByModule = new Map(sourceFiles.map((file) => [file.replace(/\.(?:ts|tsx)$/u, ""), file]));
  const graph = new Map(sourceFiles.map((file) => [file, [] as string[]]));
  for (const record of imports) {
    if (record.typeOnly || !record.importTarget.startsWith(".")) continue;
    const target = canonicalByModule.get(record.resolvedTarget)
      ?? canonicalByModule.get(`${record.resolvedTarget}/index`);
    if (target) graph.get(record.fromFile)?.push(target);
  }
  const indexByFile = new Map<string, number>();
  const lowLinkByFile = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const components: string[][] = [];
  let index = 0;
  const visit = (file: string) => {
    indexByFile.set(file, index);
    lowLinkByFile.set(file, index);
    index += 1;
    stack.push(file);
    onStack.add(file);
    for (const target of graph.get(file) ?? []) {
      if (!indexByFile.has(target)) {
        visit(target);
        lowLinkByFile.set(file, Math.min(lowLinkByFile.get(file)!, lowLinkByFile.get(target)!));
      } else if (onStack.has(target)) {
        lowLinkByFile.set(file, Math.min(lowLinkByFile.get(file)!, indexByFile.get(target)!));
      }
    }
    if (lowLinkByFile.get(file) !== indexByFile.get(file)) return;
    const component: string[] = [];
    let member: string;
    do {
      member = stack.pop()!;
      onStack.delete(member);
      component.push(member);
    } while (member !== file);
    if (component.length > 1 || (graph.get(file) ?? []).includes(file)) components.push(component.sort());
  };
  for (const file of sourceFiles) if (!indexByFile.has(file)) visit(file);
  return components.sort((left, right) => left[0]!.localeCompare(right[0]!));
}

const rules: BoundaryRule[] = [
  {
    name: "no_domain_upward_imports",
    from: (path) => starts(path, "src/domain"),
    to: (path) => /^src\/(runtime|adapters|ui|extension|storage)(\/|$)/.test(path),
    reason: "domain must remain the shared vocabulary and may not import runtime, adapters, UI, extension, or storage",
  },
  {
    name: "no_ui_to_adapters",
    from: (path) => starts(path, "src/ui"),
    to: (path) => starts(path, "src/adapters"),
    reason: "UI renders RuntimeTruthProjection and sends runtime commands; it must not call adapters",
  },
  {
    name: "no_adapters_to_product_authority",
    from: (path) => starts(path, "src/adapters"),
    to: (path) => /^src\/runtime\/(response-engine|response-safety|truth|workflow-health|policy-guards|ledgers|workflow|state|orchestrator|commands|acceptance|capability|manual-attention|market-intelligence|companion|resume-upkeep|hh-queue|hh-source-collection|hh-vacancy-processing|hh-ai-handoff|hh-ai-stages)(\/|$)/.test(path),
    reason: "adapters observe and act; they must not import runtime product authority",
  },
  {
    name: "runtime_to_adapter_contracts_only",
    from: (path) => starts(path, "src/runtime"),
    to: (path) => starts(path, "src/adapters") && !path.includes("/contracts/"),
    reason: "runtime may depend on adapter contracts only, not DOM readers, selectors, actions, or adapter implementations",
    allowTypeOnly: true,
  },
  {
    name: "no_runtime_to_ui",
    from: (path) => starts(path, "src/runtime"),
    to: (path) => starts(path, "src/ui"),
    reason: "runtime publishes projections and accepts commands; it must not import UI surfaces",
  },
  {
    name: "no_prompts_to_runtime_or_adapters",
    from: (path) => starts(path, "src/prompts"),
    to: (path) => /^src\/(runtime|adapters|ui|extension)(\/|$)/.test(path),
    reason: "prompt system renders and parses author-approved prompts; it must not own orchestration or adapters",
    allowTypeOnly: true,
  },
  {
    name: "no_storage_to_product_decision_engines",
    from: (path) => starts(path, "src/storage"),
    to: (path) => /^src\/runtime\/(response-engine|response-safety|policy-guards|workflow|orchestrator)(\/|$)/.test(path),
    reason: "storage persists product facts; it must not decide outcomes or drive workflow",
  },
];

const knownBoundaryDebt = new Set<string>();

function violationKey(violation: { rule: string; fromFile: string; resolvedTarget: string }): string {
  return `${violation.rule}|${violation.fromFile}|${violation.resolvedTarget}`;
}

export function runBoundaryAudit(): void {
  const sourceFiles = walk("src").filter(isAuditedSourcePath).map(projectPath);
  const imports = sourceFiles.flatMap(collectImports);
  const detectedViolations = imports.flatMap((record) => rules
    .filter((rule) => !(record.typeOnly && rule.allowTypeOnly) && rule.from(record.fromFile) && rule.to(record.resolvedTarget))
    .map((rule) => ({ rule: rule.name, fromFile: record.fromFile, importTarget: record.importTarget, resolvedTarget: record.resolvedTarget, reason: rule.reason })));
  const knownViolations = detectedViolations.filter((violation) => knownBoundaryDebt.has(violationKey(violation)));
  const violations = detectedViolations.filter((violation) => !knownBoundaryDebt.has(violationKey(violation)));
  const detectedKeys = new Set(detectedViolations.map(violationKey));
  const staleKnownViolations = [...knownBoundaryDebt].filter((key) => !detectedKeys.has(key));
  const cycles = valueImportCycles(sourceFiles, imports);
  console.log(JSON.stringify({
    boundaryRules: rules.map((rule) => rule.name),
    auditedSourceFiles: sourceFiles.length,
    auditedImports: imports.length,
    knownViolations,
    violations,
    staleKnownViolations,
    valueImportCycles: cycles,
  }, null, 2));
  if (violations.length || staleKnownViolations.length || cycles.length) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runBoundaryAudit();
