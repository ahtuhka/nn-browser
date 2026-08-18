import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { runDeepSeekContentBridgeJob } from "./runDeepSeekPageAgentJob";
import { DEEPSEEK_COMMAND_IDS } from "../../adapters/deepseek/contracts/deepseekCommandIds";
import type { BridgeJobEnvelope } from "../../runtime/contracts/BridgeJobEnvelope";
import type { DeepSeekPrepareFreshChatCommand, DeepSeekRunStageCommand } from "../../adapters/deepseek/contracts/deepseekCommands";
import type { BoundStableAnswer, DeepSeekFreshChatSetupObservation } from "../../adapters/deepseek/contracts/deepseekObservations";

describe("deepseek content script bridge", () => {
  it("honors cancellation delivered through the bridge envelope", async () => {
    const { document } = parseHTML("<main></main>");
    const command: DeepSeekPrepareFreshChatCommand = {
      commandId: DEEPSEEK_COMMAND_IDS.createFreshChat,
      operationId: "op_deepseek_cancelled",
      sessionId: "session_deepseek_cancelled",
      correlationId: "corr_deepseek_cancelled",
      aiTaskId: "ai_deepseek_cancelled",
      settings: { deepThinkEnabled: false, searchEnabled: false, responseMode: "instant" },
      timeoutMs: 120000,
    };
    const job = envelope(command);
    job.cancellation.cancelledAt = "2026-01-01T00:00:01.000Z";
    job.cancellation.cancellationReason = "page_agent_timeout";

    const result = await runDeepSeekContentBridgeJob(job, document);

    expect(result).toMatchObject({ status: "cancelled", diagnostics: { failureReason: "user_control_cancelled_bridge_job" } });
  });

  it("verifies a saved fresh chat fixture through the bridge job handler", async () => {
    const { document } = parseHTML(readFixtureHtml("deepseek_fresh_chat_deepthink_off_search_off_instant"));
    const command: DeepSeekPrepareFreshChatCommand = {
      commandId: DEEPSEEK_COMMAND_IDS.createFreshChat,
      operationId: "op_deepseek_fresh_fixture",
      sessionId: "session_deepseek_fresh_fixture",
      correlationId: "corr_deepseek_fresh_fixture",
      aiTaskId: "ai_deepseek_fresh_fixture",
      settings: { deepThinkEnabled: false, searchEnabled: false, responseMode: "instant" },
      timeoutMs: 120000,
    };

    const result = await runDeepSeekContentBridgeJob(envelope(command), document, { pollIntervalMs: 5, freshChatTimeoutMs: 50 });

    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as DeepSeekFreshChatSetupObservation;
    expect(observation.observationName).toBe("fresh_chat_settings_verified");
    expect(observation.observedSettings).toEqual(command.settings);
  });

  it("fails closed when DeepSeek settings controls are not exposed", async () => {
    const { document } = parseHTML(`
      <main>
        <textarea placeholder="Message DeepSeek" name="search"></textarea>
      </main>
    `);
    const command: DeepSeekPrepareFreshChatCommand = {
      commandId: DEEPSEEK_COMMAND_IDS.createFreshChat,
      operationId: "op_deepseek_controls_absent",
      sessionId: "session_deepseek_controls_absent",
      correlationId: "corr_deepseek_controls_absent",
      aiTaskId: "ai_deepseek_controls_absent",
      settings: { deepThinkEnabled: false, searchEnabled: false, responseMode: "instant" },
      timeoutMs: 120000,
    };

    const result = await runDeepSeekContentBridgeJob(envelope(command), document, { pollIntervalMs: 5, freshChatTimeoutMs: 50 });

    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("local_blocker");
    expect(result.adapterCommandResult).toMatchObject({
      reason: "provider_settings_unverified",
      diagnostics: { notes: expect.arrayContaining([
      "fresh_chat_already_ready",
      "response_mode_control_missing",
      "deepthink_control_missing",
      "search_control_missing",
      "response_mode_unverified",
      "deepthink_unverified",
      "search_unverified",
      ]) },
    });
  });

  it("applies exposed DeepSeek settings before verification", async () => {
    const { document } = parseHTML(`
      <main>
        <div data-model-type="default" role="radio" aria-checked="true">Instant</div>
        <div data-model-type="expert" role="radio" aria-checked="false">Expert</div>
        <div aria-pressed="false">DeepThink</div>
        <div aria-pressed="true">Search</div>
        <textarea placeholder="Message DeepSeek" name="search"></textarea>
      </main>
    `);
    const instant = document.querySelector('[data-model-type="default"]');
    const expert = document.querySelector('[data-model-type="expert"]');
    expert?.addEventListener("click", () => {
      instant?.setAttribute("aria-checked", "false");
      expert.setAttribute("aria-checked", "true");
    });
    for (const toggle of Array.from(document.querySelectorAll<HTMLElement>("[aria-pressed]"))) {
      toggle.addEventListener("click", () => toggle.setAttribute("aria-pressed", toggle.getAttribute("aria-pressed") === "true" ? "false" : "true"));
    }
    const command: DeepSeekPrepareFreshChatCommand = {
      commandId: DEEPSEEK_COMMAND_IDS.createFreshChat,
      operationId: "op_deepseek_apply_settings",
      sessionId: "session_deepseek_apply_settings",
      correlationId: "corr_deepseek_apply_settings",
      aiTaskId: "ai_deepseek_apply_settings",
      settings: { deepThinkEnabled: true, searchEnabled: false, responseMode: "expert" },
      timeoutMs: 120000,
    };

    const result = await runDeepSeekContentBridgeJob(envelope(command), document, { pollIntervalMs: 5, freshChatTimeoutMs: 100 });

    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as DeepSeekFreshChatSetupObservation;
    expect(observation.observedSettings).toEqual(command.settings);
    expect(result.adapterCommandResult.diagnostics.notes).toEqual(expect.arrayContaining([
      "response_mode_clicked_expert",
      "deepthink_clicked_on",
      "search_clicked_off",
    ]));
  });

  it("accepts expert mode without a Search toggle when search is disabled", async () => {
    const { document } = parseHTML(`
      <main>
        <div data-model-type="default" role="radio" aria-checked="false">Instant</div>
        <div data-model-type="expert" role="radio" aria-checked="true">Expert</div>
        <div aria-pressed="true">DeepThink</div>
        <textarea placeholder="Message DeepSeek" name="search"></textarea>
      </main>
    `);
    const command: DeepSeekPrepareFreshChatCommand = {
      commandId: DEEPSEEK_COMMAND_IDS.createFreshChat,
      operationId: "op_deepseek_expert_without_search",
      sessionId: "session_deepseek_expert_without_search",
      correlationId: "corr_deepseek_expert_without_search",
      aiTaskId: "ai_deepseek_expert_without_search",
      settings: { deepThinkEnabled: true, searchEnabled: false, responseMode: "expert" },
      timeoutMs: 120000,
    };

    const result = await runDeepSeekContentBridgeJob(envelope(command), document, { pollIntervalMs: 5, freshChatTimeoutMs: 50 });

    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as DeepSeekFreshChatSetupObservation;
    expect(observation.observedSettings).toEqual(command.settings);
    expect(result.adapterCommandResult.diagnostics.notes).toContain("search_not_applicable_in_expert");
  });

  it("still fails closed when an exposed DeepSeek setting visibly mismatches the requested setting", async () => {
    const { document } = parseHTML(`
      <main>
        <div data-model-type="default" role="radio" aria-checked="true">Instant</div>
        <div role="button" aria-pressed="true">DeepThink</div>
        <div role="button" aria-pressed="false">Search</div>
        <textarea placeholder="Message DeepSeek" name="search"></textarea>
      </main>
    `);
    const command: DeepSeekPrepareFreshChatCommand = {
      commandId: DEEPSEEK_COMMAND_IDS.createFreshChat,
      operationId: "op_deepseek_visible_mismatch",
      sessionId: "session_deepseek_visible_mismatch",
      correlationId: "corr_deepseek_visible_mismatch",
      aiTaskId: "ai_deepseek_visible_mismatch",
      settings: { deepThinkEnabled: false, searchEnabled: false, responseMode: "instant" },
      timeoutMs: 120000,
    };

    const result = await runDeepSeekContentBridgeJob(envelope(command), document, { pollIntervalMs: 5, freshChatTimeoutMs: 50 });

    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("local_blocker");
    expect(result.adapterCommandResult).toMatchObject({
      reason: "provider_settings_unverified",
      diagnostics: { notes: expect.arrayContaining(["fresh_chat_already_ready", "deepthink_mismatch"]) },
    });
  });

  it("resets an existing DeepSeek conversation before verifying a fresh chat", async () => {
    const { document } = parseHTML(`
      <main>
        <div role="button" id="new-chat">New chat</div>
        <div data-model-type="default" role="radio" aria-checked="true">Instant</div>
        <div role="button" aria-pressed="false">DeepThink</div>
        <div role="button" aria-pressed="false">Search</div>
        <section id="answers">
          <div class="ds-markdown">Pre-submit answer from another vacancy.</div>
        </section>
        <textarea placeholder="Message DeepSeek" name="search"></textarea>
      </main>
    `);
    document.querySelector("#new-chat")?.addEventListener("click", () => {
      document.querySelector("#answers")?.replaceChildren();
    });
    const command: DeepSeekPrepareFreshChatCommand = {
      commandId: DEEPSEEK_COMMAND_IDS.resetWithFreshChat,
      operationId: "op_deepseek_reset_existing",
      sessionId: "session_deepseek_reset_existing",
      correlationId: "corr_deepseek_reset_existing",
      aiTaskId: "ai_deepseek_reset_existing",
      settings: { deepThinkEnabled: false, searchEnabled: false, responseMode: "instant" },
      timeoutMs: 120000,
    };

    const result = await runDeepSeekContentBridgeJob(envelope(command), document, { pollIntervalMs: 5, freshChatTimeoutMs: 100 });

    expect(document.querySelectorAll(".ds-markdown")).toHaveLength(0);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    expect(result.adapterCommandResult?.diagnostics.notes).toContain("new_chat_clicked");
    expect(result.adapterCommandResult?.diagnostics.commandId).toBe(DEEPSEEK_COMMAND_IDS.resetWithFreshChat);
  });

  it("inserts a prompt, clicks scoped send, and waits for a stable post-click assistant answer", async () => {
    const { document } = parseHTML(`
      <main>
        <div>
          <div>
            <textarea placeholder="Message DeepSeek" name="search"></textarea>
          </div>
          <div role="button" aria-disabled="false" tabindex="0" id="send"></div>
        </div>
        <section id="answers">
          <div data-message-author-role="assistant">Pre-submit answer before this prompt</div>
        </section>
      </main>
    `);
    document.querySelector("#send")?.addEventListener("click", () => {
      const answer = document.createElement("div");
      answer.setAttribute("data-message-author-role", "assistant");
      answer.textContent = "ROUTE_GOOD\nFIT_CAPSULE_START\nROLE: partial";
      document.querySelector("#answers")?.append(answer);
      setTimeout(() => {
        answer.textContent = `ROUTE_GOOD
FIT_CAPSULE_START
ROLE: Sales automation role.
MATCH: Candidate matches sales automation.
MISMATCH: No major mismatch is visible.
FIT_CAPSULE_END`;
      }, 20);
    });
    const command: DeepSeekRunStageCommand = {
      commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
      operationId: "op_deepseek_lifecycle_synthetic",
      sessionId: "session_deepseek_lifecycle_synthetic",
      correlationId: "corr_deepseek_lifecycle_synthetic",
      aiTaskId: "ai_deepseek_lifecycle_synthetic",
      stage: "stage1_route_fit_capsule",
      promptText: "Classify this vacancy.",
      promptHash: "prompt_hash_lifecycle_synthetic",
      timeoutMs: 500,
      attemptNumber: 1,
      preSubmitAssistantCount: 1,
    };

    const result = await runDeepSeekContentBridgeJob(envelope(command), document, { answerStableMs: 20, pollIntervalMs: 5 });

    expect((document.querySelector("textarea") as HTMLTextAreaElement | null)?.value).toBe(command.promptText);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as BoundStableAnswer;
    expect(observation.text).toContain("FIT_CAPSULE_END");
    expect(observation.bindingEvidence.assistantAnswerIndex).toBe(2);
    expect(observation.bindingEvidence.preSubmitAssistantCount).toBe(1);
  });
});

function envelope<TCommand extends DeepSeekPrepareFreshChatCommand | DeepSeekRunStageCommand>(
  command: TCommand,
): BridgeJobEnvelope<TCommand> {
  return {
    bridgeJobId: `bridge_${command.operationId}`,
    sessionId: command.sessionId,
    correlationId: command.correlationId,
    commandId: command.commandId,
    tabId: 2,
    executionWorld: "isolated",
    frameMetadata: { tabId: 2, executionWorld: "isolated" },
    timeoutMs: command.timeoutMs,
    cancellation: { cancellationKey: command.operationId },
    attempt: "attemptNumber" in command ? command.attemptNumber : 1,
    diagnostics: { target: "deepseek" },
    payload: command,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

function readFixtureHtml(folderName: string): string {
  const folder = resolve(process.cwd(), "..", "fixtures", folderName);
  if (!existsSync(folder)) throw new Error(`fixture folder missing: ${folder}`);
  const htmlFile = readdirSync(folder).find((name) => name.endsWith(".html") || name.endsWith(".htm"));
  if (!htmlFile) throw new Error(`fixture html missing: ${folder}`);
  return readFileSync(resolve(folder, htmlFile), "utf8");
}
