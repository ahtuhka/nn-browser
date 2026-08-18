import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import type { AcceptanceEvidenceRecord } from "../../src/runtime/acceptance/AcceptanceEvidenceRecord";
import { attachCurrentEvidenceAuthority } from "../acceptance/acceptanceEvidenceAuthority";
import { workspaceRootFromProductRoot } from "../acceptance/acceptanceEvidenceInputs";

const productRoot = process.cwd();
const workspaceRoot = workspaceRootFromProductRoot(productRoot);
const runId = `electron_host_${new Date().toISOString().replace(/[-:.]/g, "").slice(0, 15)}`;
const runRoot = resolve(workspaceRoot, "artifacts", "harness", runId);
const artifactPath = resolve(runRoot, "electron-host-smoke.json");
const hostEntry = resolve(productRoot, "artifacts", "electron-host-smoke-build", "hostSmoke.mjs");
const electronExecutable = createRequire(import.meta.url)("electron") as string;
mkdirSync(runRoot, { recursive: true });

const child = spawnSync(electronExecutable, [hostEntry], {
  cwd: productRoot,
  encoding: "utf8",
  timeout: 60_000,
  env: { ...process.env, NN_ELECTRON_HOST_SMOKE_OUTPUT: artifactPath, ELECTRON_DISABLE_SECURITY_WARNINGS: "true" },
});
if (child.error) throw child.error;
if (child.status !== 0) throw new Error(`electron_host_smoke_failed:${child.status}:${child.stderr.trim()}`);

const result = JSON.parse(readFileSync(artifactPath, "utf8")) as Record<string, unknown>;
const checks = result.checks as Record<string, unknown> | undefined;
if (result.schemaVersion !== 1 || result.targetProfile !== "electron_desktop" || result.passed !== true || !checks || Object.values(checks).some((value) => value !== true)) {
  throw new Error("electron_host_smoke_result_invalid");
}

const relativeArtifactPath = relative(workspaceRoot, artifactPath).replaceAll("\\", "/");
const artifactSha256 = createHash("sha256").update(readFileSync(artifactPath)).digest("hex");
const createdAt = typeof result.createdAt === "string" ? result.createdAt : new Date().toISOString();
const base = {
  targetProfile: "electron_desktop" as const,
  proofSurface: "browser_ui_evidence" as const,
  state: "browser_verified" as const,
  artifactPath: relativeArtifactPath,
  artifactSha256,
  browserRunId: runId,
  harnessRunId: runId,
  validated: true,
  createdAt,
};
const evidence: AcceptanceEvidenceRecord[] = attachCurrentEvidenceAuthority([{
  ...base,
  evidenceId: `electron_host_protocol_${runId}`,
  scenarioId: "scenario_electron_desktop_host_protocol",
  releaseGateId: "electron_host_protocol_boundary",
  validationRuleId: "electron_desktop_host_protocol_v1",
}, {
  ...base,
  evidenceId: `electron_host_collect_${runId}`,
  scenarioId: "scenario_collect_only_readiness_boundary",
  releaseGateId: "collect_only_readiness_boundary",
  validationRuleId: "electron_desktop_collect_page_agent_v1",
}], productRoot);
writeFileSync(resolve(runRoot, "acceptance-evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`, "utf8");

console.log(JSON.stringify({ runId, targetProfile: "electron_desktop", artifactPath: relativeArtifactPath, checks }, null, 2));
