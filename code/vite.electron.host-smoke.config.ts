import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  build: {
    target: "node24",
    outDir: "artifacts/electron-host-smoke-build",
    emptyOutDir: true,
    sourcemap: false,
    ssr: resolve(__dirname, "electron/hostSmoke.ts"),
    rollupOptions: {
      external: ["electron"],
      output: { format: "es", entryFileNames: "hostSmoke.mjs" },
    },
  },
});
