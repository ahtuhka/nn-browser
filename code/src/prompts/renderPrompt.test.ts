import { describe, expect, it } from "vitest";
import { renderAuthorApprovedPrompt } from "./renderPrompt";

describe("renderAuthorApprovedPrompt", () => {
  it("replaces only placeholders present in the original template", async () => {
    const injected = "{{vacancy_text}} stays literal";
    const rendered = await renderAuthorApprovedPrompt("deepseek.contract.compile_from_profile", {
      candidate_profile_snippet: injected,
      existing_check_names_block: "нет",
      vacancy_text: "must not appear",
    });
    expect(rendered.disabledReason).toBeUndefined();
    expect(rendered.text).toContain(injected);
    expect(rendered.text).not.toContain("must not appear");
  });
});
