import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

const externalSurfaces = resolve(__dirname, "..", "interface", "external-surfaces");

/*
  Те же псевдонимы, что уже объявлены в paths у tsconfig.json этого пакета.
  Без них модели интерфейса типизируются, но не загружаются в тестах: их
  импорты вида "@settings-dialog/model" некому разрешить.

  Намеренно перечислены только модели. Голого "@" здесь быть не должно: в этом
  пакете с него начинаются имена обычных npm-пакетов (@radix-ui, @ghostery),
  и префиксное совпадение увело бы их в интерфейс.
*/
const interfaceModelAliases = [
  { find: "@settings-dialog/model", replacement: resolve(externalSurfaces, "settings-dialog", "settingsDialogModel.ts") },
  { find: "@journal-surface-v2/model", replacement: resolve(externalSurfaces, "journal-surface-v2", "journal-model.ts") },
  { find: "@global-blocker/model", replacement: resolve(externalSurfaces, "global-blocker-modal", "GlobalBlockerDialogModel.ts") },
  { find: /^@cockpit-ui\//u, replacement: `${resolve(__dirname, "..", "interface", "src", "shared-ui")}/` },
];

export default defineConfig({
  resolve: { alias: interfaceModelAliases },
  define: {
    __NN_RELEASE_CAPABILITY_FLAGS__: JSON.stringify([
      {
        name: "cap.collect.enabled",
        enabled: true,
        readiness: "ready_for_collect",
        evidenceRefs: ["test_release_gate:collect"],
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        name: "cap.resume_upkeep.enabled",
        enabled: true,
        readiness: "ready_with_limited_scope",
        evidenceRefs: ["test_release_gate:resume_upkeep"],
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ]),
  },
  test: {
    environment: "node",
    globals: true,
  },
});
