import { build } from "esbuild";
import { readFileSync, rmSync } from "node:fs";
rmSync("dist", { recursive: true, force: true });
const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
// Emits `var ReadabilityLabInspector = (() => { ... })();`. Loaded as a classic script this
// defines window.ReadabilityLabInspector; wrapped in a function (as the CLI does) it stays local.
await build({
  entryPoints: ["src/index.ts"],
  bundle: true,
  format: "iife",
  globalName: "ReadabilityLabInspector",
  target: ["chrome110", "firefox115", "safari16"],
  define: { __RL_VERSION__: JSON.stringify(version) },
  outfile: "dist/inspector.iife.js",
  legalComments: "none",
  minify: true,
  logLevel: "warning",
});
