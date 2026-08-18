import path from "node:path"
import { fileURLToPath } from "node:url"

import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "vite"

const root = path.dirname(fileURLToPath(import.meta.url))
const externalSurfaces = path.join(root, "external-surfaces")
const sharedUi = path.join(root, "src", "shared-ui")

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      { find: "@settings-dialog/model", replacement: path.join(externalSurfaces, "settings-dialog", "settingsDialogModel.ts") },
      { find: "@settings-dialog", replacement: path.join(externalSurfaces, "settings-dialog", "SettingsDialog.tsx") },
      { find: "@journal-surface-v2/model", replacement: path.join(externalSurfaces, "journal-surface-v2", "journal-model.ts") },
      { find: "@journal-surface-v2", replacement: path.join(externalSurfaces, "journal-surface-v2", "journal-surface-v2.main.tsx") },
      { find: "@global-blocker/model", replacement: path.join(externalSurfaces, "global-blocker-modal", "GlobalBlockerDialogModel.ts") },
      { find: "@global-blocker", replacement: path.join(externalSurfaces, "global-blocker-modal", "GlobalBlockerDialog.tsx") },
      { find: "@start-modal/collect-plus-process-plus-respond", replacement: path.join(externalSurfaces, "start-modal-for-collect-plus-process-plus-respond", "StartModalForCollectPlusProcessPlusRespond.tsx") },
      { find: "@start-modal/collect-plus-process", replacement: path.join(externalSurfaces, "start-modal-for-collect-plus-process", "StartModalForCollectPlusProcess.tsx") },
      { find: "@start-modal/collect", replacement: path.join(externalSurfaces, "start-modal-for-collect", "StartModalForCollect.tsx") },
      { find: "@cockpit-ui", replacement: sharedUi },
      { find: "@", replacement: sharedUi },
    ],
  },
})
