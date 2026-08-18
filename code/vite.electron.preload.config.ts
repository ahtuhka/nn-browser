import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  build: {
    target: "node24",
    outDir: "dist-electron/preload",
    emptyOutDir: true,
    sourcemap: false,
    ssr: resolve(__dirname, "electron/preload.ts"),
    rollupOptions: {
      external: ["electron"],
      output: {
        format: "cjs",
        entryFileNames: "preload.cjs",
      },
    },
  },
});
