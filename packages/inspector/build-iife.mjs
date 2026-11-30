import { build } from "esbuild";
// Emits `var ReadabilityLabInspector = (() => { ... })();`. Loaded as a classic script this
// defines window.ReadabilityLabInspector; wrapped in a function (as the CLI does) it stays local.
await build({
  entryPoints: ["src/index.ts"],
  bundle: true,
  format: "iife",
  globalName: "ReadabilityLabInspector",
  target: ["chrome110", "firefox115", "safari16"],
  outfile: "dist/inspector.iife.js",
  legalComments: "none",
  minify: true,
  logLevel: "warning",
});
