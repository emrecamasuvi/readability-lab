import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
export default defineConfig({
  base: "./",
  define: { __RL_VERSION__: JSON.stringify(version) },
  esbuild: { jsx: "automatic", jsxImportSource: "preact" },
  server: { fs: { allow: ["../.."] } },
  build: { target: "es2022", outDir: "dist", sourcemap: true },
});
