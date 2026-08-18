import { describe, expect, it } from "vitest";
import { parseFreeformReport } from "./parseFreeformReport";

describe("freeform report", () => {
  it("keeps the markdown the model wrote", () => {
    const parsed = parseFreeformReport("## Итог\n\nСессия прошла спокойно.\n\n- 12 откликов\n- 2 требуют внимания", "empty");

    expect(parsed.accepted).toBe(true);
    if (!parsed.accepted) return;
    expect(parsed.detailedText).toBe("## Итог\n\nСессия прошла спокойно.\n\n- 12 откликов\n- 2 требуют внимания");
  });

  it("builds the cockpit preview from the first meaningful line", () => {
    const parsed = parseFreeformReport("# **Сессия прошла спокойно**\n\nПодробности ниже.", "empty");

    expect(parsed.accepted).toBe(true);
    if (!parsed.accepted) return;
    expect(parsed.detailedText.startsWith("# **Сессия")).toBe(true);
    expect(parsed.shortPreview).toBe("Сессия прошла спокойно");
  });

  it("shortens an overlong preview without breaking the line", () => {
    const long = `${"очень длинная первая строка ".repeat(12)}конец`;
    const parsed = parseFreeformReport(long, "empty");

    expect(parsed.accepted).toBe(true);
    if (!parsed.accepted) return;
    expect(parsed.shortPreview.length).toBeLessThanOrEqual(150);
    expect(parsed.shortPreview).not.toContain("\n");
    expect(parsed.shortPreview.endsWith("...")).toBe(true);
  });

  it("unwraps an answer that still arrives in the retired marker format", () => {
    const parsed = parseFreeformReport(`SESSION_HEALTH_DETAILED_START
<session_health_report>
  <section>
    <key>what_worked</key>
    <title>Что получилось</title>
    <p>Отклики ушли по плану.</p>
    <bullets><item>12 писем</item></bullets>
  </section>
</session_health_report>
SESSION_HEALTH_DETAILED_END
SESSION_HEALTH_SHORT_PREVIEW_START
Короткое превью.
SESSION_HEALTH_SHORT_PREVIEW_END`, "empty");

    expect(parsed.accepted).toBe(true);
    if (!parsed.accepted) return;
    expect(parsed.detailedText).toContain("## Что получилось");
    expect(parsed.detailedText).toContain("Отклики ушли по плану.");
    expect(parsed.detailedText).toContain("- 12 писем");
    expect(parsed.detailedText).not.toContain("<session_health_report>");
    expect(parsed.detailedText).not.toContain("SESSION_HEALTH_DETAILED_END");
  });

  it("refuses only an empty answer", () => {
    expect(parseFreeformReport("", "session_health_detailed_empty")).toEqual({ accepted: false, reason: "session_health_detailed_empty" });
    expect(parseFreeformReport("   \n\n  ", "session_health_detailed_empty")).toEqual({ accepted: false, reason: "session_health_detailed_empty" });
  });
});
