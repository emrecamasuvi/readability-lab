import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const sha = (code: string) => `'sha256-${createHash("sha256").update(code, "utf8").digest("base64")}'`;

function parseDirectives(csp: string): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const part of csp.split(";")) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;
    map.set(tokens[0]!, new Set(tokens.slice(1)));
  }
  return map;
}

describe("site _headers and per-page CSP alignment", () => {
  it("emits a single union CSP header covering every emitted page's inline hashes", () => {
    const headers = readFileSync(resolve(root, "apps/site/dist-deploy/_headers"), "utf8");
    const blocks = new Map<string, string[]>();
    let cur = "";
    for (const raw of headers.split("\n")) {
      const line = raw.trimEnd();
      if (!line || line.startsWith("#")) continue;
      if (!line.startsWith(" ")) {
        cur = line.trim();
        if (!blocks.has(cur)) blocks.set(cur, []);
      } else if (cur) {
        blocks.get(cur)!.push(line.trim());
      }
    }

    // No sub-path under /readability/* may add a second CSP header (Cloudflare comma-joins matching CSPs).
    const cspRules = [...blocks.entries()].filter(([path, lines]) => path.startsWith("/readability") && lines.some((l) => l.startsWith("Content-Security-Policy:")));
    expect(cspRules.map(([p]) => p).sort()).toEqual(["/readability", "/readability/*"]);
    for (const [, lines] of cspRules) {
      expect(lines.filter((l) => l.startsWith("Content-Security-Policy:"))).toHaveLength(1);
    }

    const headerCspLine = blocks.get("/readability/*")!.find((l) => l.startsWith("Content-Security-Policy:"))!.slice("Content-Security-Policy:".length).trim();
    const headerDirs = parseDirectives(headerCspLine);
    expect(headerDirs.get("require-trusted-types-for")?.has("'script'")).toBe(true);
    expect(headerDirs.get("trusted-types")?.has("'none'")).toBe(true);
    expect(headerDirs.get("font-src")?.has("'self'")).toBe(true);

    for (const rel of ["index.html", "evidence/index.html", "view/index.html", "read/index.html"]) {
      const html = readFileSync(resolve(root, "apps/site/dist-deploy/readability", rel), "utf8");
      const metaMatch = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html);
      expect(metaMatch, rel).toBeTruthy();
      const metaDirs = parseDirectives(metaMatch![1]!);
      expect(metaDirs.get("font-src")?.has("'self'"), `${rel} meta font-src`).toBe(true);

      for (const m of html.matchAll(/<style>([\s\S]*?)<\/style>/g)) {
        const h = sha(m[1]!);
        expect(metaDirs.get("style-src")?.has(h), `${rel} meta style-src missing hash`).toBe(true);
        expect(headerDirs.get("style-src")?.has(h), `${rel} _headers style-src missing hash`).toBe(true);
      }
      for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
        const h = sha(m[1]!);
        expect(metaDirs.get("script-src")?.has(h), `${rel} meta script-src missing hash`).toBe(true);
        expect(headerDirs.get("script-src")?.has(h), `${rel} _headers script-src missing hash`).toBe(true);
      }
    }

    const viewHtml = readFileSync(resolve(root, "apps/site/dist-deploy/readability/view/index.html"), "utf8");
    const viewCsp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(viewHtml)?.[1] ?? "";
    expect(parseDirectives(viewCsp).get("connect-src")?.has("'none'")).toBe(true);
    const viewScript = viewHtml.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? "";
    expect(viewScript.length).toBeGreaterThan(100);
    for (const forbidden of [/\bzod\b/, /\binnerHTML\b/, /\bouterHTML\b/, /\binsertAdjacentHTML\b/, /\bdocument\.write\b/, /\bsrcdoc\b/]) {
      expect(viewScript).not.toMatch(forbidden);
    }

    const readHtml = readFileSync(resolve(root, "apps/site/dist-deploy/readability/read/index.html"), "utf8");
    const readCsp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(readHtml)?.[1] ?? "";
    expect(parseDirectives(readCsp).get("connect-src")?.has("'none'")).toBe(true);
    const readScript = readHtml.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? "";
    expect(readScript.length).toBeGreaterThan(100);
    for (const forbidden of [
      /\bzod\b/,
      /\binnerHTML\b/,
      /\bouterHTML\b/,
      /\binsertAdjacentHTML\b/,
      /\bdocument\.write\b/,
      /\bsrcdoc\b/,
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
    ]) {
      expect(readScript).not.toMatch(forbidden);
    }

    const licenses = readFileSync(resolve(root, "apps/site/dist-deploy/readability/THIRD-PARTY-LICENSES.txt"), "utf8");
    expect(licenses).toContain("@fontsource-variable/atkinson-hyperlegible-next");
    expect(licenses).toContain("@fontsource-variable/literata");
  });
});
