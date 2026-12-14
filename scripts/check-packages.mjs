// Checks the npm tarballs as a consumer receives them (run after `pnpm build`):
// licence files are present, source and tests are not, and every package a shipped
// .d.ts imports is a declared dependency (otherwise its types silently become `any`).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = mkdtempSync(join(tmpdir(), "rl-pack-"));
const errors = [];
try {
  const pkgDirs = readdirSync(join(root, "packages")).sort();
  const manifests = pkgDirs.map((dir) => ({
    dir,
    pkg: JSON.parse(readFileSync(join(root, "packages", dir, "package.json"), "utf8")),
  }));
  const privateNames = new Set(manifests.filter(({ pkg }) => pkg.private).map(({ pkg }) => pkg.name));
  // pnpm rewrites workspace: dependencies and applies publishConfig, as it does on publish.
  for (const { dir, pkg } of manifests) {
    if (pkg.private) {
      if (pkg.publishConfig) errors.push(`${pkg.name}: private package still has publishConfig`);
      continue;
    }
    execFileSync("pnpm", ["pack", "--pack-destination", out], { cwd: join(root, "packages", dir), stdio: "pipe" });
  }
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
    for (const field of ["dependencies", "peerDependencies", "optionalDependencies"]) {
      for (const dep of Object.keys(pkg[field] ?? {})) {
        if (privateNames.has(dep)) fail(`${field} lists private package "${dep}"`);
      }
    }
    const declared = new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.peerDependencies ?? {})]);
    for (const dts of files.filter((f) => f.endsWith(".d.ts"))) {
      const text = read(dts);
      for (const m of text.matchAll(/(?:from|import)\s*\(?\s*["']([^"'./][^"']*)["']/g)) {
        const spec = m[1];
        if (spec.startsWith("node:")) continue;
        const dep = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
        if (!declared.has(dep)) fail(`${dts.slice(8)} imports "${dep}", which is not a dependency`);
      }
      for (const m of text.matchAll(/(?:from|import)\s*\(?\s*["'](\.\.?\/[^"']+)["']/g)) {
        const target = posix.join(posix.dirname(dts), m[1]).replace(/\.js$/, ".d.ts");
        if (!files.includes(target)) fail(`${dts.slice(8)} imports missing ${m[1]}`);
      }
    }
    // Every file an export or bin points to must exist.
    const targets = [];
    const walk = (v) => (typeof v === "string" ? targets.push(v) : v && typeof v === "object" ? Object.values(v).forEach(walk) : null);
    walk(pkg.exports);
    walk(pkg.bin);
    for (const t of targets) if (!files.includes(`package/${t.replace(/^\.\//, "")}`)) fail(`exports or bin points to missing ${t}`);
    // Install commands in the README must name the Playwright this package drives: a different release downloads another browser build.
    const pinned = pkg.dependencies?.playwright;
    const readme = read("package/README.md");
    for (const m of readme.matchAll(/playwright@([\w.-]+)/g)) if (m[1] !== pinned) fail(`README installs playwright@${m[1]}, but the package depends on ${pinned ?? "no playwright"}`);
    if (pinned && /\bplaywright install\b/.test(readme)) fail(`README has an unpinned "playwright install"; use playwright@${pinned}`);
    console.log(`✓ ${pkg.name}@${pkg.version}: ${files.length} files`);
  }
  const cliPlaywright = JSON.parse(readFileSync(join(root, "packages/cli/package.json"), "utf8")).dependencies.playwright;
  for (const m of readFileSync(join(root, "README.md"), "utf8").matchAll(/playwright@([\w.-]+)/g)) if (m[1] !== cliPlaywright) errors.push(`README.md: installs playwright@${m[1]}, but the CLI depends on ${cliPlaywright}`);
} finally {
  rmSync(out, { recursive: true, force: true });
}
if (errors.length) {
  console.error([...new Set(errors)].map((e) => `✗ ${e}`).join("\n"));
  process.exit(1);
}
console.log("✓ package checks passed");
