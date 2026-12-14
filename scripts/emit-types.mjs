// Emits .d.ts files into dist/ for a workspace package, mirroring src/. Run from the package:
//   node ../../scripts/emit-types.mjs [core] [inspector]
// Workspace imports resolve to sibling packages' sources, so tsc is rooted at the repo and
// only this package's own declarations are kept. Passing internal package names copies their
// built declarations into dist/_internal/<name>/ and rewrites bare imports to relative paths.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = process.cwd();
const dist = join(pkg, "dist");
const tmp = join(dist, ".types");
const internals = process.argv.slice(2);
rmSync(join(dist, "_internal"), { recursive: true, force: true });
rmSync(tmp, { recursive: true, force: true });
execFileSync(join(root, "node_modules/.bin/tsc"), ["-p", "tsconfig.json", "--noEmit", "false", "--emitDeclarationOnly", "--declaration", "--rootDir", root, "--outDir", tmp], { cwd: pkg, stdio: "inherit" });
cpSync(join(tmp, relative(root, pkg), "src"), dist, { recursive: true });
rmSync(tmp, { recursive: true, force: true });

if (internals.length) {
  const ENTRY = {
    "readability-lab-core": "core/index.js",
    "readability-lab-core/evidence": "core/registry/index.js",
    "readability-lab-inspector": "inspector/index.js",
  };
  for (const name of internals) {
    const from = join(root, "packages", name, "dist");
    if (!existsSync(join(from, "index.d.ts"))) throw new Error(`emit-types: build packages/${name} first`);
    cpSync(from, join(dist, "_internal", name), { recursive: true, filter: (f) => statSync(f).isDirectory() || f.endsWith(".d.ts") });
  }
  for (const file of readdirSync(dist, { recursive: true })) {
    if (!String(file).endsWith(".d.ts")) continue;
    const path = join(dist, String(file));
    const src = readFileSync(path, "utf8");
    const out = src.replace(/(["'])@camasuvi\/(readability-lab-(?:core|inspector)(?:\/evidence)?)\1/g, (_, q, spec) => {
      const target = ENTRY[spec];
      if (!target || !internals.includes(target.split("/")[0])) throw new Error(`emit-types: ${file} imports @camasuvi/${spec}; pass it as an internal`);
      const rel = relative(dirname(path), join(dist, "_internal", target)).split(sep).join("/");
      return q + (rel.startsWith(".") ? rel : `./${rel}`) + q;
    });
    if (out !== src) writeFileSync(path, out);
  }
}
