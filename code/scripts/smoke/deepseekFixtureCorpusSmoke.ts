import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { parseHTML } from "linkedom";
import { resolveSavedFixtureRoot } from "../workspaceRoot";
import { buildFixtureCorpusManifest } from "./fixtureCorpusManifest";
import { readDeepSeekPageObservation } from "../../src/adapters/deepseek";
import type { DeepSeekRunStageCommand } from "../../src/adapters/deepseek/contracts/deepseekCommands";

const root = resolveSavedFixtureRoot();
if (!existsSync(root)) throw new Error(`fixtures root missing: ${root}. Set NN_FIXTURE_ROOT to saved fixture corpus root.`);
const manifest = buildFixtureCorpusManifest({ fixtureRoot: root });
const deepseekManifestRows = manifest.rows.filter((row) => row.domain === "deepseek");
const deepseekBlockingRows = deepseekManifestRows.filter((row) => row.blockingReasons.length > 0);
const files = walk(root).filter((file) => [".html", ".htm"].includes(extname(file).toLowerCase()) && !file.includes("_files"));
const deepseek = files.map((file) => ({ file, html: readFileSync(file, "utf8") })).filter(({ html }) => /chat\.deepseek\.com|DeepSeek/i.test(html));
const rows = deepseek.map(({ file, html }) => {
  const { document } = parseHTML(html);
  const { observation } = readDeepSeekPageObservation(document);
  return { file: file.replace(root, ""), observationName: observation.observationName, diagnostics: observation.diagnostics };
});
const byKind = rows.reduce<Record<string, number>>((acc, row) => ({ ...acc, [row.observationName]: (acc[row.observationName] ?? 0) + 1 }), {});
const boundChecks = {
  stableLatestAnswer: boundObservation("deepseek_complete_stable_latest_answer/Sales leader rejects SMM office job - DeepSeek.html", 0),
  staleExistingChat: boundObservation("deepseek_existing_chat_stale_output_before_new_prompt/Вымышленные гимны фантастических стран - DeepSeek.html", 1),
  exactRefusalAnswer: boundObservation("deepseek_exact_refusal_phrase_answer/DeepSeek - Into the Unknown.html", 0),
};
const report = {
  fixtureRoot: root,
  htmlFilesScanned: files.length,
  deepseekFixturesFound: rows.length,
  byKind,
  boundChecks,
  fixtureManifest: {
    requiredFolders: deepseekManifestRows.length,
    blockingRows: deepseekBlockingRows.map((row) => ({
      folder: row.folder,
      reasons: row.blockingReasons,
      expectedState: row.expectedState,
      actualClassifications: row.actualClassifications,
      acceptanceLinks: row.acceptanceLinks.map((link) => link.evidenceId),
    })),
  },
  rows,
};
console.log(JSON.stringify(report, null, 2));
if (rows.length < 25 || !Object.keys(byKind).some((key) => key.includes("answer") || key.includes("generation") || key.includes("gate") || key.includes("error"))) process.exitCode = 1;
if (deepseekBlockingRows.length > 0) process.exitCode = 1;
if (boundChecks.stableLatestAnswer.observationName !== "bound_stable_answer" || !boundChecks.stableLatestAnswer.bound) process.exitCode = 1;
if (boundChecks.staleExistingChat.bound || !boundChecks.staleExistingChat.diagnostics.includes("answer_not_after_prompt")) process.exitCode = 1;
if (boundChecks.exactRefusalAnswer.observationName !== "bound_stable_answer" || !boundChecks.exactRefusalAnswer.bound) process.exitCode = 1;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

function boundObservation(relativePath: string, preSubmitAssistantCount: number) {
  const { document } = parseHTML(readFileSync(resolve(root, relativePath), "utf8"));
  const { observation, boundAnswer } = readDeepSeekPageObservation(document, command(preSubmitAssistantCount));
  return {
    file: relativePath,
    preSubmitAssistantCount,
    observationName: observation.observationName,
    diagnostics: observation.diagnostics,
    bound: Boolean(boundAnswer),
    assistantAnswerIndex: boundAnswer?.bindingEvidence.assistantAnswerIndex,
  };
}

function command(preSubmitAssistantCount: number): DeepSeekRunStageCommand {
  return {
    commandId: "deepseek.submit_prompt",
    operationId: "op_deepseek_fixture_corpus",
    sessionId: "session_deepseek_fixture_corpus",
    correlationId: "corr_deepseek_fixture_corpus",
    aiTaskId: "ai_deepseek_fixture_corpus",
    stage: "stage1_route_fit_capsule",
    promptText: "prompt",
    promptHash: "prompt_hash",
    timeoutMs: 300000,
    attemptNumber: 1,
    preSubmitAssistantCount,
  };
}
