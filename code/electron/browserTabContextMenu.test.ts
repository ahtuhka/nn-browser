import { describe, expect, it, vi } from "vitest";
import { buildTabContextMenuTemplate } from "./browserTabContextMenu";

const tab = {
  id: "8b13d6fe-1f0d-4c17-9ec8-6b37d1a91e71",
  spaceId: "bcbe1b87-7d2f-48ee-bf5e-18c52da7f20e",
  title: "Vacancy",
  url: "https://hh.ru/vacancy/1",
  isLoading: false,
  isCrashed: false,
  isAudioMuted: false,
  isAudible: true,
};

describe("tab context menu", () => {
  it("matches the familiar Chromium tab commands and disables impossible closes", () => {
    const actions = {
      close: vi.fn(),
      closeOther: vi.fn(),
      closeRight: vi.fn(),
      copyUrl: vi.fn(),
      duplicate: vi.fn(),
      newTab: vi.fn(),
      reload: vi.fn(),
      toggleMuted: vi.fn(),
    };
    const template = buildTabContextMenuTemplate(tab, { tabIndex: 1, tabCount: 3 }, actions);

    expect(template.map((item) => item.label ?? item.type)).toEqual([
      "Новая вкладка справа",
      "separator",
      "Перезагрузить",
      "Дублировать",
      "Выключить звук на сайте",
      "Копировать адрес",
      "separator",
      "Закрыть",
      "Закрыть другие вкладки",
      "Закрыть вкладки справа",
    ]);
    expect(template.find((item) => item.label === "Закрыть вкладки справа")?.enabled).toBe(true);
    template.find((item) => item.label === "Дублировать")?.click?.({} as never, {} as never, {} as never);
    expect(actions.duplicate).toHaveBeenCalledOnce();

    const last = buildTabContextMenuTemplate(tab, { tabIndex: 0, tabCount: 1 }, actions);
    expect(last.find((item) => item.label === "Закрыть другие вкладки")?.enabled).toBe(false);
    expect(last.find((item) => item.label === "Закрыть вкладки справа")?.enabled).toBe(false);
  });
});
