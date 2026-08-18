import { DEEPSEEK_COMMAND_IDS, assertDeepSeekChronology } from "../../src/adapters/deepseek";
import { stableHash } from "../../src/prompts/renderPrompt";
import type { AiProviderPort } from "../../src/runtime/ports/AiProviderPort";
import { createInitialRuntimeState } from "../../src/runtime/state/RuntimeState";
import { runHhAiStageCommand } from "../../src/runtime/hh-ai-stages/runHhAiStageCommand";

function fail(message: string): never { throw new Error(message); }
const prompt = { templateId: "deepseek.stage1.route_fit_capsule" as const, text: "prompt", promptHash: stableHash("prompt") };
const state = { ...createInitialRuntimeState("deepseek_chronology"), currentVacancy: { vacancyId: "1", sourceId: "s", url: "https://hh.ru/vacancy/1", title: "T", descriptionText: "D", observedAt: "2026-01-01T00:00:00.000Z" } };
const bound: AiProviderPort = {
  async prepareFreshChat(command) {
    return { kind: "success", observation: { observationName: "fresh_chat_settings_verified", aiTaskId: command.aiTaskId, operationId: command.operationId, requestedSettings: command.settings, observedSettings: command.settings, composerReady: true, submitReady: false, evidenceRefs: ["chronology:fresh_chat"] }, diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" } };
  },
  async runStage(command) {
    const text = "ROUTE_GOOD\nFIT_CAPSULE_START\nROUTE: вакансия хорошая\nROLE: TypeScript automation role.\nMATCH: Candidate matches browser automation delivery.\nMISMATCH: No major mismatch is visible.\nSALARY: не указана\nCONTACTS: нет\nFIT_CAPSULE_END";
    return { kind: "success", observation: { aiTaskId: command.aiTaskId, operationId: command.operationId, stage: command.stage, attemptNumber: command.attemptNumber, text, answerHash: stableHash(text), bindingEvidence: { promptHash: command.promptHash, submittedPromptHash: command.promptHash, assistantAnswerIndex: command.attemptNumber, answerSourceMode: "fixture_bound_answer", stable: true } }, diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" } };
  },
};
const accepted = await runHhAiStageCommand(state, bound, "stage1_route_fit_capsule", "route", prompt);
if (!accepted.accepted) fail(`strict path rejected: ${accepted.reason}`);
const violation = assertDeepSeekChronology(["availability"], "prompt_insertion");
if (!violation?.includes("deepseek_step_out_of_order")) fail("chronology guard did not fail closed");
const unbound: AiProviderPort = {
  ...bound,
  async runStage(command) {
    const result = await bound.runStage(command);
    return result.kind === "success" ? { ...result, observation: { ...result.observation, operationId: "wrong" }, diagnostics: { ...result.diagnostics, commandId: DEEPSEEK_COMMAND_IDS.submitPrompt } } : result;
  },
};
const blocked = await runHhAiStageCommand(state, unbound, "stage1_route_fit_capsule", "route", prompt);
if (blocked.accepted || blocked.reason !== "answer_unbound") fail("unbound answer accepted");
console.log(JSON.stringify({ smoke: "deepseek_chronology", accepted: accepted.accepted, unboundReason: blocked.reason, violation }, null, 2));
