import { describe, expect, it } from "vitest";
import { collectUnregisteredHosts } from "../../scripts/audit/automationSurfaceHostsAudit";

/*
  Аудит — это страховка от того, что новую площадку добавят, забыв про
  блокировщик рекламы. Здесь он проверяется на том самом сценарии: адаптер
  нового поставщика уже написан, а реестр площадок ещё нет.
*/

describe("automation surface hosts audit", () => {
  it("catches a new questionnaire platform that nobody registered", () => {
    const violations = collectUnregisteredHosts([{
      file: "src/adapters/yandex-forms/yandexFormsPage.ts",
      source: 'export const YANDEX_FORMS_ROOT = "https://forms.yandex.ru/";',
    }]);

    expect(violations).toEqual([{ hostname: "forms.yandex.ru", files: ["src/adapters/yandex-forms/yandexFormsPage.ts"] }]);
  });

  it("catches a new AI provider the same way", () => {
    const violations = collectUnregisteredHosts([{
      file: "src/adapters/example-ai/exampleAiBrowserSurface.ts",
      source: 'const rootUrl = "https://chat.example-ai.com/"; const login = "https://auth.example-ai.com/";',
    }]);

    expect(violations.map((violation) => violation.hostname)).toEqual(["auth.example-ai.com", "chat.example-ai.com"]);
  });

  it("stays quiet for hosts already covered by a registered surface", () => {
    expect(collectUnregisteredHosts([{
      file: "src/adapters/hh/contracts/hhUrl.ts",
      source: 'const a = "https://hh.ru/"; const b = "https://chatik.hh.ru/"; const c = "https://chat.deepseek.com/"; const d = "https://forms.gle/x";',
    }])).toEqual([]);
  });

  it("ignores documentation links in comments", () => {
    expect(collectUnregisteredHosts([{
      file: "electron/browserHost.ts",
      source: "// See https://www.electronjs.org/docs/latest/api/base-window\n/* also https://developer.mozilla.org/ */\nconst x = 1;",
    }])).toEqual([]);
  });

  it("reports one row per host with every file that mentions it", () => {
    const violations = collectUnregisteredHosts([
      { file: "src/adapters/a.ts", source: 'const a = "https://forms.yandex.ru/one";' },
      { file: "src/adapters/b.ts", source: 'const b = "https://forms.yandex.ru/two";' },
    ]);

    expect(violations).toEqual([{ hostname: "forms.yandex.ru", files: ["src/adapters/a.ts", "src/adapters/b.ts"] }]);
  });
});
