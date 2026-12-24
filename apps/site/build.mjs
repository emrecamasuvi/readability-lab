// Production build: minifies inline CSS and JS per page, pins each page with its own <meta> CSP
// hashes (no 'unsafe-inline'), enforces Trusted Types, emits a single union CSP in _headers, and
// copies assets (including self-hosted variable fonts) to dist/ and dist-deploy/readability/.
import { createHash } from "node:crypto";
import { build, transform } from "esbuild";
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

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

const LATIN_RANGE = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
const LATIN_EXT_RANGE = "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF";

const FONT_FILES = [
  { pkg: "@fontsource-variable/atkinson-hyperlegible-next", file: "atkinson-hyperlegible-next-latin-wght-normal.woff2", family: "Atkinson Hyperlegible Next Variable", style: "normal", weight: "200 800", range: LATIN_RANGE },
  { pkg: "@fontsource-variable/atkinson-hyperlegible-next", file: "atkinson-hyperlegible-next-latin-ext-wght-normal.woff2", family: "Atkinson Hyperlegible Next Variable", style: "normal", weight: "200 800", range: LATIN_EXT_RANGE },
  { pkg: "@fontsource-variable/atkinson-hyperlegible-next", file: "atkinson-hyperlegible-next-latin-wght-italic.woff2", family: "Atkinson Hyperlegible Next Variable", style: "italic", weight: "200 800", range: LATIN_RANGE },
  { pkg: "@fontsource-variable/atkinson-hyperlegible-next", file: "atkinson-hyperlegible-next-latin-ext-wght-italic.woff2", family: "Atkinson Hyperlegible Next Variable", style: "italic", weight: "200 800", range: LATIN_EXT_RANGE },
  { pkg: "@fontsource-variable/literata", file: "literata-latin-wght-normal.woff2", family: "Literata Variable", style: "normal", weight: "200 900", range: LATIN_RANGE },
  { pkg: "@fontsource-variable/literata", file: "literata-latin-ext-wght-normal.woff2", family: "Literata Variable", style: "normal", weight: "200 900", range: LATIN_EXT_RANGE },
  { pkg: "@fontsource-variable/literata", file: "literata-latin-wght-italic.woff2", family: "Literata Variable", style: "italic", weight: "200 900", range: LATIN_RANGE },
  { pkg: "@fontsource-variable/literata", file: "literata-latin-ext-wght-italic.woff2", family: "Literata Variable", style: "italic", weight: "200 900", range: LATIN_EXT_RANGE },
];

// Local stand-ins shown until a web font arrives. `size` is the measured width of the web font's text relative to
// the local font's at that weight (Atkinson on evidence prose, Literata on the site's headings), so lines wrap in
// the same places before and after the swap. Weight changes each font's width differently, hence one face per weight.
// Do not combine with `font-size-adjust`, which would rescale these faces a second time.
const FALLBACK_FACES = [
  { family: "Atkinson Fallback", local: ["Arial"], weight: "400", size: 0.99, ascent: 0.984, descent: 0.316 },
  { family: "Atkinson Fallback", local: ["Arial"], weight: "500", size: 1.0205, ascent: 0.984, descent: 0.316 },
  { family: "Atkinson Fallback", local: ["Arial Bold", "Arial"], weight: "600 800", size: 0.97, ascent: 0.984, descent: 0.316 },
  { family: "Literata Fallback", local: ["Georgia"], weight: "400 500", size: 1.056, ascent: 1.177, descent: 0.308 },
  { family: "Literata Fallback", local: ["Georgia Bold", "Georgia"], weight: "600 900", size: 0.95, ascent: 1.177, descent: 0.308 },
  { family: "Literata Fallback", local: ["Georgia Italic", "Georgia"], style: "italic", weight: "400 900", size: 0.993, ascent: 1.177, descent: 0.308 },
];

function fallbackFaceCss({ family, local, style = "normal", weight, size, ascent, descent }) {
  const pct = (n) => `${(n * 100).toFixed(2)}%`;
  const src = local.map((name) => `local("${name}")`).join(",");
  // Vertical overrides are relative to the adjusted size, so divide it out to keep the web font's line box.
  return `@font-face{font-family:"${family}";font-style:${style};font-weight:${weight};src:${src};size-adjust:${pct(size)};ascent-override:${pct(ascent / size)};descent-override:${pct(descent / size)};line-gap-override:0%}`;
}

function fontFacesCss(prefix, files = FONT_FILES) {
  const faces = files.map(
    (f) => `@font-face{font-family:"${f.family}";font-style:${f.style};font-weight:${f.weight};font-display:swap;src:url("${prefix}${f.file}") format("woff2");unicode-range:${f.range}}`,
  );
  faces.push(...FALLBACK_FACES.map(fallbackFaceCss));
  return faces.join("\n");
}

function preloadTags(prefix, files) {
  return files
    .map((f) => `<link rel="preload" as="font" type="font/woff2" href="${prefix}${f.file}" crossorigin>`)
    .join("\n");
}

/** Preloads and font styles for a page that shows private text: it declares only `files` and loads them all at once. */
function privateFontHead(files) {
  return `${preloadTags("../assets/fonts/", files)}\n<style>${fontFacesCss("../assets/fonts/", files)}</style>`;
}

function cspFor({ style, script, connectSrc = "'self'" }) {
  const dirs = [
    "default-src 'none'",
    "img-src 'self' data:",
    "font-src 'self'",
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

// Minified @font-face stylesheets per directory depth (root `/` vs nested `/evidence/`, `/view/`, `/read/`).
const rootFontCss = (await transform(fontFacesCss("assets/fonts/"), { loader: "css", minify: true, target: ["chrome110", "firefox115", "safari16"] })).code.trim();
const nestedFontCss = (await transform(fontFacesCss("../assets/fonts/"), { loader: "css", minify: true, target: ["chrome110", "firefox115", "safari16"] })).code.trim();
const rootFontStyleTag = `<style>${rootFontCss}</style>`;
const nestedFontStyleTag = `<style>${nestedFontCss}</style>`;
const nestedFontHash = sha(nestedFontCss);

// Faces visible on first paint of the static pages; the browser fetches the others only if text needs them.
const FIRST_PAINT_FACES = FONT_FILES.filter((f) => f.file.includes("-latin-wght-") && !(f.style === "italic" && f.file.startsWith("atkinson")));
// /view/ sets only its own fixed heading text in italics; report text is always upright.
const VIEW_FACES = FONT_FILES.filter((f) => f.style === "normal" || FIRST_PAINT_FACES.includes(f));

// 1. Main page
const indexRaw = readFileSync("index.html", "utf8")
  .replace(/{{(\w+)}}/g, (_, key) => {
    if (!/^[0-9.]+$/.test(String(values[key]))) throw Error(`Invalid site value: ${key}`);
    return values[key];
  })
  .replace("<style>", () => `${preloadTags("assets/fonts/", FIRST_PAINT_FACES)}\n${rootFontStyleTag}\n<style>`);
const indexPinned = await pin(indexRaw);
const indexStyles = [...indexPinned.out.matchAll(/<style>.*?<\/style>/gs)].map((m) => m[0]);
const siteStyleTag = indexStyles[1];
const siteStyleHash = indexPinned.style[1];
const themeCss = buildThemeOverrideCss(indexRaw);

// 2. Evidence index (reuses main site stylesheet + nested font stylesheet; no script, no fetches)
const evidenceCsp = cspFor({ style: [nestedFontHash, siteStyleHash], script: [], connectSrc: "'none'" });
const evidenceHtml = evidencePage(reg, evidenceCsp.join("; "), `${preloadTags("../assets/fonts/", FIRST_PAINT_FACES)}\n${nestedFontStyleTag}\n${siteStyleTag}`);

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
const viewPinned = await pin(
  viewPage({ fontHead: privateFontHead(VIEW_FACES), siteStyle: siteStyleTag, script: viewScript }),
  { connectSrc: "'none'" },
);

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
const readPinned = await pin(
  readPage({ fontHead: privateFontHead(FONT_FILES), siteStyle: siteStyleTag, themeCss, script: readScript }),
  { connectSrc: "'none'" },
);

// Union of all page hashes for the single _headers CSP (Cloudflare comma-joins multiple matching rules,
// which enforces BOTH policies simultaneously; one union header + per-page <meta> keeps each page tight).
const unionStyle = [...new Set([...indexPinned.style, nestedFontHash, ...viewPinned.style, ...readPinned.style])];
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

// Assets keep stable names and a short lifetime on purpose. While a deploy rolls out, a request can reach the old
// version, and a 404 there gets the same Cache-Control: `immutable` would let browsers keep a missing file for a year.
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
  mkdirSync(`${root}/assets/fonts`, { recursive: true });
  for (const f of FONT_FILES) {
    copyFileSync(`node_modules/${f.pkg}/files/${f.file}`, `${root}/assets/fonts/${f.file}`);
  }
  writeLicenses(root, [
    "entities",
    "htmlparser2",
    "marked",
    "@fontsource-variable/atkinson-hyperlegible-next",
    "@fontsource-variable/literata",
  ]);
  // Crawlers read robots.txt only at the origin root, so a copy under a sub-path would do nothing.
  if (!base) cpSync("robots.txt", `${root}/robots.txt`);
}

emit("dist");
// The deployed copy lives at https://camasuvi.net/readability/ (see wrangler.jsonc).
emit("dist-deploy", "/readability");
console.log(
  `site: ${indexRaw.length} → ${indexPinned.out.length} bytes (index.html), view: ${viewPinned.out.length} bytes, read: ${readPinned.out.length} bytes, CSP pinned to ${unionStyle.length} style + ${unionScript.length} script hash(es)`,
);
