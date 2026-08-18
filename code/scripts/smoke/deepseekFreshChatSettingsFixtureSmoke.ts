import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseHTML } from "linkedom";
import { resolveSavedFixtureRoot } from "../workspaceRoot";
import { DEEPSEEK_COMMAND_IDS, readDeepSeekFreshChatSetup } from "../../src/adapters/deepseek";
import type { DeepSeekSettings } from "../../src/domain/settings/DeepSeekSettings";

const root = resolveSavedFixtureRoot();
const cases: { folder: string; settings: DeepSeekSettings }[] = [
  { folder: "deepseek_fresh_chat_deepthink_off_search_off_instant", settings: { deepThinkEnabled: false, searchEnabled: false, responseMode: "instant" } },
  { folder: "deepseek_fresh_chat_deepthink_off_search_off_expert", settings: { deepThinkEnabled: false, searchEnabled: false, responseMode: "expert" } },
  { folder: "deepseek_fresh_chat_deepthink_off_search_on_instant", settings: { deepThinkEnabled: false, searchEnabled: true, responseMode: "instant" } },
  { folder: "deepseek_fresh_chat_deepthink_off_search_on_expert", settings: { deepThinkEnabled: false, searchEnabled: true, responseMode: "expert" } },
  { folder: "deepseek_fresh_chat_deepthink_on_search_off_instant", settings: { deepThinkEnabled: true, searchEnabled: false, responseMode: "instant" } },
  { folder: "deepseek_fresh_chat_deepthink_on_search_off_expert", settings: { deepThinkEnabled: true, searchEnabled: false, responseMode: "expert" } },
  { folder: "deepseek_fresh_chat_deepthink_on_search_on_instant", settings: { deepThinkEnabled: true, searchEnabled: true, responseMode: "instant" } },
  { folder: "deepseek_fresh_chat_deepthink_on_search_on_expert", settings: { deepThinkEnabled: true, searchEnabled: true, responseMode: "expert" } },
];

const rows = cases.map(({ folder, settings }) => {
  const file = resolve(root, folder, "DeepSeek - Into the Unknown.html");
  if (!existsSync(file)) throw new Error(`DeepSeek fresh-chat fixture missing: ${file}`);
  const { document } = parseHTML(readFileSync(file, "utf8"));
  const result = readDeepSeekFreshChatSetup(document, command(folder, settings));
  if (!result.ok) throw new Error(`${folder} did not verify settings: ${result.reason}:${result.diagnostics.join(",")}`);
  return { folder, observedSettings: result.observation.observedSettings, evidenceRefs: result.observation.evidenceRefs };
});

const mismatchFixture = rows[0];
const mismatchFile = resolve(root, cases[0].folder, "DeepSeek - Into the Unknown.html");
const { document: mismatchDocument } = parseHTML(readFileSync(mismatchFile, "utf8"));
const mismatch = readDeepSeekFreshChatSetup(mismatchDocument, command("mismatch", { deepThinkEnabled: true, searchEnabled: false, responseMode: "instant" }));
if (mismatch.ok || mismatch.reason !== "provider_settings_unverified") {
  throw new Error("fresh-chat settings mismatch did not fail closed");
}

console.log(JSON.stringify({ smoke: "deepseek_fresh_chat_settings_fixture", fixtureRoot: root, verifiedCombinations: rows.length, mismatchReason: mismatch.reason, firstEvidenceRef: mismatchFixture.evidenceRefs[0] }, null, 2));

function command(aiTaskId: string, settings: DeepSeekSettings) {
  return {
    commandId: DEEPSEEK_COMMAND_IDS.createFreshChat,
    operationId: `op_${aiTaskId}`,
    sessionId: "session_deepseek_fresh_chat_fixture",
    correlationId: "corr_deepseek_fresh_chat_fixture",
    aiTaskId,
    settings,
    timeoutMs: 120000,
  };
}
