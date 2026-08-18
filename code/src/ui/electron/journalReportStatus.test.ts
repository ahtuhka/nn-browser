import { describe, expect, it } from "vitest";
import { project, type RuntimeEvent } from "../../../../interface/external-surfaces/journal-surface-v2/journal-model";

describe("journal report status", () => {
  it("does not present failed post-session reports as ready", () => {
    const events: RuntimeEvent[] = [
      event("POST_SESSION_ANALYSIS_STARTED", "Готовим итоговые отчеты"),
      event("MARKET_INTELLIGENCE_REPORT_ACCEPTED", "Market Intelligence не создан", { reportStatus: "failed" }),
      event("COMPANION_FINAL_SESSION_REPORT_ACCEPTED", "Финальный отчет не создан", { reportStatus: "failed" }),
      event("SESSION_DONE", "Сессия завершена"),
    ];

    const journal = project(events);
    const postSession = journal.entries.find((entry) => entry.id === "post-session");

    expect(postSession).toMatchObject({
      status: "Ошибка",
      tone: "danger",
    });
    expect(postSession?.meta).toEqual(["рынок не создан", "финальный отчет не создан"]);
    expect(postSession?.story.join(" ")).not.toContain("получен");
  });
});

function event(kind: string, title: string, params: Record<string, unknown> = {}): RuntimeEvent {
  return {
    at: "2026-01-01T00:00:00.000Z",
    id: kind,
    kind,
    params,
    scope: "export",
    title,
    tone: "info",
  };
}
