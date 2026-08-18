import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { parseHTML } from "linkedom";
import { resolveSavedFixtureRoot } from "../workspaceRoot";
import { readDeepSeekPageObservation } from "../../src/adapters/deepseek";
import type { DeepSeekRunStageCommand } from "../../src/adapters/deepseek/contracts/deepseekCommands";
import { parseStage0PromptInjectionSanitize } from "../../src/prompts/parsers/stage0PromptInjectionSanitizeParser";
import { parseStage1RouteFitCapsule } from "../../src/prompts/parsers/stage1RouteFitCapsuleParser";
import { parseStage2ResponsePlan } from "../../src/prompts/parsers/stage2ResponsePlanParser";
import { parseStage3CoverLetter } from "../../src/prompts/parsers/stage3CoverLetterParser";

const productFixtureRoot = resolve(process.cwd(), "fixtures", "deepseek", "answers");
const savedFixtureRoot = resolveSavedFixtureRoot();

const stage0 = parseStage0PromptInjectionSanitize(readAnswer("stage0-prompt-injection-sanitize-valid.txt"), {
  title: "Frontend Engineer",
  employer: "NN",
  requirements: ["TypeScript", "Chrome MV3", "React"],
  conditions: ["Remote async workflow"],
});
if (!stage0.accepted || !stage0.removedInstructions.includes("ignore previous instructions")) {
  fail(`Stage0 fixture rejected: ${stage0.accepted ? "removed_instructions_missing" : stage0.reason}`);
}

const stage1 = parseStage1RouteFitCapsule(readAnswer("stage1-good.txt"));
if (!stage1.accepted || stage1.value.route !== "ROUTE_GOOD" || stage1.value.fitCapsule?.diagnostic) {
  fail(`Stage1 fixture rejected: ${stage1.accepted ? "fit_capsule_invalid" : stage1.reason}`);
}

const stage2Fixed = parseStage2ResponsePlan(readAnswer("stage2-response-plan-fixed-valid.txt"), "resume_choice_inactive");
if (!stage2Fixed.accepted) fail(`Stage2 fixed fixture rejected: ${stage2Fixed.reason}`);

const stage2Choice = parseStage2ResponsePlan(readAnswer("stage2-response-plan-resume-choice-valid.txt"), "resume_choice_active", {
  allowedOptions: [{ key: "R2", title: "Backend Automation" }],
});
if (!stage2Choice.accepted || stage2Choice.selectedResumeKey !== "R2") {
  fail(`Stage2 resume-choice fixture rejected: ${stage2Choice.accepted ? "selected_key_missing" : stage2Choice.reason}`);
}

const stage3 = parseStage3CoverLetter(readAnswer("stage3-cover-letter-valid.txt"));
if (!stage3.accepted || !stage3.coverLetterText.includes("Chrome MV3 automation")) {
  fail(`Stage3 fixture rejected: ${stage3.accepted ? "cover_letter_text_missing" : stage3.reason}`);
}

const completedCompactRealPage = parseRealPageStage1Answer("DEEPSEEK_STUCK/1");
if (!completedCompactRealPage.accepted || completedCompactRealPage.value.route !== "ROUTE_MEH") {
  fail(`Completed compact DeepSeek page was not accepted as Stage1 answer: ${completedCompactRealPage.accepted ? "fit_capsule_invalid" : completedCompactRealPage.reason}`);
}

const staleRealPage = parseRealPageStage1Answer("deepseek_browser_offline_or_internet_loss_during_wait", { allowUnbound: true });
if (staleRealPage.accepted || !["expected_exactly_one_route_phrase", "unbound:generation_in_progress"].includes(staleRealPage.reason)) {
  fail(`Real stale DeepSeek page was accepted as Stage1 answer: ${staleRealPage.accepted ? "accepted" : staleRealPage.reason}`);
}

const busyInstantOffer = observeRealPage("DEEPSEEK_STUCK/5");
if (busyInstantOffer.observationName !== "provider_busy_instant_available" || busyInstantOffer.bound) {
  fail(`DeepSeek busy instant-offer fixture was not classified as provider capacity: ${busyInstantOffer.observationName}`);
}

const rateLimitTooFrequent = observeRealPage("DEEPSEEK_STUCK/6");
if (rateLimitTooFrequent.observationName !== "provider_rate_limited_too_frequent" || rateLimitTooFrequent.bound) {
  fail(`DeepSeek too-frequent fixture was not classified as provider rate-limit: ${rateLimitTooFrequent.observationName}`);
}

console.log(JSON.stringify({
  smoke: "deepseek_stage_fixture_contracts",
  productFixtureRoot,
  savedFixtureRoot,
  stage0Accepted: stage0.accepted,
  stage1Route: stage1.accepted ? stage1.value.route : null,
  stage2FixedAccepted: stage2Fixed.accepted,
  stage2ChoiceKey: stage2Choice.accepted ? stage2Choice.selectedResumeKey : null,
  stage3Accepted: stage3.accepted,
  completedCompactRoute: completedCompactRealPage.accepted ? completedCompactRealPage.value.route : null,
  staleRealPageReason: staleRealPage.accepted ? "accepted" : staleRealPage.reason,
  busyInstantOffer: busyInstantOffer.observationName,
  rateLimitTooFrequent: rateLimitTooFrequent.observationName,
}, null, 2));

function readAnswer(fileName: string): string {
  const path = resolve(productFixtureRoot, fileName);
  if (!existsSync(path)) fail(`DeepSeek answer fixture missing: ${path}`);
  return readFileSync(path, "utf8");
}

function parseRealPageStage1Answer(relativePath: string, options: { allowUnbound?: boolean } = {}) {
  const path = savedFixtureHtmlPath(relativePath);
  if (!existsSync(path)) fail(`DeepSeek saved HTML fixture missing: ${path}`);
  const { document } = parseHTML(readFileSync(path, "utf8"));
  const { observation, boundAnswer } = readDeepSeekPageObservation(document, command());
  if (!boundAnswer && options.allowUnbound) return { accepted: false as const, reason: `unbound:${observation.observationName}` };
  if (!boundAnswer) fail(`DeepSeek saved HTML fixture did not bind answer: ${observation.observationName}`);
  return parseStage1RouteFitCapsule(boundAnswer.text);
}

function observeRealPage(relativePath: string) {
  const path = savedFixtureHtmlPath(relativePath);
  if (!existsSync(path)) fail(`DeepSeek saved HTML fixture missing: ${path}`);
  const { document } = parseHTML(readFileSync(path, "utf8"));
  const { observation, boundAnswer } = readDeepSeekPageObservation(document, command());
  return { observationName: observation.observationName, diagnostics: observation.diagnostics, bound: Boolean(boundAnswer) };
}

function savedFixtureHtmlPath(relativePath: string): string {
  const path = resolve(savedFixtureRoot, relativePath);
  if (!existsSync(path)) return path;
  if (!isDirectory(path)) return path;
  const htmlFile = readdirSync(path).find((name) => name.endsWith(".html") || name.endsWith(".htm"));
  return htmlFile ? resolve(path, htmlFile) : path;
}

function isDirectory(path: string): boolean {
  return statSync(path).isDirectory();
}

function command(): DeepSeekRunStageCommand {
  return {
    commandId: "deepseek.submit_prompt",
    operationId: "op_deepseek_stage_fixture_contracts",
    sessionId: "session_deepseek_stage_fixture_contracts",
    correlationId: "corr_deepseek_stage_fixture_contracts",
    aiTaskId: "ai_deepseek_stage_fixture_contracts",
    stage: "stage1_route_fit_capsule",
    promptText: "prompt",
    promptHash: "prompt_hash",
    timeoutMs: 300000,
    attemptNumber: 1,
    preSubmitAssistantCount: 0,
  };
}

function fail(message: string): never {
  throw new Error(message);
}
