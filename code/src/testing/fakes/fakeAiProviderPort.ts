import type { AiProviderPort } from "../../runtime/ports/AiProviderPort";
import { stableHash } from "../../prompts/renderPrompt";

export function createFakeAiProviderPort(): AiProviderPort {
  return {
    async prepareFreshChat(command) {
      return {
        kind: "success",
        observation: {
          observationName: "fresh_chat_settings_verified",
          aiTaskId: command.aiTaskId,
          operationId: command.operationId,
          requestedSettings: command.settings,
          observedSettings: command.settings,
          composerReady: true,
          submitReady: false,
          evidenceRefs: [`fake_deepseek_fresh_chat:${command.aiTaskId}`],
        },
        diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high", attemptNumber: 1 },
      };
    },
    async runStage(command) {
      const text = answerForStage(command.stage);
      return {
        kind: "success",
        observation: {
          aiTaskId: command.aiTaskId,
          operationId: command.operationId,
          stage: command.stage,
          attemptNumber: command.attemptNumber,
          text,
          answerHash: stableHash(text),
          bindingEvidence: { promptHash: command.promptHash, assistantAnswerIndex: 1, stable: true },
        },
        diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high", attemptNumber: command.attemptNumber },
      };
    },
  };
}

function answerForStage(stage: string): string {
  if (stage === "stage1_route_fit_capsule") return `ROUTE_GOOD\nFIT_CAPSULE_START\nROUTE: вакансия хорошая\nROLE: Chrome MV3 automation role.\nMATCH: Candidate offers TypeScript browser automation and workflow reliability.\nMISMATCH: No major mismatch is visible in this fake vacancy.\nSALARY: не указана\nCONTACTS: нет\nFIT_CAPSULE_END`;
  if (stage === "stage2_response_plan") return "Use the fixed resume and write a concise Chrome MV3 automation response.";
  if (stage === "market_final_market_analysis") return "The session market shows recurring MV3 automation demand and TypeScript workflow fit.";
  if (stage === "market_profile_vs_market") return `MARKET_DETAILED_ANALYSIS_START
${fakeMarketReport()}
MARKET_DETAILED_ANALYSIS_END

MARKET_SHORT_PREVIEW_START
Market fit is strongest around MV3 automation and TypeScript workflow reliability.
MARKET_SHORT_PREVIEW_END`;
  if (stage === "companion_final_session_report") return `SESSION_HEALTH_DETAILED_START
${fakeSessionHealthReport()}
SESSION_HEALTH_DETAILED_END

SESSION_HEALTH_SHORT_PREVIEW_START
Session completed and post-session reports were produced from runtime truth.
SESSION_HEALTH_SHORT_PREVIEW_END`;
  return "COVER_LETTER_START\nHello. I can help with Chrome MV3 automation, TypeScript workflow infrastructure, and maintainable adapters.\nCOVER_LETTER_FINISH";
}

function fakeMarketReport(): string {
  return `<market_report>
  <section>
    <key>honest_scope</key>
    <title>Что можно сказать честно</title>
    <p>The profile is strong for MV3 automation and TypeScript workflow roles.</p>
  </section>
  <section>
    <key>sample_noise</key>
    <title>Шум в выборке</title>
    <p>Noise was low in the fake session.</p>
  </section>
  <section>
    <key>search_diagnostics</key>
    <title>Качество поиска</title>
    <p>The fake session has enough relevant signal to keep the market analysis first.</p>
  </section>
  <section>
    <key>market_core</key>
    <title>Ядро рынка</title>
    <p>The core is browser automation and workflow reliability.</p>
  </section>
  <section>
    <key>market_demand</key>
    <title>Что работодатели чаще всего просят</title>
    <p>Employers ask for practical TypeScript automation.</p>
  </section>
  <section>
    <key>profile_strengths</key>
    <title>Где профиль выглядит сильным</title>
    <p>The candidate matches MV3 reliability work.</p>
  </section>
  <section>
    <key>profile_packaging_gaps</key>
    <title>Где профиль проседает</title>
    <p>The profile should package automation evidence more explicitly.</p>
  </section>
  <section>
    <key>next_actions</key>
    <title>Что делать дальше</title>
    <p>Keep filters focused on browser automation, runtime reliability, and adapter work.</p>
  </section>
</market_report>`;
}

function fakeSessionHealthReport(): string {
  return `<session_health_report>
  <section>
    <key>what_worked</key>
    <title>Что получилось</title>
    <p>The session completed its vacancy workflow and preserved fit capsules for final analysis.</p>
  </section>
  <section>
    <key>stops_and_pauses</key>
    <title>Где были остановки и паузы</title>
    <p>No major pause was recorded in the fake session.</p>
  </section>
  <section>
    <key>attention_required</key>
    <title>Что требовало внимания</title>
    <p>No manual user action was required.</p>
  </section>
  <section>
    <key>responses_and_manual_queue</key>
    <title>Отклики и ручная очередь</title>
    <p>Response and manual-queue facts stayed in runtime counters.</p>
  </section>
  <section>
    <key>overall_health</key>
    <title>Общее здоровье сессии</title>
    <p>No post-session facts should alter sent counters.</p>
  </section>
  <section>
    <key>next_checks</key>
    <title>Что проверить дальше</title>
    <p>Review final exports if the fake session is used in an integration test.</p>
  </section>
</session_health_report>`;
}
