import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseHTML } from "linkedom";
import { countDeepSeekAssistantAnswers, readDeepSeekPageObservation } from "../../adapters/deepseek/page-recognition/readDeepSeekPage";
import type { DeepSeekRunStageCommand } from "../../adapters/deepseek/contracts/deepseekCommands";
import { parseStage1RouteFitCapsule } from "../../prompts/parsers/stage1RouteFitCapsuleParser";
import { parseStage3CoverLetter } from "../../prompts/parsers/stage3CoverLetterParser";
import { parseCandidateCrmCompanyResearch } from "../../prompts/parsers/candidateCrmCompanyResearchParser";
import { stableHash } from "../../prompts/stableHash";
import { deepSeekAssistantMainHtml } from "../../testing/providerDomTestFixtures";
import { parseCompanionFinalSessionReport } from "../companion/parseCompanionReport";

describe("DeepSeek page answer binding", () => {
  it("does not bind an incomplete fit-contract compiler answer", () => {
    const { document } = parseHTML(`
      <main><div data-message-author-role="assistant" class="ds-assistant-message-main-content">
        <p>FIT_CONTRACT_START</p>
        <p>CHECK: role_feasible | SOFT | Роль | Подходит кандидату</p>
      </div></main>
    `);
    const result = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 0,
      stage: "contract_compile_from_profile",
    }));
    expect(result.observation.diagnostics).toContain("stage_output_incomplete");
    expect(result.boundAnswer).toBeUndefined();
  });

  it("does not bind an assistant answer that was already present before prompt submit", () => {
    const { document } = parseHTML(`<main><div data-message-author-role="assistant">Pre-submit answer</div></main>`);

    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 1,
      stage: "stage2_response_plan",
    }));

    expect(observation.observationName).toBe("answer_unbound");
    expect(observation.diagnostics).toContain("answer_not_after_prompt");
    expect(boundAnswer).toBeUndefined();
  });

  it("does not treat an old busy answer as the current provider state when the composer is ready", () => {
    const { document } = parseHTML(`
      <main>
        <div data-message-author-role="assistant">Server is busy. Try again later, or use Instant Mode.</div>
        <textarea placeholder="Message DeepSeek"></textarea>
        <button type="submit">Send</button>
      </main>
    `);

    const { observation, boundAnswer } = readDeepSeekPageObservation(document);

    expect(observation.observationName).toBe("answer_unbound");
    expect(observation.diagnostics).not.toContain("provider_busy_instant_available");
    expect(observation.diagnostics).not.toContain("instant_mode_offered");
    expect(boundAnswer).toBeUndefined();
  });

  it("does not treat a stale busy answer as the current response to a new prompt", () => {
    const { document } = parseHTML(`
      <main>
        <div data-message-author-role="assistant">Server is busy. Try again later, or use Instant Mode.</div>
        <textarea placeholder="Message DeepSeek"></textarea>
        <button type="submit">Send</button>
      </main>
    `);

    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 1,
      stage: "stage2_response_plan",
    }));

    expect(observation.observationName).toBe("answer_unbound");
    expect(observation.diagnostics).toContain("answer_not_after_prompt");
    expect(observation.diagnostics).not.toContain("provider_busy_instant_available");
    expect(boundAnswer).toBeUndefined();
  });

  it("binds a completed current Stage 3 answer even when the page still contains a provider-busy banner", () => {
    const { document } = parseHTML(`
      <main>
        <div data-message-author-role="assistant">Server is busy. Try again later, or use Instant Mode.</div>
        <div data-message-author-role="assistant" class="ds-assistant-message-main-content">
          <p>COVER_LETTER_START</p>
          <p>Здравствуйте, готов обсудить роль.</p>
          <p>COVER_LETTER_FINISH</p>
        </div>
      </main>
    `);

    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 1,
      stage: "stage3_cover_letter",
    }));

    expect(observation.observationName).toBe("bound_stable_answer");
    expect(observation.diagnostics).not.toContain("provider_busy_instant_available");
    expect(parseStage3CoverLetter(boundAnswer?.text ?? "")).toEqual({
      accepted: true,
      coverLetterText: "Здравствуйте, готов обсудить роль.",
    });
  });

  it("binds the latest assistant answer when it appears after the pre-submit count", () => {
    const { document } = parseHTML(`<main><div data-message-author-role="assistant">Pre-submit answer</div><div data-message-author-role="assistant">New answer</div></main>`);

    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 1,
      stage: "stage2_response_plan",
    }));

    expect(observation.observationName).toBe("bound_stable_answer");
    expect(boundAnswer).toMatchObject({
      text: "New answer",
      bindingEvidence: { assistantAnswerIndex: 2, preSubmitAssistantCount: 1 },
    });
  });

  it("preserves paragraph breaks in a bound Stage 3 cover letter", () => {
    const { document } = parseHTML(`
      <main>
        <div data-message-author-role="assistant" class="ds-assistant-message-main-content">
          <p>COVER_LETTER_START</p>
          <p>Здравствуйте.</p>
          <p>Вижу хорошее совпадение с задачами вакансии.</p>
          <p>Буду рад обсудить детали.</p>
          <p>COVER_LETTER_FINISH</p>
        </div>
      </main>
    `);

    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 0,
      stage: "stage3_cover_letter",
    }));

    expect(observation.observationName).toBe("bound_stable_answer");
    const parsed = parseStage3CoverLetter(boundAnswer?.text ?? "");
    expect(parsed).toEqual({
      accepted: true,
      coverLetterText: "Здравствуйте.\n\nВижу хорошее совпадение с задачами вакансии.\n\nБуду рад обсудить детали.",
    });
  });

  it("keeps rendered DeepSeek citation widgets inside JSON strings parseable", () => {
    const companyId = "hh-1:company:70";
    const inputHash = "sha256:packet";
    const { document } = parseHTML(`
      <main>
        <div data-message-author-role="assistant" class="ds-assistant-message-main-content"><pre><code>{
          "schemaVersion": 1,
          "analysisKind": "candidate_crm_company_research",
          "companyId": "${companyId}",
          "inputHash": "${inputHash}",
          "headline": "Проверяемый факт",
          "summary": ["Публичный факт<div class="ds-citation">-</div> подтверждён."],
          "strengths": [],
          "risks": [],
          "interviewQuestions": [],
          "sources": []
        }</code></pre></div>
      </main>
    `);

    const { boundAnswer } = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 0,
      stage: "candidate_crm_company_research",
    }));

    expect(parseCandidateCrmCompanyResearch(boundAnswer?.text ?? "", companyId, inputHash)).toMatchObject({
      headline: "Проверяемый факт",
      summary: ["Публичный факт подтверждён."],
    });
  });

  it("binds a new latest final answer when DeepSeek virtualized history keeps the visible answer count unchanged", () => {
    const { document } = parseHTML(deepSeekAssistantMainHtml("New answer"));

    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 1,
      preSubmitLatestAssistantHash: stableHash("Pre-submit answer"),
      stage: "stage2_response_plan",
    }));

    expect(observation.observationName).toBe("bound_stable_answer");
    expect(observation.diagnostics).toContain("assistant_count_not_increased_latest_hash_changed");
    expect(boundAnswer).toMatchObject({
      text: "New answer",
      bindingEvidence: { assistantAnswerIndex: 1, preSubmitAssistantCount: 1, preSubmitLatestAssistantHash: stableHash("Pre-submit answer") },
    });
  });

  it("keeps saved in-progress DeepSeek fixtures unbound while thinking or streaming is unfinished", () => {
    const cases = [
      { fixture: "deepseek_after_submit_generation_started", preSubmitAssistantCount: 0 },
      { fixture: "deepseek_deepthink_reasoning_in_progress", preSubmitAssistantCount: 0 },
      { fixture: "deepseek_final_reply_streaming_incomplete", preSubmitAssistantCount: 1 },
    ];

    for (const item of cases) {
      const { document } = parseHTML(readFixtureHtml(item.fixture));
      const { observation, boundAnswer } = readDeepSeekPageObservation(document, command({
        preSubmitAssistantCount: item.preSubmitAssistantCount,
        stage: "stage1_route_fit_capsule",
      }));

      expect({ fixture: item.fixture, observationName: observation.observationName, diagnostics: observation.diagnostics }).toMatchObject({
        fixture: item.fixture,
        observationName: "generation_in_progress",
      });
      expect(boundAnswer).toBeUndefined();
    }
  });

  it("binds a saved completed DeepSeek answer fixture when the latest answer is after the submit baseline", () => {
    const { document } = parseHTML(readFixtureHtml("deepseek_complete_stable_latest_answer"));

    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 0,
      stage: "stage1_route_fit_capsule",
    }));

    expect(observation.observationName).toBe("bound_stable_answer");
    expect(boundAnswer?.text).toContain("FIT_CAPSULE_END");
    expect(boundAnswer?.bindingEvidence).toMatchObject({ assistantAnswerIndex: 1, preSubmitAssistantCount: 0 });
    const parsed = parseStage1RouteFitCapsule(boundAnswer?.text ?? "");
    expect(parsed.accepted).toBe(true);
    if (!parsed.accepted) return;
    expect(parsed.value.fitCapsule?.diagnostic).toBe("fit_capsule_malformed");
  });

  it("accepts Stage 1 closure when machine blocks sit between reasoning and route", () => {
    const { document } = parseHTML(`<main><div data-message-author-role="assistant" class="ds-assistant-message-main-content">
      <p>Рассуждение</p><p>PAY_START</p><p>PAY_END</p><p>FACTS_START</p><p>FACTS_END</p>
      <p>FIT_DETAIL_START</p><p>FIT_DETAIL_END</p><p>ROUTE_GOOD</p>
      <p>FIT_CAPSULE_START</p><p>FIT_CAPSULE_END</p>
    </div></main>`);

    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 0,
      stage: "stage1_route_fit_capsule",
    }));

    expect(observation.observationName).toBe("bound_stable_answer");
    expect(boundAnswer?.text).toContain("FIT_DETAIL_END");
    expect(boundAnswer?.text).toContain("FIT_CAPSULE_END");
  });

  it("binds the completed final report even when its own text quotes an earlier technical error", () => {
    const { document } = parseHTML(readFixtureHtml("deepseek report stuck/1"));

    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 0,
      stage: "companion_final_session_report",
    }));

    expect(observation.observationName).toBe("bound_stable_answer");
    expect(observation.diagnostics).not.toContain("technical_error");
    expect(parseCompanionFinalSessionReport(boundAnswer?.text ?? "").accepted).toBe(true);
  });

  it("recognizes the saved market-report page as a current busy interruption, not as its stale first answer", () => {
    const { document } = parseHTML(readFixtureHtml("deepseek report stuck/2"));
    const baseline = readDeepSeekPageObservation(document).observation.latestAssistantText ?? "";

    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 1,
      preSubmitLatestAssistantHash: stableHash(baseline),
      preSubmitProviderInterruptionCount: 0,
      stage: "market_profile_vs_market",
    }));

    expect(observation.observationName).toBe("provider_busy_instant_available");
    expect(observation.diagnostics).toContain("instant_mode_offered");
    expect(boundAnswer).toBeUndefined();
  });

  it("binds a completed compact Stage 1 answer from a live stuck fixture", () => {
    const { document } = parseHTML(readFixtureHtml("DEEPSEEK_STUCK/1"));

    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 0,
      stage: "stage1_route_fit_capsule",
    }));

    expect(observation.observationName).toBe("bound_stable_answer");
    expect(observation.diagnostics).not.toContain("stage_output_incomplete");
    expect(boundAnswer?.text).toContain("ROUTE_MEH");
    expect(boundAnswer?.text).toContain("FIT_CAPSULE_START");
    expect(boundAnswer?.text).toContain("FIT_CAPSULE_END");
    const parsed = parseStage1RouteFitCapsule(boundAnswer?.text ?? "");
    expect(parsed.accepted).toBe(true);
    if (!parsed.accepted) return;
    expect(parsed.value.route).toBe("ROUTE_MEH");
    expect(parsed.value.fitCapsule?.diagnostic).toBe("fit_capsule_malformed");
  });

  it("binds the completed Stage 3 cover letter from a live stuck fixture", () => {
    const { document } = parseHTML(readFixtureHtml("DEEPSEEK_STUCK/2"));

    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 1,
      stage: "stage3_cover_letter",
    }));

    expect(observation.observationName).toBe("bound_stable_answer");
    expect(observation.diagnostics).not.toContain("generation_in_progress");
    expect(boundAnswer?.bindingEvidence).toMatchObject({ assistantAnswerIndex: 2, preSubmitAssistantCount: 1 });
    const parsed = parseStage3CoverLetter(boundAnswer?.text ?? "");
    expect(parsed.accepted).toBe(true);
    if (!parsed.accepted) return;
    expect(parsed.coverLetterText).toContain("Account Manager");
  });

  it("extracts only assistant-main final answers from a DeepThink Stage 3 fixture", () => {
    const { document } = parseHTML(readFixtureHtml("DEEPSEEK_STUCK/4"));

    expect(countDeepSeekAssistantAnswers(document)).toBe(2);
    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 2,
      preSubmitLatestAssistantHash: stableHash("previous visible final answer"),
      stage: "stage3_cover_letter",
    }));

    expect(observation.observationName).toBe("bound_stable_answer");
    expect(observation.diagnostics).not.toContain("generation_in_progress");
    expect(boundAnswer?.bindingEvidence).toMatchObject({ assistantAnswerIndex: 2, preSubmitAssistantCount: 2 });
    const parsed = parseStage3CoverLetter(boundAnswer?.text ?? "");
    expect(parsed.accepted).toBe(true);
    if (!parsed.accepted) return;
    expect(parsed.coverLetterText).toContain("Sales Team Lead");
  });

  it("classifies the DeepSeek busy instant-mode offer as provider capacity, not as a stage answer", () => {
    const { document } = parseHTML(readFixtureHtml("DEEPSEEK_STUCK/5"));

    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 0,
      stage: "stage1_route_fit_capsule",
    }));

    expect(observation.observationName).toBe("provider_busy_instant_available");
    expect(observation.diagnostics).toContain("instant_mode_offered");
    expect(boundAnswer).toBeUndefined();
  });

  it("classifies the DeepSeek too-frequent message as provider rate limit, not as an answer or Instant fallback case", () => {
    const { document } = parseHTML(readFixtureHtml("DEEPSEEK_STUCK/6"));

    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 0,
      stage: "stage1_route_fit_capsule",
    }));

    expect(observation.observationName).toBe("provider_rate_limited_too_frequent");
    expect(observation.diagnostics).toContain("provider_rate_limited_too_frequent");
    expect(observation.observationName).not.toBe("provider_busy_instant_available");
    expect(observation.observationName).not.toBe("fresh_chat_ready");
    expect(observation.observationName).not.toBe("bound_stable_answer");
    expect(boundAnswer).toBeUndefined();
  });

  it("classifies a saved lost chat fixture as unusable while resuming a submitted prompt", () => {
    const { document } = parseHTML(readFixtureHtml("deepseek_chat_lost_page_unusable_or_navigated_away"));

    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 1,
      preSubmitLatestAssistantHash: stableHash("previous answer"),
      resumeWaitingOnly: true,
      stage: "stage2_response_plan",
    }));

    expect(observation.observationName).toBe("unusable_page");
    expect(observation.diagnostics).toContain("chat_lost_or_unusable");
    expect(observation.evidenceRefs).toContain("deepseek_state:chat_lost_or_unusable");
    expect(boundAnswer).toBeUndefined();
  });

  it("keeps waiting when a submitted prompt has navigated to an active chat before generation appears", () => {
    const { document } = parseHTML(`
      <main>
        <textarea placeholder="Message DeepSeek"></textarea>
        <button type="submit" aria-label="Send"></button>
      </main>
    `);
    Object.defineProperty(document, "URL", { value: "https://chat.deepseek.com/a/chat/s/123" });

    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 0,
      resumeWaitingOnly: true,
      stage: "stage1_route_fit_capsule",
    }));

    expect(observation.observationName).toBe("fresh_chat_ready");
    expect(observation.diagnostics).not.toContain("chat_lost_or_unusable");
    expect(boundAnswer).toBeUndefined();
  });

  it("does not classify a hidden DeepSeek verification overlay as a provider blocker", () => {
    const { document } = parseHTML(readFixtureHtml("DEEPSEEK_STUCK/8"));

    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 0,
      preSubmitProviderInterruptionCount: 2,
      preSubmitLatestProviderInterruptionHash: stableHash("Server is busy. Try again later, or use Instant Mode."),
      stage: "stage2_response_plan",
    }));

    expect(observation.observationName).toBe("fresh_chat_ready");
    expect(observation.diagnostics).not.toContain("provider_verification_gate");
    expect(observation.evidenceRefs).not.toContain("deepseek_text:One more step before you proceed...");
    expect(boundAnswer).toBeUndefined();
  });

  it("classifies a visible DeepSeek verification gate as a provider blocker", () => {
    const { document } = parseHTML(`
      <main>
        <textarea placeholder="Message DeepSeek"></textarea>
        <div id="cf-overlay" style="position: fixed; display: block;">
          <p>One more step before you proceed...</p>
          <div id="cf-turnstile"></div>
        </div>
      </main>
    `);

    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command({
      preSubmitAssistantCount: 0,
      stage: "stage2_response_plan",
    }));

    expect(observation.observationName).toBe("provider_blocker");
    expect(observation.diagnostics).toContain("provider_verification_gate");
    expect(observation.evidenceRefs).toContain("deepseek_text:One more step before you proceed...");
    expect(boundAnswer).toBeUndefined();
  });

  it("recognizes every saved account suspension and extracts its exact expiry", () => {
    for (let index = 1; index <= 5; index += 1) {
      const { document } = parseHTML(readFixtureHtml(`deepseek_blocked/${index}`));
      const { observation, boundAnswer } = readDeepSeekPageObservation(document, command());
      expect(observation.observationName).toBe("provider_blocker");
      expect(observation.diagnostics).toContain("provider_account_suspended");
      expect(observation.accountSuspendedUntil).toMatch(/^2026-07-(?:23|25)T/u);
      expect(observation.evidenceRefs).toContain("deepseek_text:Due to violation of user policies, your account has been suspended");
      expect(boundAnswer).toBeUndefined();
    }
  });

});

function command(patch: Partial<DeepSeekRunStageCommand> = {}): DeepSeekRunStageCommand {
  return {
    commandId: "deepseek.submit_prompt",
    operationId: "op_deepseek_page_binding",
    sessionId: "session_deepseek_page_binding",
    correlationId: "corr_deepseek_page_binding",
    aiTaskId: "ai_deepseek_page_binding",
    stage: "stage1_route_fit_capsule",
    promptText: "prompt",
    promptHash: "prompt_hash",
    timeoutMs: 300000,
    attemptNumber: 1,
    ...patch,
  };
}

function readFixtureHtml(folderName: string): string {
  const folder = resolve(process.cwd(), "..", "fixtures", folderName);
  if (!existsSync(folder)) throw new Error(`fixture folder missing: ${folder}`);
  const htmlFile = readdirSync(folder).find((name) => name.endsWith(".html") || name.endsWith(".htm"));
  if (!htmlFile) throw new Error(`fixture html missing: ${folder}`);
  return readFileSync(resolve(folder, htmlFile), "utf8");
}
