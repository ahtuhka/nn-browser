import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  build: {
    target: "node24",
    outDir: "dist-electron/page-agent",
    emptyOutDir: true,
    sourcemap: false,
    ssr: resolve(__dirname, "electron/pageAgent.ts"),
    rollupOptions: {
      external: ["electron"],
      output: {
        format: "cjs",
        entryFileNames: "pageAgent.cjs",
      },
    },
  },
});
