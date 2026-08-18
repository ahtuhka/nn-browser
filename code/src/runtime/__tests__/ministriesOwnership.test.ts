import { describe, expect, it } from "vitest";
import {
  acceptCompanionFinalSessionReport,
  parseCompanionFinalSessionReport,
  createMarketIntelligenceSameChatUnit,
  acceptMarketFirstPromptProviderContext,
  acceptMarketIntelligenceReport,
  acceptMarketSecondPromptTaggedReport,
  parseMarketProfileVsMarketReport,
} from "../index";
import { renderCompanionFinalSessionReportPrompt } from "../companion/renderCompanionPrompt";
import { createInitialRuntimeState } from "../state/RuntimeState";

const marketReportMarkup = `<market_report>
  <section>
    <key>honest_scope</key>
    <title>Что можно сказать честно</title>
    <p>Detailed profile versus market analysis.</p>
  </section>
  <section>
    <key>sample_noise</key>
    <title>Шум в выборке</title>
    <p>Noise noted.</p>
  </section>
  <section>
    <key>search_diagnostics</key>
    <title>Качество поиска</title>
    <p>Search diagnostics noted.</p>
  </section>
  <section>
    <key>market_core</key>
    <title>Ядро рынка</title>
    <p>Core market noted.</p>
  </section>
  <section>
    <key>market_demand</key>
    <title>Что работодатели чаще всего просят</title>
    <p>Demand noted.</p>
  </section>
  <section>
    <key>profile_strengths</key>
    <title>Где профиль выглядит сильным</title>
    <p>Strengths noted.</p>
  </section>
  <section>
    <key>profile_packaging_gaps</key>
    <title>Где профиль проседает</title>
    <p>Gaps noted.</p>
  </section>
  <section>
    <key>next_actions</key>
    <title>Что делать дальше</title>
    <p>Actions noted.</p>
  </section>
</market_report>`;

const sessionHealthMarkup = `<session_health_report>
  <section>
    <key>what_worked</key>
    <title>Что получилось</title>
    <p>Detailed session health.</p>
  </section>
  <section>
    <key>stops_and_pauses</key>
    <title>Где были остановки и паузы</title>
    <p>Stops noted.</p>
  </section>
  <section>
    <key>attention_required</key>
    <title>Что требовало внимания</title>
    <p>Attention noted.</p>
  </section>
  <section>
    <key>responses_and_manual_queue</key>
    <title>Отклики и ручная очередь</title>
    <p>Responses noted.</p>
  </section>
  <section>
    <key>overall_health</key>
    <title>Общее здоровье сессии</title>
    <p>Overall health noted.</p>
  </section>
  <section>
    <key>next_checks</key>
    <title>Что проверить дальше</title>
    <p>Next checks noted.</p>
  </section>
</session_health_report>`;

describe("Capital ministries ownership", () => {
  it("takes the Companion final report exactly as the model wrote it", () => {
    const parsed = parseCompanionFinalSessionReport("## Что получилось\nСессия прошла штатно.\n\n- Отправлено 12 откликов");
    expect(parsed.accepted).toBe(true);
    if (!parsed.accepted) return;
    expect(parsed.parsedReport.sessionHealthDetailed).toContain("Сессия прошла штатно.");
    expect(parsed.parsedReport.sessionHealthDetailed).toContain("- Отправлено 12 откликов");
    // Превью для главного экрана выводим сами из первой содержательной строки.
    expect(parsed.parsedReport.sessionHealthShortPreview).toBe("Что получилось");
    const report = acceptCompanionFinalSessionReport({
      sessionId: "session_test",
      acceptedAt: "2026-01-01T00:00:00.000Z",
      parsedReport: parsed.parsedReport,
    });
    expect(report.status).toBe("ready");
  });

  it("keeps Companion final preview roomy but bounded for the cockpit surface", () => {
    const parsed = parseCompanionFinalSessionReport("Сессия завершилась, но DeepSeek написал слишком длинную первую строку, которая не должна растягивать companion section в интерфейсе.\n\nПодробности ниже.");
    expect(parsed.accepted).toBe(true);
    if (!parsed.accepted) return;
    const preview = parsed.parsedReport.sessionHealthShortPreview;
    expect(typeof preview).toBe("string");
    if (!preview) return;
    expect(preview.length).toBeLessThanOrEqual(150);
    expect(preview).not.toContain("\n");
  });

  it("unwraps a Companion report that still arrives in the retired marker format", () => {
    const parsed = parseCompanionFinalSessionReport(`SESSION_HEALTH_DETAILATED_START
${sessionHealthMarkup}
SESSION_HEALTH_DETAILED_END
SESSION_HEALTH_SHORT_PREVIEW_START
Short session preview.
SESSION_HEALTH_SHORT_PREVIEW_END`);

    expect(parsed.accepted).toBe(true);
    if (!parsed.accepted) return;
    // Служебная обвязка снимается, а написанный моделью текст остаётся.
    expect(parsed.parsedReport.sessionHealthDetailed).toContain("Detailed session health.");
    expect(parsed.parsedReport.sessionHealthDetailed).not.toContain("<session_health_report>");
  });

  it("keeps the Companion report when the outer marker drifts", () => {
    const parsed = parseCompanionFinalSessionReport(`SESSION_HEALTH_REPORT_START
${sessionHealthMarkup}
SESSION_HEALTH_DETAILED_END
SESSION_HEALTH_SHORT_PREVIEW_START
Short session preview.
SESSION_HEALTH_SHORT_PREVIEW_END`);

    expect(parsed.accepted).toBe(true);
  });

  it("shows whatever the model wrote instead of losing the report to a format slip", () => {
    // Каждый из этих ответов прежний строгий разбор отбрасывал целиком.
    const doubledMarkers = parseCompanionFinalSessionReport("SESSION_HEALTH_DETAILED_START\nA\nSESSION_HEALTH_DETAILED_START\nB\nSESSION_HEALTH_DETAILED_END");
    expect(doubledMarkers.accepted).toBe(true);

    const plainProse = parseCompanionFinalSessionReport("Сессия прошла спокойно, отклики ушли по плану.");
    expect(plainProse.accepted).toBe(true);

    const chattyWrapper = parseCompanionFinalSessionReport("Вот отчёт:\n\n## Что получилось\nВсё хорошо.\n\nГотово.");
    expect(chattyWrapper.accepted).toBe(true);
    if (!chattyWrapper.accepted) return;
    expect(chattyWrapper.parsedReport.sessionHealthDetailed).toContain("Вот отчёт:");
    expect(chattyWrapper.parsedReport.sessionHealthDetailed).toContain("Готово.");

    const halfStructured = parseCompanionFinalSessionReport("## Что получилось\nОдин раздел вместо шести.");
    expect(halfStructured.accepted).toBe(true);

    // Не принимается только пустой ответ: показывать нечего.
    expect(parseCompanionFinalSessionReport("   ")).toEqual({ accepted: false, reason: "session_health_detailed_empty" });
  });

  it("asks the Companion final report for plain markdown without service markers", async () => {
    const prompt = await renderCompanionFinalSessionReportPrompt(createInitialRuntimeState("session_companion_prompt"));

    expect(prompt.disabledReason).toBeUndefined();
    expect(prompt.text).toContain("Markdown");
    expect(prompt.text).toContain("Что получилось");
    expect(prompt.text).not.toContain("SESSION_HEALTH_DETAILED_START");
    expect(prompt.text).not.toContain("SESSION_HEALTH_SHORT_PREVIEW_START");
    expect(prompt.text).not.toContain("<session_health_report>");
  });

  it("takes the Market report exactly as the model wrote it", () => {
    const parsed = parseMarketProfileVsMarketReport("## Что можно сказать честно\nВыборка небольшая.\n\n- Ядро рынка узкое");
    expect(parsed.accepted).toBe(true);
    if (!parsed.accepted) return;
    expect(parsed.parsedTaggedAnswer.marketDetailedAnalysis).toContain("Выборка небольшая.");
    expect(parsed.parsedTaggedAnswer.marketShortPreview).toBe("Что можно сказать честно");
    const report = acceptMarketIntelligenceReport({
      sessionId: "session_test",
      sameChatUnitId: "same_chat_test",
      acceptedAt: "2026-01-01T00:00:00.000Z",
      parsedTaggedAnswer: parsed.parsedTaggedAnswer,
    });
    expect(report.status).toBe("ready");
  });

  it("keeps Market final preview roomy but bounded for the cockpit surface", () => {
    const parsed = parseMarketProfileVsMarketReport("Рынок показывает несколько сильных направлений, но DeepSeek написал слишком длинную первую строку для компактного companion section.\n\nПодробности ниже.");
    expect(parsed.accepted).toBe(true);
    if (!parsed.accepted) return;
    const preview = parsed.parsedTaggedAnswer.marketShortPreview;
    expect(typeof preview).toBe("string");
    if (!preview) return;
    expect(preview.length).toBeLessThanOrEqual(150);
    expect(preview).not.toContain("\n");
  });

  it("recovers Market report from the validated XML root when the outer detailed marker drifts", () => {
    const parsed = parseMarketProfileVsMarketReport(`MARKET_ANALYSIS_START
${marketReportMarkup}
MARKET_DETAILED_ANALYSIS_END
MARKET_SHORT_PREVIEW_START
Short market preview.
MARKET_SHORT_PREVIEW_END`);

    expect(parsed.accepted).toBe(true);
  });

  it("keeps the first Market answer as same-chat provider context only", () => {
    const unit = createMarketIntelligenceSameChatUnit("session_market", "2026-01-01T00:00:00.000Z");
    const first = acceptMarketFirstPromptProviderContext({
      unit,
      boundStableNonRefusalAnswerObserved: true,
      acceptedAt: "2026-01-01T00:01:00.000Z",
    });

    expect(first.accepted).toBe(true);
    if (!first.accepted) return;
    expect(first.unit.firstAnswerProviderContextOnly).toBe(true);
    expect(first.unit.secondTaggedAnswerAccepted).toBe(false);
    expect(parseMarketProfileVsMarketReport("   ").accepted).toBe(false);

    const parsed = parseMarketProfileVsMarketReport(`MARKET_DETAILED_ANALYSIS_START
${marketReportMarkup}
MARKET_DETAILED_ANALYSIS_END
MARKET_SHORT_PREVIEW_START
Short market preview.
MARKET_SHORT_PREVIEW_END`);
    expect(parsed.accepted).toBe(true);
    if (!parsed.accepted) return;
    const second = acceptMarketSecondPromptTaggedReport({
      unit: first.unit,
      parsedTaggedAnswer: parsed.parsedTaggedAnswer,
      acceptedAt: "2026-01-01T00:02:00.000Z",
    });
    expect(second.unit.status).toBe("ready");
    expect(second.unit.secondTaggedAnswerAccepted).toBe(true);
    expect(second.report.status).toBe("ready");
  });

  it("keeps the Market report on a format slip and stays out of response steering", () => {
    const unit = createMarketIntelligenceSameChatUnit("session_market_bad", "2026-01-01T00:00:00.000Z");
    // Всё это прежний строгий разбор отбрасывал целиком; теперь отчёт доходит.
    expect(parseMarketProfileVsMarketReport("Свободный разбор рынка без всякой разметки.").accepted).toBe(true);
    expect(parseMarketProfileVsMarketReport("Вот отчёт:\n\n## Ядро рынка\nУзкое.\n\nГотово.").accepted).toBe(true);
    expect(parseMarketProfileVsMarketReport("## Что можно сказать честно\nОдин раздел вместо восьми.").accepted).toBe(true);
    // Не принимается только пустой ответ.
    expect(parseMarketProfileVsMarketReport("")).toEqual({ accepted: false, reason: "market_detailed_analysis_empty" });
    expect(unit.secondTaggedAnswerAccepted).toBe(false);
  });
});
