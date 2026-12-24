// Production build: minifies inline CSS and JS per page, pins each page with its own <meta> CSP
// hashes (no 'unsafe-inline'), enforces Trusted Types, emits a single union CSP in _headers, and
// copies assets to dist/ and dist-deploy/readability/.
import { createHash } from "node:crypto";
import { build, transform } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

import { writeLicenses } from "../../scripts/licenses.mjs";
import { evidencePage } from "./evidence.mjs";
import { readPage } from "./read.mjs";
import { viewPage } from "./view.mjs";

const reg = JSON.parse(readFileSync("../../evidence/registry.json", "utf8"));
const values = {
  registry: reg.registryVersion,
  claims: reg.claims.length,
  sources: reg.sources.length,
  gaps: reg.gaps.length,
};

const sha = (code) => `'sha256-${createHash("sha256").update(code, "utf8").digest("base64")}'`;

function cspFor({ style, script, connectSrc = "'self'" }) {
  const dirs = [
    "default-src 'none'",
    "img-src 'self' data:",
    `connect-src ${connectSrc}`,
    `style-src ${style.join(" ")}`,
    `script-src ${script.length ? script.join(" ") : "'none'"}`,
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
    "require-trusted-types-for 'script'",
    "trusted-types 'none'",
  ];
  return dirs;
}

/** Extract the light and dark :root token blocks from index.html so /read/ theme overrides cannot drift. */
function buildThemeOverrideCss(indexHtml) {
  const rootBlocks = [...indexHtml.matchAll(/(?:^|\n)\s*:root \{([^}]+)\}/g)].map((m) => m[1]);
  if (rootBlocks.length !== 2) throw Error(`Expected 2 :root token blocks in index.html, found ${rootBlocks.length}`);
  const extractTokens = (block) =>
    [...block.matchAll(/(--[\w-]+:\s*[^;]+;)/g)]
      .map((m) => m[1].trim())
      .join("\n  ");
  const lightTokens = extractTokens(rootBlocks[0]);
  const darkTokens = extractTokens(rootBlocks[1]);
  return `
:root:has(> head > meta[name="color-scheme"][content="light"]) {
  color-scheme: light;
  ${lightTokens}
}
:root:has(> head > meta[name="color-scheme"][content="dark"]) {
  color-scheme: dark;
  ${darkTokens}
}
@media (prefers-contrast: more) {
  :root:has(> head > meta[name="color-scheme"][content="light"]),
  :root:has(> head > meta[name="color-scheme"][content="dark"]) {
    --soft: var(--ink);
    --body: var(--ink);
    --line: var(--ink);
  }
}
`.trim();
}

async function pin(rawHtml, { connectSrc = "'self'" } = {}) {
  // Collapse blank lines before hashing scripts/styles so multiline strings inside bundles never alter hashes.
  let out = rawHtml;
  const style = [];
  const script = [];
  const styleMatches = [...rawHtml.matchAll(/<style>([\s\S]*?)<\/style>/g)];
  const scriptMatches = [...rawHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const placeholders = [];

  for (const m of styleMatches) {
    const code = (await transform(m[1], { loader: "css", minify: true, target: ["chrome110", "firefox115", "safari16"] })).code.trim();
    style.push(sha(code));
    const token = `__RL_PIN_STYLE_${placeholders.length}__`;
    placeholders.push([token, `<style>${code}</style>`]);
    out = out.replace(m[0], () => token);
  }
  for (const m of scriptMatches) {
    const code = (await transform(m[1], { loader: "js", minify: true, target: "es2022" })).code.trim();
    if (/<\/script/i.test(code)) throw Error("Inline script contains </script, which breaks HTML parsing");
    if (/<!--/.test(code) && /<script/i.test(code)) throw Error("Inline script contains both <!-- and <script");
    script.push(sha(code));
    const token = `__RL_PIN_SCRIPT_${placeholders.length}__`;
    placeholders.push([token, `<script>${code}</script>`]);
    out = out.replace(m[0], () => token);
  }

  out = out.replace(/\n\s*\n/g, "\n");
  for (const [token, block] of placeholders) {
    out = out.replace(token, () => block);
  }

  const csp = cspFor({ style, script, connectSrc });
  const metaMarker = '<meta name="color-scheme" content="light dark">';
  if (!out.includes(metaMarker)) throw Error(`Page is missing required ${metaMarker}`);
  out = out.replace(
    metaMarker,
    `${metaMarker}\n<meta http-equiv="Content-Security-Policy" content="${csp.join("; ")}">`,
  );
  return { out, style, script, csp };
}

const COMMON_FORBIDDEN_SINKS = [
  /\bzod\b/,
  /\binnerHTML\b/,
  /\bouterHTML\b/,
  /\binsertAdjacentHTML\b/,
  /\bdocument\.write\b/,
  /\bsrcdoc\b/,
];

const READER_FORBIDDEN_SINKS = [
  ...COMMON_FORBIDDEN_SINKS,
  /\bDOMParser\b/,
  /\bparseHTMLUnsafe\b/,
  /\bsetHTMLUnsafe\b/,
  /\bcreateContextualFragment\b/,
  /\bfetch\s*\(/,
  /\bXMLHttpRequest\b/,
  /\bsendBeacon\b/,
  /\blocalStorage\b/,
  /\bsessionStorage\b/,
  /\bindexedDB\b/,
  /\bdocument\.cookie\b/,
];

// 1. Main page
const indexRaw = readFileSync("index.html", "utf8").replace(/{{(\w+)}}/g, (_, key) => {
  if (!/^[0-9.]+$/.test(String(values[key]))) throw Error(`Invalid site value: ${key}`);
  return values[key];
});
const indexPinned = await pin(indexRaw);
const siteStyleTag = indexPinned.out.match(/<style>.*?<\/style>/s)[0];
const themeCss = buildThemeOverrideCss(indexRaw);

// 2. Evidence index (reuses main site stylesheet; no script, no fetches)
const evidenceCsp = cspFor({ style: [indexPinned.style[0]], script: [], connectSrc: "'none'" });
const evidenceHtml = evidencePage(reg, evidenceCsp.join("; "), siteStyleTag);

// 3. Report summary viewer (/view/): bundle browser-only decoder + DOM renderer (no zod, no HTML sinks)
const viewBundle = await build({
  entryPoints: ["view.client.ts"],
  bundle: true,
  write: false,
  format: "iife",
  minify: true,
  target: "es2022",
});
const viewScript = viewBundle.outputFiles[0].text.trim();
for (const re of COMMON_FORBIDDEN_SINKS) {
  if (re.test(viewScript)) throw Error(`Viewer bundle failed safety check: matched ${re}`);
}
const viewPinned = await pin(viewPage({ siteStyle: siteStyleTag, script: viewScript }), { connectSrc: "'none'" });

// 4. Ephemeral Markdown & HTML reader (/read/): DOM-free parse + allowlist DOM builder, zero network/storage
const readBundle = await build({
  entryPoints: ["read.client.ts"],
  bundle: true,
  write: false,
  format: "iife",
  minify: true,
  target: "es2022",
});
const readScript = readBundle.outputFiles[0].text.trim();
for (const re of READER_FORBIDDEN_SINKS) {
  if (re.test(readScript)) throw Error(`Reader bundle failed safety check: matched ${re}`);
}
const readPinned = await pin(readPage({ siteStyle: siteStyleTag, themeCss, script: readScript }), { connectSrc: "'none'" });

// Union of all page hashes for the single _headers CSP (Cloudflare comma-joins multiple matching rules,
// which enforces BOTH policies simultaneously; one union header + per-page <meta> keeps each page tight).
const unionStyle = [...new Set([...indexPinned.style, ...viewPinned.style, ...readPinned.style])];
const unionScript = [...new Set([...indexPinned.script, ...viewPinned.script, ...readPinned.script])];
const headerCsp = [...cspFor({ style: unionStyle, script: unionScript }), "frame-ancestors 'none'"].join("; ");

const SECURITY = `  Content-Security-Policy: ${headerCsp}
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Strict-Transport-Security: max-age=31536000
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Resource-Policy: same-origin
`;

const headersFor = (base) => `# Generated by apps/site/build.mjs — do not edit by hand.
${base ? `${base}\n${SECURITY}` : ""}${base}/*
${SECURITY}${base}/
  Cache-Control: no-cache
${base}/evidence/
  Cache-Control: no-cache
${base}/view/
  Cache-Control: no-cache
${base}/read/
  Cache-Control: no-cache
${base}/assets/*
  Cache-Control: public, max-age=86400, stale-while-revalidate=604800
`;

/** Write the site into `dir`, nested under `base` when it is served from a sub-path. */
function emit(dir, base = "") {
  const root = `${dir}${base}`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  writeFileSync(`${root}/index.html`, indexPinned.out);
  mkdirSync(`${root}/evidence`, { recursive: true });
  writeFileSync(`${root}/evidence/index.html`, evidenceHtml);
  mkdirSync(`${root}/view`, { recursive: true });
  writeFileSync(`${root}/view/index.html`, viewPinned.out);
  mkdirSync(`${root}/read`, { recursive: true });
  writeFileSync(`${root}/read/index.html`, readPinned.out);
  writeFileSync(`${dir}/_headers`, headersFor(base));
  cpSync("assets", `${root}/assets`, { recursive: true });
  writeLicenses(root, ["entities", "htmlparser2", "marked"]);
  // Crawlers read robots.txt only at the origin root, so a copy under a sub-path would do nothing.
  if (!base) cpSync("robots.txt", `${root}/robots.txt`);
}

emit("dist");
// The deployed copy lives at https://camasuvi.net/readability/ (see wrangler.jsonc).
emit("dist-deploy", "/readability");
console.log(
  `site: ${indexRaw.length} → ${indexPinned.out.length} bytes (index.html), view: ${viewPinned.out.length} bytes, read: ${readPinned.out.length} bytes, CSP pinned to ${unionStyle.length} style + ${unionScript.length} script hash(es)`,
);
