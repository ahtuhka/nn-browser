import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { parseHTML } from "linkedom";
import { DeepSeekAdapter } from "../../adapters/deepseek/adapter/DeepSeekAdapter";
import { DEEPSEEK_COMMAND_IDS } from "../../adapters/deepseek/contracts/deepseekCommandIds";
import { stableHash } from "../../prompts/stableHash";
import type { DeepSeekSettings } from "../../domain/settings/DeepSeekSettings";
import { providerHealthStatusForDeepSeekAdapterFailure } from "../../adapters/deepseek/contracts/deepSeekProviderInterruptionPolicy";

describe("DeepSeek adapter diagnostics", () => {
  it("returns typed prompt, binding, settings, and stability diagnostics without raw transcript text", async () => {
    const { document } = parseHTML(`
      <html>
        <head><title>DeepSeek test chat</title></head>
        <body>
          <main id="chat"></main>
          <section>
            <div>
              <textarea placeholder="Message DeepSeek"></textarea>
              <button type="submit" aria-label="Send"></button>
            </div>
          </section>
        </body>
      </html>
    `);
    const answer = "ROUTE_GOOD\nFIT_CAPSULE_START\nshort: strong fit\nFIT_CAPSULE_END";
    document.querySelector("button")?.addEventListener("click", () => {
      const node = document.createElement("div");
      node.setAttribute("data-message-author-role", "assistant");
      node.className = "ds-assistant-message-main-content";
      node.textContent = answer;
      document.querySelector("#chat")?.appendChild(node);
    });
    const settings: DeepSeekSettings = { responseMode: "expert", deepThinkEnabled: true, searchEnabled: false };
    const adapter = new DeepSeekAdapter(() => document, { answerStableMs: 0, pollIntervalMs: 1 });
    const promptText = "Please evaluate this vacancy.";

    const result = await adapter.runStage({
      commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
      operationId: "op_diag_stage1",
      sessionId: "session_diag",
      correlationId: "corr_diag",
      aiTaskId: "ai_diag_stage1",
      stage: "stage1_route_fit_capsule",
      promptText,
      promptHash: stableHash(promptText),
      settings,
      timeoutMs: 1000,
      attemptNumber: 2,
      preSubmitAssistantCount: 0,
    });

    expect(result.kind).toBe("success");
    if (result.kind !== "success") return;

    expect(result.diagnostics.deepSeek).toMatchObject({
      aiTaskId: "ai_diag_stage1",
      stage: "stage1_route_fit_capsule",
      purpose: "stage1_route_fit_capsule",
      providerTitle: "DeepSeek test chat",
      configuredSettings: settings,
      promptHash: stableHash(promptText),
      promptLength: promptText.length,
      submittedPromptHash: stableHash(promptText),
      promptInsertedExact: true,
      submitControlState: "enabled",
      preSubmitAssistantCount: 0,
      postSubmitAssistantIndex: 1,
      postSubmitAssistantHash: stableHash(answer),
      answerSourceMode: "assistant_main_final",
      finalAnswerPresent: true,
    });
    expect(result.diagnostics.deepSeek?.stabilityPollCount).toBeGreaterThanOrEqual(1);
    expect(result.diagnostics.deepSeek?.composerPreSubmitHash).toBe(stableHash(promptText));
    expect(JSON.stringify(result.diagnostics.deepSeek)).not.toContain(promptText);
    expect(JSON.stringify(result.diagnostics.deepSeek)).not.toContain(answer);
  });

  it("never accepts a stale answer without inserting and submitting the current prompt", async () => {
    const { document } = parseHTML(`
      <html><body>
        <main id="chat">
          <div data-message-author-role="assistant" class="ds-assistant-message-main-content">
            ROUTE_BAD
            FIT_CAPSULE_START
            ROLE: stale first vacancy
            MATCH: stale match
            MISMATCH: stale mismatch
            FIT_CAPSULE_END
          </div>
        </main>
        <section><div>
          <textarea placeholder="Message DeepSeek"></textarea>
          <button type="submit" aria-label="Send"></button>
        </div></section>
      </body></html>
    `);
    const send = document.querySelector("button")!;
    let submitted = false;
    send.addEventListener("click", () => {
      submitted = true;
      document.querySelector("#chat")!.insertAdjacentHTML("beforeend", `
        <div data-message-author-role="assistant" class="ds-assistant-message-main-content">
          ROUTE_GOOD
          FIT_CAPSULE_START
          ROLE: current vacancy
          MATCH: current match
          MISMATCH: none
          FIT_CAPSULE_END
        </div>`);
    });
    const promptText = "Evaluate the current vacancy, not the previous one.";
    const adapter = new DeepSeekAdapter(() => document, { answerStableMs: 0, pollIntervalMs: 1 });

    const result = await adapter.runStage({
      commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
      operationId: "op_reject_stale",
      sessionId: "session_reject_stale",
      correlationId: "corr_reject_stale",
      aiTaskId: "ai_reject_stale",
      stage: "stage1_route_fit_capsule",
      promptText,
      promptHash: stableHash(promptText),
      timeoutMs: 1000,
      attemptNumber: 1,
      preSubmitAssistantCount: 0,
    });

    expect(submitted).toBe(true);
    expect(result).toMatchObject({
      kind: "success",
      observation: {
        answerHash: stableHash("ROUTE_GOOD\nFIT_CAPSULE_START\nROLE: current vacancy\nMATCH: current match\nMISMATCH: none\nFIT_CAPSULE_END"),
      },
      diagnostics: {
        deepSeek: { promptInsertedExact: true, submitControlState: "enabled" },
      },
    });
    if (result.kind === "success") expect(result.diagnostics.evidenceRefs).toEqual(expect.arrayContaining([expect.stringMatching(/^deepseek_prompt_submitted:/)]));
  });

  it("does not bind a mutated stale answer when Send was a no-op", async () => {
    const { document } = parseHTML(`
      <html><body>
        <main><div id="old" data-message-author-role="assistant" class="ds-assistant-message-main-content">old answer</div></main>
        <section><div><textarea placeholder="Message DeepSeek"></textarea><button type="submit" aria-label="Send"></button></div></section>
      </body></html>
    `);
    document.querySelector("button")?.addEventListener("click", () => {
      document.querySelector("#old")!.textContent = "hydrated but still old answer";
    });
    const promptText = "Evaluate a different vacancy.";
    const adapter = new DeepSeekAdapter(() => document, { answerStableMs: 0, pollIntervalMs: 1 });

    const result = await adapter.runStage({
      commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
      operationId: "op_noop_send",
      sessionId: "session_noop_send",
      correlationId: "corr_noop_send",
      aiTaskId: "ai_noop_send",
      stage: "stage1_route_fit_capsule",
      promptText,
      promptHash: stableHash(promptText),
      timeoutMs: 20,
      attemptNumber: 1,
      preSubmitAssistantCount: 0,
    });

    expect(result).toMatchObject({ kind: "timeout", operation: "send_not_observed" });
    if (result.kind === "timeout") expect(providerHealthStatusForDeepSeekAdapterFailure(result, result.operation)).toBe("provider_unavailable");
  });

  it("waits through a briefly cold composer instead of killing the session", async () => {
    vi.useFakeTimers();
    try {
      const { document } = parseHTML(`
        <html><body>
          <main id="chat"></main>
          <section><div>
            <textarea placeholder="Message DeepSeek"></textarea>
            <button type="submit" aria-label="Send" aria-disabled="true"></button>
          </div></section>
        </body></html>
      `);
      const send = document.querySelector("button")!;
      send.addEventListener("click", () => {
        const answer = document.createElement("div");
        answer.setAttribute("data-message-author-role", "assistant");
        answer.className = "ds-assistant-message-main-content";
        answer.textContent = "ROUTE_GOOD\nFIT_CAPSULE_START\nready after restore\nFIT_CAPSULE_END";
        document.querySelector("#chat")?.appendChild(answer);
      });
      const adapter = new DeepSeekAdapter(() => document, { answerStableMs: 0, pollIntervalMs: 1 });
      const promptText = "Evaluate after renderer restore.";
      const resultPromise = adapter.runStage({
        commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
        operationId: "op_delayed_send",
        sessionId: "session_delayed_send",
        correlationId: "corr_delayed_send",
        aiTaskId: "ai_delayed_send",
        stage: "stage1_route_fit_capsule",
        promptText,
        promptHash: stableHash(promptText),
        timeoutMs: 10_000,
        attemptNumber: 1,
      });

      await vi.advanceTimersByTimeAsync(3_500);
      send.removeAttribute("aria-disabled");
      await vi.advanceTimersByTimeAsync(100);

      await expect(resultPromise).resolves.toMatchObject({ kind: "success" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps rate-limit provider blocker evidence in typed diagnostics", async () => {
    const { document } = parseHTML(`
      <html>
        <head><title>DeepSeek busy</title></head>
        <body>
          <main>Messages too frequent. Try again later.</main>
          <textarea placeholder="Message DeepSeek"></textarea>
        </body>
      </html>
    `);
    const settings: DeepSeekSettings = { responseMode: "expert", deepThinkEnabled: true, searchEnabled: false };
    const adapter = new DeepSeekAdapter(() => document, { answerStableMs: 0, pollIntervalMs: 1 });

    const result = await adapter.runStage({
      commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
      operationId: "op_diag_rate_limit",
      sessionId: "session_diag",
      correlationId: "corr_diag",
      aiTaskId: "ai_diag_rate_limit",
      stage: "stage1_route_fit_capsule",
      promptText: "Evaluate vacancy",
      promptHash: stableHash("Evaluate vacancy"),
      settings,
      timeoutMs: 1000,
      attemptNumber: 1,
    });

    expect(result).toMatchObject({
      kind: "retryable_infrastructure_error",
      reason: "provider_rate_limited_too_frequent",
      diagnostics: {
        deepSeek: {
          aiTaskId: "ai_diag_rate_limit",
          stage: "stage1_route_fit_capsule",
          configuredSettings: settings,
          finalAnswerPresent: false,
        },
      },
    });
    if (result.kind !== "retryable_infrastructure_error") return;
    expect(result.diagnostics.deepSeek?.blockerEvidence).toContain("deepseek_text:Messages too frequent. Try again later.");
  });

  it("treats a lost-chat fixture during resume as a provider/runtime loss instead of waiting forever", async () => {
    const { document } = parseHTML(readFixtureHtml("deepseek_chat_lost_page_unusable_or_navigated_away"));
    const settings: DeepSeekSettings = { responseMode: "expert", deepThinkEnabled: true, searchEnabled: false };
    const adapter = new DeepSeekAdapter(() => document, { answerStableMs: 0, pollIntervalMs: 1 });

    const result = await adapter.runStage({
      commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
      operationId: "op_diag_lost_chat",
      sessionId: "session_diag",
      correlationId: "corr_diag",
      aiTaskId: "ai_diag_lost_chat",
      stage: "stage2_response_plan",
      promptText: "Continue the stage.",
      promptHash: stableHash("Continue the stage."),
      settings,
      timeoutMs: 1000,
      attemptNumber: 1,
      preSubmitAssistantCount: 1,
      preSubmitLatestAssistantHash: stableHash("previous answer"),
      resumeWaitingOnly: true,
    });

    expect(result).toMatchObject({
      kind: "provider_or_runtime_error",
      reason: "deepseek_document_unavailable",
      diagnostics: {
        deepSeek: {
          aiTaskId: "ai_diag_lost_chat",
          stage: "stage2_response_plan",
          resumeWaitingOnly: true,
          submitControlState: "disabled",
          finalAnswerPresent: false,
        },
      },
    });
    if (result.kind !== "provider_or_runtime_error") return;
    expect(result.diagnostics.notes).toContain("chat_lost_or_unusable");
    expect(result.diagnostics.evidenceRefs).toContain("deepseek_state:chat_lost_or_unusable");
  });

  it("ignores a hidden stale Stop control when a completed answer is available", async () => {
    const { document } = parseHTML(`
      <html><body>
        <main id="chat"></main>
        <button aria-label="Stop generating" style="display:none"></button>
        <textarea placeholder="Message DeepSeek"></textarea>
        <button type="submit" aria-label="Send"></button>
      </body></html>
    `);
    document.querySelector('button[type="submit"]')?.addEventListener("click", () => {
      document.querySelector("#chat")?.insertAdjacentHTML("beforeend", '<div data-message-author-role="assistant" class="ds-assistant-message-main-content">done</div>');
    });
    const adapter = new DeepSeekAdapter(() => document, { answerStableMs: 0, pollIntervalMs: 1 });
    const promptText = "Build the CRM digest.";

    const result = await adapter.runStage({
      commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
      operationId: "op_hidden_stop",
      sessionId: "session_hidden_stop",
      correlationId: "corr_hidden_stop",
      aiTaskId: "ai_hidden_stop",
      stage: "candidate_crm_daily_digest",
      promptText,
      promptHash: stableHash(promptText),
      timeoutMs: 100,
      attemptNumber: 1,
    });

    expect(result.kind).toBe("success");
  });

  it("binds a newly appended answer even when its text matches the previous answer", async () => {
    const { document } = parseHTML(`
      <html><body>
        <main id="chat"><div data-message-author-role="assistant" class="ds-assistant-message-main-content">same answer</div></main>
        <section><div>
          <textarea placeholder="Message DeepSeek"></textarea>
          <button type="submit" aria-label="Send"></button>
        </div></section>
      </body></html>
    `);
    document.querySelector('button[type="submit"]')?.addEventListener("click", () => {
      document.querySelector("#chat")?.insertAdjacentHTML("beforeend", '<div data-message-author-role="assistant" class="ds-assistant-message-main-content">same answer</div>');
    });
    const adapter = new DeepSeekAdapter(() => document, { answerStableMs: 0, pollIntervalMs: 1 });
    const promptText = "Repeat the exact bound answer.";

    const result = await adapter.runStage({
      commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
      operationId: "op_identical_answer",
      sessionId: "session_identical_answer",
      correlationId: "corr_identical_answer",
      aiTaskId: "ai_identical_answer",
      stage: "candidate_crm_daily_digest",
      promptText,
      promptHash: stableHash(promptText),
      timeoutMs: 100,
      attemptNumber: 1,
    });

    expect(result).toMatchObject({
      kind: "success",
      observation: { bindingEvidence: { assistantAnswerIndex: 2, preSubmitAssistantCount: 1 } },
    });
  });

  it("restarts answer stability after the candidate disappears during a rerender", async () => {
    vi.useFakeTimers();
    try {
      const { document } = parseHTML(`
        <html><body>
          <main id="chat"></main>
          <textarea placeholder="Message DeepSeek"></textarea>
          <button type="submit" aria-label="Send"></button>
        </body></html>
      `);
      document.querySelector('button[type="submit"]')?.addEventListener("click", () => {
        const answer = document.createElement("div");
        answer.setAttribute("data-message-author-role", "assistant");
        answer.className = "ds-assistant-message-main-content";
        answer.textContent = "stable answer";
        document.querySelector("#chat")?.appendChild(answer);
        setTimeout(() => answer.remove(), 5);
        setTimeout(() => document.querySelector("#chat")?.appendChild(answer), 10);
      });
      const adapter = new DeepSeekAdapter(() => document, { answerStableMs: 20, pollIntervalMs: 5 });
      const promptText = "Wait for a continuously stable answer.";
      let settled = false;
      const operation = adapter.runStage({
        commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
        operationId: "op_rerender_stability",
        sessionId: "session_rerender_stability",
        correlationId: "corr_rerender_stability",
        aiTaskId: "ai_rerender_stability",
        stage: "candidate_crm_daily_digest",
        promptText,
        promptHash: stableHash(promptText),
        timeoutMs: 100,
        attemptNumber: 1,
      }).then((result) => {
        settled = true;
        return result;
      });

      await vi.advanceTimersByTimeAsync(24);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(20);
      expect((await operation).kind).toBe("success");
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses a two-second default stability window after the provider is idle", async () => {
    vi.useFakeTimers();
    try {
      const { document } = parseHTML(`
        <html><body>
          <main id="chat"></main>
          <textarea placeholder="Message DeepSeek"></textarea>
          <button type="submit" aria-label="Send"></button>
        </body></html>
      `);
      document.querySelector('button[type="submit"]')?.addEventListener("click", () => {
        const answer = document.createElement("div");
        answer.setAttribute("data-message-author-role", "assistant");
        answer.className = "ds-assistant-message-main-content";
        answer.textContent = "bound and complete answer";
        document.querySelector("#chat")?.appendChild(answer);
      });
      const adapter = new DeepSeekAdapter(() => document, { pollIntervalMs: 500 });
      const promptText = "Use the production stability default.";
      let settled = false;
      const operation = adapter.runStage({
        commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
        operationId: "op_default_stability",
        sessionId: "session_default_stability",
        correlationId: "corr_default_stability",
        aiTaskId: "ai_default_stability",
        stage: "candidate_crm_daily_digest",
        promptText,
        promptHash: stableHash(promptText),
        timeoutMs: 10_000,
        attemptNumber: 1,
      }).then((result) => {
        settled = true;
        return result;
      });

      await vi.advanceTimersByTimeAsync(1_999);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect((await operation).kind).toBe("success");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps DOM preparation and answer waiting inside one command deadline", async () => {
    vi.useFakeTimers();
    try {
      const { document } = parseHTML(`
        <html><head><title>DeepSeek deadline</title></head><body>
          <main id="chat"></main>
          <section><div>
            <textarea placeholder="Message DeepSeek"></textarea>
            <button type="submit" aria-label="Send" disabled></button>
          </div></section>
        </body></html>
      `);
      const send = document.querySelector("button");
      setTimeout(() => send?.removeAttribute("disabled"), 600);
      const adapter = new DeepSeekAdapter(() => document, { answerStableMs: 0, pollIntervalMs: 100 });
      const startedAt = Date.now();
      const operation = adapter.runStage({
        commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
        operationId: "op_deadline",
        sessionId: "session_deadline",
        correlationId: "corr_deadline",
        aiTaskId: "ai_deadline",
        stage: "stage1_route_fit_capsule",
        promptText: "Evaluate vacancy",
        promptHash: stableHash("Evaluate vacancy"),
        timeoutMs: 1000,
        attemptNumber: 1,
        preSubmitAssistantCount: 0,
      });

      await vi.advanceTimersByTimeAsync(1000);
      const result = await operation;

      expect(result.kind).toBe("timeout");
      expect(Date.now() - startedAt).toBe(1000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns an exact account suspension cooldown before touching the composer", async () => {
    const { document } = parseHTML(`<main><textarea placeholder="Message DeepSeek"></textarea><p>Due to violation of user policies, your account has been suspended until July 23, 2026 07:19.</p></main>`);
    const result = await new DeepSeekAdapter(() => document).runStage({
      commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
      operationId: "op_suspended",
      sessionId: "session_suspended",
      correlationId: "corr_suspended",
      aiTaskId: "ai_suspended",
      stage: "stage1_route_fit_capsule",
      promptText: "Evaluate vacancy",
      promptHash: stableHash("Evaluate vacancy"),
      timeoutMs: 1000,
      attemptNumber: 1,
      preSubmitAssistantCount: 0,
    });

    expect(result).toMatchObject({ kind: "local_blocker", reason: "account_suspended", retryable: false, retryAt: new Date("July 23, 2026 07:19").toISOString() });
  });
});

function readFixtureHtml(folderName: string): string {
  const folder = resolve(process.cwd(), "..", "fixtures", folderName);
  if (!existsSync(folder)) throw new Error(`fixture folder missing: ${folder}`);
  const htmlFile = readdirSync(folder).find((name) => name.endsWith(".html") || name.endsWith(".htm"));
  if (!htmlFile) throw new Error(`fixture html missing: ${folder}`);
  return readFileSync(resolve(folder, htmlFile), "utf8");
}
