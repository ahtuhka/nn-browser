import { describe, expect, it } from "vitest";
import {
  fitContractCompileRejectionMessage,
  fitContractFailureMessage,
} from "../../../interface/external-surfaces/start-modal-shared/fitContractFailureMessage";

/*
  Сбор правил падал на разных причинах — открытая вкладка DeepSeek, отсутствие
  аккаунта, отказ проверки, — а показывал одну и ту же фразу «проверьте
  DeepSeek». Отличить их не мог ни человек, ни тот, кто потом чинит.
*/
describe("fitContractFailureMessage", () => {
  it.each([
    ["browser_execution_busy", "Закройте её"],
    ["candidate_crm_auto_apply_active", "автооткликов"],
    ["candidate_crm_autopilot_deepseek_missing", "Подключите аккаунт"],
    ["candidate_crm_autopilot_deepseek_failed", "не отвечает"],
    ["fit_contract_invalid", "поправьте вручную"],
    ["missing_author_approved_prompt_text:prompts/x.md", "текста запроса"],
  ])("names the cause behind %s", (code, expected) => {
    expect(fitContractFailureMessage(new Error(code)).toLowerCase()).toContain(expected.toLowerCase());
  });

  it("keeps an unknown cause visible instead of swallowing it", () => {
    expect(fitContractFailureMessage(new Error("something_new_broke"))).toContain("something_new_broke");
    expect(fitContractFailureMessage(new Error(""))).toBe("Не удалось собрать правила. Попробуйте ещё раз.");
  });

  it("points at the line where the model left the format", () => {
    expect(fitContractCompileRejectionMessage([
      { reason: "fit_contract_malformed", detail: "unknown_line_kind", line: 4 },
      { reason: "fit_contract_invalid", detail: "invalid_or_duplicate_check", line: 7 },
    ])).toContain("строка 7");
    expect(fitContractCompileRejectionMessage([])).toBe("ИИ не смог собрать правила. Попробуйте ещё раз.");
  });
});
