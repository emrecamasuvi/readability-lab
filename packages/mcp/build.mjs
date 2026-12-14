import { build } from "esbuild";
import { readFileSync, rmSync } from "node:fs";
rmSync("dist", { recursive: true, force: true });
const { version: mcpVersion } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const { version: cliVersion } = JSON.parse(readFileSync(new URL("../cli/package.json", import.meta.url), "utf8"));
const inspectorSource = readFileSync(new URL("../inspector/dist/inspector.iife.js", import.meta.url), "utf8");
await build({
  entryPoints: { server: "src/server.ts" },
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outdir: "dist",
  external: ["playwright", "playwright-core", "axe-core", "zod", "@modelcontextprotocol/sdk"],
  define: {
    __RL_INSPECTOR_SOURCE__: JSON.stringify(inspectorSource),
    __RL_VERSION__: JSON.stringify(cliVersion),
    __RL_MCP_VERSION__: JSON.stringify(mcpVersion),
  },
  loader: { ".json": "json" },
  logLevel: "warning",
});
