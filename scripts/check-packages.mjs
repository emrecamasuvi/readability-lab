// Checks the npm tarballs as a consumer receives them (run after `pnpm build`):
// licence files are present, source and tests are not, and every package a shipped
// .d.ts imports is a declared dependency (otherwise its types silently become `any`).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = mkdtempSync(join(tmpdir(), "rl-pack-"));
const errors = [];
try {
  // pnpm rewrites workspace: dependencies and applies publishConfig, as it does on publish.
  for (const name of readdirSync(join(root, "packages")).sort()) execFileSync("pnpm", ["pack", "--pack-destination", out], { cwd: join(root, "packages", name), stdio: "pipe" });
  for (const tgz of readdirSync(out).sort()) {
    const archive = join(out, tgz);
    const read = (member) => execFileSync("tar", ["-xOzf", archive, member], { maxBuffer: 64 << 20 }).toString();
    const files = execFileSync("tar", ["-tzf", archive]).toString().trim().split("\n");
    const pkg = JSON.parse(read("package/package.json"));
    const fail = (message) => errors.push(`${pkg.name}: ${message}`);
    for (const required of ["package/LICENSE", "package/README.md", "package/dist/NOTICE"]) if (!files.includes(required)) fail(`missing ${required.slice(8)}`);
    const stray = files.filter((f) => /^package\/(src|test|tests)\//.test(f) || /\.map$/.test(f));
    if (stray.length) fail(`ships ${stray.length} unexpected file(s), e.g. ${stray[0]}`);
    if (!pkg.engines?.node) fail("no engines.node");
    if (JSON.stringify(pkg).includes("workspace:")) fail("an unresolved workspace: dependency");
    const declared = new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.peerDependencies ?? {})]);
    for (const dts of files.filter((f) => f.endsWith(".d.ts"))) {
      for (const m of read(dts).matchAll(/(?:from|import)\s*\(?\s*["']([^"'./][^"']*)["']/g)) {
        const spec = m[1];
        if (spec.startsWith("node:")) continue;
        const dep = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
        if (!declared.has(dep)) fail(`${dts.slice(8)} imports "${dep}", which is not a dependency`);
      }
    }
    // Every file an export or bin points to must exist.
    const targets = [];
    const walk = (v) => (typeof v === "string" ? targets.push(v) : v && typeof v === "object" ? Object.values(v).forEach(walk) : null);
    walk(pkg.exports);
    walk(pkg.bin);
    for (const t of targets) if (!files.includes(`package/${t.replace(/^\.\//, "")}`)) fail(`exports or bin points to missing ${t}`);
    console.log(`✓ ${pkg.name}@${pkg.version}: ${files.length} files`);
  }
} finally {
  rmSync(out, { recursive: true, force: true });
}
if (errors.length) {
  console.error([...new Set(errors)].map((e) => `✗ ${e}`).join("\n"));
  process.exit(1);
}
console.log("✓ package checks passed");
