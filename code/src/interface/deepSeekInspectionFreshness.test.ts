import { describe, expect, it } from "vitest";
import {
  DEEPSEEK_INSPECTION_MAX_AGE_MS,
  shouldInspectDeepSeekAccounts,
} from "../../../interface/external-surfaces/start-modal-shared/deepSeekInspectionFreshness";

/*
  Мастер запуска перепроверял доступность аккаунтов DeepSeek при каждом заходе
  на шаг их выбора, поэтому ходьба по мастеру заново тормозила запуск. Проверка
  открывает страницы провайдера, и одной на открытие мастера достаточно.
*/

const minutes = (value: number) => value * 60_000;

describe("start modal DeepSeek inspection freshness", () => {
  it("inspects once when the wizard has not checked yet", () => {
    expect(shouldInspectDeepSeekAccounts(0, minutes(100))).toBe(true);
  });

  it("does not inspect again while walking back and forth through the wizard", () => {
    const checkedAt = minutes(100);
    for (const elapsed of [0, minutes(1), minutes(5), minutes(14)]) {
      expect(shouldInspectDeepSeekAccounts(checkedAt, checkedAt + elapsed), String(elapsed)).toBe(false);
    }
  });

  it("inspects again once the window has stood open long enough to go stale", () => {
    const checkedAt = minutes(100);
    expect(shouldInspectDeepSeekAccounts(checkedAt, checkedAt + DEEPSEEK_INSPECTION_MAX_AGE_MS - 1)).toBe(false);
    expect(shouldInspectDeepSeekAccounts(checkedAt, checkedAt + DEEPSEEK_INSPECTION_MAX_AGE_MS)).toBe(true);
  });

  it("keeps the window at fifteen minutes", () => {
    expect(DEEPSEEK_INSPECTION_MAX_AGE_MS).toBe(minutes(15));
  });
});
