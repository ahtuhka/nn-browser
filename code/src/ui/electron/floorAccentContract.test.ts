import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(resolve(process.cwd(), file), "utf8");

describe("left-rail floor accents", () => {
  it("routes each exact floor color into nested action controls", () => {
    const shell = read("src/ui/electron/DesktopShell.tsx");
    const css = read("src/ui/electron/desktop.css");

    for (const accent of ["#dd7d5b", "#eec869", "#a3d49d", "#a3dcdc"]) {
      expect(shell).toContain(`accent="${accent}"`);
    }
    // Заливка звучит цветом этажа в полную силу.
    for (const token of ["--nn-action-fill", "--m3e-primary-fill", "--color-action-fill", "--primary"]) {
      expect(css).toContain(`${token}: var(--rail-accent);`);
    }
  });

  it("keeps text and fill accent roles separate so light-theme copy stays readable", () => {
    const css = read("src/ui/electron/desktop.css");

    // Цвет этажа выбран как заливка под чёрную подпись; в роли текста на светлой
    // поверхности он даёт 1.3-1.5:1. Текстовые роли обязаны брать затемнённый тон.
    expect(css).toContain("--rail-accent-text: color-mix(in oklab, var(--rail-accent) 60%, black);");
    for (const token of ["--nn-action", "--nn-accent", "--m3e-primary", "--color-action", "--color-special"]) {
      expect(css).toContain(`${token}: var(--rail-accent-text);`);
    }
    // Ни одна текстовая роль не должна снова взять яркий акцент напрямую.
    for (const token of ["--nn-action", "--nn-accent", "--m3e-primary", "--color-action"]) {
      expect(css).not.toContain(`${token}: var(--rail-accent);`);
    }
    // В тёмной теме затемнять нечего — акцент уже читается.
    expect(css).toContain('data-theme="dark"] :is(.left-rail-section, .nn-native-panel-portals)');
    // Кольцо фокуса непрозрачное: 42% альфы давали 1.1-1.9:1 при норме 3:1.
    expect(css).toContain("--nn-focus-ring: color-mix(in oklab, var(--rail-accent) 72%, black);");
  });
});
