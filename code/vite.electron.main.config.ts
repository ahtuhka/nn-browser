import { resolve } from "node:path";
import { defineConfig } from "vite";
import { developmentCapabilityFlags, loadReleaseCapabilityFlags } from "./scripts/release/releaseCapabilityFlags";

export default defineConfig({
  publicDir: false,
  define: {
    __NN_RELEASE_CAPABILITY_FLAGS__: JSON.stringify(process.env.NN_DESKTOP_DEVELOPMENT_BUILD === "1" ? developmentCapabilityFlags() : loadReleaseCapabilityFlags()),
  },
  build: {
    target: "node24",
    outDir: "dist-electron/main",
    emptyOutDir: true,
    sourcemap: false,
    ssr: resolve(__dirname, "electron/main.ts"),
    rollupOptions: {
      external: ["electron", "electron-updater"],
      output: {
        format: "es",
        entryFileNames: "main.mjs",
      },
    },
  },
});
