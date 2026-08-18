import { describe, expect, it } from "vitest";
import { formatVacancyForAiPrompt } from "./vacancyText";

describe("formatVacancyForAiPrompt", () => {
  it("does not discard work-condition facts already parsed from HH", () => {
    const prompt = formatVacancyForAiPrompt({
      vacancyId: "1",
      sourceId: "hh",
      url: "https://hh.ru/vacancy/1",
      title: "Инженер",
      descriptionText: "Описание",
      employment: "Полная занятость",
      hiringFormats: "Трудовой договор",
      schedule: "5/2",
      workingHours: "8 часов",
      workFormat: "Удалённо",
      observedAt: "2026-07-22T00:00:00.000Z",
    });

    expect(prompt).toContain("employment: Полная занятость");
    expect(prompt).toContain("hiring_formats: Трудовой договор");
    expect(prompt).toContain("schedule: 5/2");
    expect(prompt).toContain("working_hours: 8 часов");
    expect(prompt).toContain("work_format: Удалённо");
  });
});
