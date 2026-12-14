import { build } from "esbuild";
import { readFileSync, rmSync } from "node:fs";
rmSync("dist", { recursive: true, force: true });
const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const common = {
  bundle: true,
  target: ["chrome110", "firefox115", "safari16"],
  define: { __RL_VERSION__: JSON.stringify(version) },
  loader: { ".json": "json" },
  logLevel: "warning",
  legalComments: "none",
};
await build({ ...common, entryPoints: ["src/index.ts"], format: "esm", outfile: "dist/index.js" });
await build({ ...common, entryPoints: ["src/element-auto.ts"], format: "esm", outfile: "dist/reading-controls.js", minify: true });
await build({ ...common, entryPoints: ["src/element-auto.ts"], format: "iife", globalName: "ReadabilityLabControls", outfile: "dist/reading-controls.iife.js", minify: true });
