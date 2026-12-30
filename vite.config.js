import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cpSync, existsSync } from "node:fs";
export default defineConfig({
  plugins: [
    react(),
    {
      name: "local-fonts",
      closeBundle() {
        for (const [src, dst] of [
          ["@excalidraw/excalidraw/dist/prod/fonts", "fonts"],
          ["pdfjs-dist/cmaps", "cmaps"],
          ["pdfjs-dist/standard_fonts", "standard_fonts"],
          ["pdfjs-dist/wasm", "wasm"],
          ["citeproc/citeproc_commonjs.js", "csl/citeproc-source.txt"],
        ])
          if (existsSync("node_modules/" + src))
            cpSync("node_modules/" + src, "dist/" + dst, { recursive: true });
      },
    },
  ],
  build: {
    target: "es2022",
    license: { fileName: "third-party-licenses.md" },
    chunkSizeWarningLimit: 1200,
  },
  server: {
    host: "127.0.0.1",
    proxy: { "/api": { target: "http://127.0.0.1:8726" } },
  },
});
