import { cpSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  base: "./",
  publicDir: false,
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "nn-desktop-static-assets",
      closeBundle() {
        copyIfPresent(resolve(__dirname, "..", "interface", "public"), resolve(__dirname, "dist-electron", "renderer"));
        copyIfPresent(resolve(__dirname, "..", "Assets", "Icons"), resolve(__dirname, "dist-electron", "renderer", "assets", "icons"));
        copyIfPresent(resolve(__dirname, "..", "Assets", "Mascot", "Static PNG"), resolve(__dirname, "dist-electron", "renderer", "assets", "mascot", "static"));
        copyIfPresent(resolve(__dirname, "..", "Assets", "Mascot", "animated 8x8 sprite sheets"), resolve(__dirname, "dist-electron", "renderer", "assets", "mascot", "sprite"));
        copyIfPresent(resolve(__dirname, "..", "Assets", "Sounds"), resolve(__dirname, "dist-electron", "renderer", "assets", "sounds"));
      },
    },
  ],
  resolve: {
    dedupe: ["react", "react-dom"],
  },
  build: {
    outDir: "dist-electron/renderer",
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: resolve(__dirname, "electron.html"),
    },
  },
});

function copyIfPresent(from: string, to: string): void {
  if (!existsSync(from)) return;
  mkdirSync(to, { recursive: true });
  cpSync(from, to, { recursive: true, force: true });
}
