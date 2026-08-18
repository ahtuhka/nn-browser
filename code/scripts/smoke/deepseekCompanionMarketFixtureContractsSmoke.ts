import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { parseHTML } from "linkedom";
import { resolveSavedFixtureRoot } from "../workspaceRoot";
import { readDeepSeekPageObservation } from "../../src/adapters/deepseek";
import type { DeepSeekRunStageCommand } from "../../src/adapters/deepseek/contracts/deepseekCommands";
import { acceptMarketFirstPromptProviderContext, createMarketIntelligenceSameChatUnit, parseCompanionFinalSessionReport, parseMarketProfileVsMarketReport } from "../../src/runtime";

const root = resolveSavedFixtureRoot();
const requiredFixtureFolders = [
  "deepseek_companion_final_session_report_valid_blocks",
  "deepseek_companion_final_session_report_malformed_blocks",
  "deepseek_market_first_prompt_stable_provider_context_answer",
  "deepseek_market_profile_vs_market_valid_blocks",
  "deepseek_market_profile_vs_market_malformed_blocks",
] as const;

if (!existsSync(root)) block("fixtures_root_missing", { fixtureRoot: root });

const missingFixtureFolders = requiredFixtureFolders.filter((folderName) => {
  const folder = resolve(root, folderName);
  return !existsSync(folder) || !statSync(folder).isDirectory();
});
if (missingFixtureFolders.length > 0) {
  block("saved_fixture_corpus_incomplete", {
    fixtureRoot: root,
    missingFixtureFolders,
  });
}

const companionFinal = parseCompanionFinalSessionReport(latestBoundAnswerText("deepseek_companion_final_session_report_valid_blocks").text);
if (!companionFinal.accepted) block("companion_final_report_fixture_rejected", { reason: companionFinal.reason });

const companionMalformed = parseCompanionFinalSessionReport(latestBoundAnswerText("deepseek_companion_final_session_report_malformed_blocks").text);
if (companionMalformed.accepted) block("malformed_companion_final_report_fixture_accepted");

const marketFirst = latestBoundAnswerText("deepseek_market_first_prompt_stable_provider_context_answer");
const firstUnit = acceptMarketFirstPromptProviderContext({
  unit: createMarketIntelligenceSameChatUnit("fixture_market", "2026-01-01T00:00:00.000Z"),
  boundStableNonRefusalAnswerObserved: marketFirst.text.trim().length > 0,
  acceptedAt: "2026-01-01T00:01:00.000Z",
});
if (!firstUnit.accepted) block("market_first_prompt_fixture_rejected", { reason: firstUnit.reason });
if (parseMarketProfileVsMarketReport(marketFirst.text).accepted) block("market_first_prompt_fixture_looked_like_second_answer_artifact");

const marketSecond = parseMarketProfileVsMarketReport(latestBoundAnswerText("deepseek_market_profile_vs_market_valid_blocks").text);
if (!marketSecond.accepted) block("market_second_prompt_fixture_rejected", { reason: marketSecond.reason });

const marketMalformed = parseMarketProfileVsMarketReport(latestBoundAnswerText("deepseek_market_profile_vs_market_malformed_blocks").text);
if (marketMalformed.accepted) block("malformed_market_profile_vs_market_fixture_accepted");

console.log(JSON.stringify({
  smoke: "deepseek_companion_market_fixture_contracts",
  status: "passed",
  fixtureRoot: root,
  companionFinalAccepted: companionFinal.accepted,
  companionMalformedRejected: !companionMalformed.accepted,
  marketFirstContextOnly: firstUnit.unit.firstAnswerProviderContextOnly,
  marketSecondAccepted: marketSecond.accepted,
  marketMalformedRejected: !marketMalformed.accepted,
}, null, 2));

function latestBoundAnswerText(folderName: string): { text: string; file: string; observationName: string } {
  const folder = resolve(root, folderName);
  if (!existsSync(folder) || !statSync(folder).isDirectory()) block("required_deepseek_saved_fixture_folder_missing", { folder });
  const files = walk(folder).filter((file) => [".html", ".htm"].includes(extname(file).toLowerCase()) && !file.includes("_files"));
  if (files.length === 0) block("required_deepseek_saved_fixture_html_missing", { folder });

  const misses: string[] = [];
  for (const file of files) {
    const { document } = parseHTML(readFileSync(file, "utf8"));
    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command(folderName));
    if (boundAnswer) return { text: boundAnswer.text, file, observationName: observation.observationName };
    misses.push(`${file}:${observation.observationName}`);
  }

  block("no_bound_stable_answer_found", { folder, misses });
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

function command(folderName: string): DeepSeekRunStageCommand {
  return {
    commandId: "deepseek.submit_prompt",
    operationId: `op_${folderName}`,
    sessionId: "session_deepseek_companion_market_fixture_contracts",
    correlationId: `corr_${folderName}`,
    aiTaskId: `ai_${folderName}`,
    stage: "companion_final_session_report",
    promptText: "prompt",
    promptHash: "prompt_hash",
    timeoutMs: 300000,
    attemptNumber: 1,
    preSubmitAssistantCount: 0,
  };
}

function block(reason: string, details: Record<string, unknown> = {}): never {
  console.log(JSON.stringify({
    smoke: "deepseek_companion_market_fixture_contracts",
    status: "blocked",
    reason,
    ...details,
  }, null, 2));
  process.exit(1);
}
