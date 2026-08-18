import { describe, expect, it } from "vitest";
import { deepSeekAccountHealthTransition } from "../adapters/deepseek/contracts/deepSeekProviderInterruptionPolicy";

const NOW = "2026-08-05T00:30:00.000Z";

describe("удачная операция как доказательство здоровья аккаунта", () => {
  it("успех отмечает аккаунт готовым и запоминает время доказательства", () => {
    // Промпт ушел и ответ вернулся — значит страница открылась, вход на месте,
    // аккаунт не заморожен и поле ввода работает. Ровно это проверяет проба.
    expect(deepSeekAccountHealthTransition({ kind: "success" }, NOW)).toEqual({
      state: "ready",
      changedAt: NOW,
      lastReadyAt: NOW,
    });
  });

  it("плохие новости по-прежнему меняют состояние аккаунта", () => {
    expect(deepSeekAccountHealthTransition({ kind: "local_blocker", reason: "login_gate" }, NOW))
      .toMatchObject({ state: "login_required" });
    expect(deepSeekAccountHealthTransition({ kind: "local_blocker", reason: "technical_error" }, NOW))
      .toMatchObject({ state: "cooldown" });
  });

  it("посторонние исходы не трогают состояние", () => {
    expect(deepSeekAccountHealthTransition({ kind: "retryable_infrastructure_error", reason: "page_timeout" }, NOW)).toBeNull();
  });
});
