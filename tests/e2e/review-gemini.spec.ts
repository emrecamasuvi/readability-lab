// Regressions from an independent review (0.1.1): measurements on shadow DOM, display:contents,
// right-to-left and scaled content; hostile pages; request guarding across redirects.
import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inspectorSource, inspectUrl } from "../../packages/cli/dist/index.js";
import { gate } from "../../packages/core/dist/index.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const bin = resolve(here, "../../packages/cli/bin/rlab.mjs");
type Api = typeof import("../../packages/inspector/src/index.js");
type Obs = { metric: string; value: unknown; status: string; scenarioId: string; unknownReason: string | null; element: { selector: string } | null };
type Fnd = { kind: string; ruleId: string; scenarioId: string; title: string; element: { selector: string } | null };

async function load(page: Page, html: string, viewport = { width: 1000, height: 700 }) {
  await page.setViewportSize(viewport);
  await page.setContent(html);
  await page.addScriptTag({ content: inspectorSource() });
}
const contrast = (page: Page, selector = "#m") =>
  page.evaluate((sel) => {
    const api = (globalThis as unknown as { ReadabilityLabInspector: Api }).ReadabilityLabInspector;
    const obs = api.inspect({ selector: sel }).observations.filter((o) => o.metric === "contrast.sample");
    return Object.fromEntries(obs.map((o) => [o.element?.selector ?? "?", { status: o.status, ratio: typeof o.value === "number" ? Math.round(o.value * 100) / 100 : null, reason: o.unknownReason }]));
  }, selector);
const page1 = (body: string, head = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>body{margin:20px;background:#fff;color:#111;font:16px/1.5 Arial,sans-serif}${head}</style></head><body>${body}</body></html>`;
const file = (html: string) => {
  const f = join(mkdtempSync(join(tmpdir(), "rl-rev-")), "page.html");
  writeFileSync(f, html);
  return f;
};

test("contrast is measured inside open shadow roots and for display:contents text", async ({ page }) => {
  await load(page, page1(`<main id="m"><x-card></x-card><p><span id="dc-ok" style="display:contents">Readable inline text here.</span></p><p><span id="dc-fail" style="display:contents;color:#ccc">Pale inline text here.</span></p></main>
    <script>customElements.define("x-card", class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: "open" }).innerHTML = '<p id="sh-ok" style="color:#111">Dark text in a shadow root.</p><p id="sh-fail" style="color:#ccc">Pale text in a shadow root.</p>'; } });</script>`));
  const c = await contrast(page);
  // #sh-ok and the dark display:contents text share one passing group; the failures are listed individually.
  expect(c["#sh-fail"]).toMatchObject({ status: "measured", ratio: 1.61 });
  expect(Object.entries(c).filter(([, v]) => v.status === "unknown")).toEqual([]);
  expect(Object.values(c).filter((v) => v.status === "measured" && v.ratio !== null && v.ratio < 4.5).length).toBe(2);
  expect(Object.values(c).some((v) => v.status === "measured" && v.ratio !== null && v.ratio > 15)).toBe(true);
});

test("unslotted light-DOM text is not sampled; text below the fold of a scroll container is measured", async ({ page }) => {
  await load(page, page1(`<main id="m"><no-slot>Unslotted fallback text that is never rendered.</no-slot>
    <div id="scroller" style="height:120px;overflow:auto"><p style="height:200px">First paragraph in the scroller.</p><p id="below-fold" style="color:#bbb">Pale text below the fold.</p></div>
    <div style="height:200px;background:#eee">Sibling block under the scroller.</div></main>
    <script>customElements.define("no-slot", class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: "open" }).innerHTML = "<p>Shadow text.</p>"; } });</script>`));
  await page.evaluate(() => (document.getElementById("scroller")!.scrollTop = 7));
  const c = await contrast(page);
  expect(Object.keys(c).some((k) => k.includes("no-slot") && c[k]!.status === "unknown")).toBe(false);
  expect(c["#below-fold"]).toMatchObject({ status: "measured" });
  expect(c["#below-fold"]!.ratio).toBeLessThan(4.5);
  // The container's own scroll position is put back.
  expect(await page.evaluate(() => document.getElementById("scroller")!.scrollTop)).toBe(7);
});

test("lines: a footnote marker stays on its line, and an invalid lang attribute does not break measurement", async ({ page }) => {
  await load(page, `<!doctype html><html lang="en_US"><head><meta charset="utf-8"><style>body{margin:20px;font:16px/1.5 Arial,sans-serif} sup{position:relative;top:-0.5em;font-size:75%;line-height:0}</style></head><body><main id="m"><p id="p-sup">Alpha beta gamma delta<sup>1</sup> epsilon zeta eta theta<br>Second line of this paragraph, which is the final one.</p></main></body></html>`);
  const r = await page.evaluate(() => {
    const api = (globalThis as unknown as { ReadabilityLabInspector: Api }).ReadabilityLabInspector;
    const m = document.getElementById("m")!;
    const lines = api.measureLines(m).lines.map((l) => l.chars);
    const fit = api.applySettings(m, { measure: { value: 40, unit: "cpl" } });
    return { lines, fitted: fit.css.includes("max-width") };
  });
  expect(r.lines).toEqual([46, 54]); // the marker counts as one character on the first line
  expect(r.fitted).toBe(true);
});

test("clipping: the same box reports the same hidden text inside transform: scale()", async ({ page }) => {
  const box = (id: string) => `<div id="${id}" style="width:280px;height:60px;overflow:hidden;border:3px solid #999;font:16px/20px Arial">${"Words that keep going well past the three lines this box can show. ".repeat(3)}</div>`;
  await load(page, page1(`<main id="m">${box("plain")}<div style="transform:scale(1.5);transform-origin:0 0;margin-top:20px">${box("scaled")}</div></main>`));
  const hidden = await page.evaluate(() => {
    const api = (globalThis as unknown as { ReadabilityLabInspector: Api }).ReadabilityLabInspector;
    const c = api.findClipping(document.getElementById("m")!).clipped;
    return Object.fromEntries(c.map((x) => [x.element.id, x.hiddenChars]));
  });
  expect(hidden.plain).toBeGreaterThan(0);
  expect(hidden.scaled).toBe(hidden.plain);
});

test("text spacing: a paragraph that holds its text in a span is still checked for paragraph spacing", async ({ page }) => {
  await load(page, page1(`<main id="m"><p id="p-span" style="margin-bottom:0px !important"><span>Text held by an inline child.</span></p><p>Ordinary paragraph.</p></main>`));
  const r = await page.evaluate(() => {
    const api = (globalThis as unknown as { ReadabilityLabInspector: Api }).ReadabilityLabInspector;
    const { undo } = api.applyTextSpacing(document);
    const v = api.verifyTextSpacing(document.getElementById("m")!);
    undo();
    return v.notApplied.map((n) => `${n.element.id}:${n.property}`);
  });
  expect(r).toEqual(["p-span:margin-bottom"]);
});

test("reflow: overflow on a right-to-left page is attributed and fails; a vertical page is reported as not assessed", async () => {
  const rtl = await inspectUrl({ target: file(`<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{margin:8px;font:16px/1.5 sans-serif}</style></head><body><main id="m"><p id="wide-rtl" style="width:520px">نص عربي طويل يتجاوز عرض الشاشة ويجبر الصفحة على التمرير أفقيا عند العرض الضيق.</p></main></body></html>`), selector: "#m", scenarios: ["reflow-320"] });
  const rf = (rtl.report.findings as Fnd[]).filter((f) => f.scenarioId === "reflow-320");
  expect(rf.find((f) => f.kind === "accessibility-failure")?.element?.selector).toBe("#wide-rtl");
  expect(gate(rtl.report.findings, undefined, "2026-11-30").status).toBe("fail");

  const vertical = await inspectUrl({ target: file(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{writing-mode:vertical-rl;height:240px;margin:8px;font:16px/1.8 serif}</style></head><body><main id="m">${"<p>吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。何でも薄暗いじめじめした所でニャーニャー泣いていた事だけは記憶している。</p>".repeat(6)}</main></body></html>`), selector: "#m", scenarios: ["reflow-320"] });
  const vf = (vertical.report.findings as Fnd[]).filter((f) => f.scenarioId === "reflow-320");
  expect(vf.map((f) => f.kind)).toContain("unsupported-check");
  expect(vf.some((f) => f.title.includes("cause not attributed") || f.kind === "pass")).toBe(false);
});

test("a page cannot fake its own results by defining the inspector's global", async () => {
  const spoof = file(`<!doctype html><html lang="en"><head><meta charset="utf-8"><style>body{background:#fff;font:16px/1.5 Arial}</style>
    <script>
      const fake = (o) => ({ region: { selector: "#m", method: "explicit-selector", candidates: [], error: null }, page: { url: location.href, title: "x", viewport: { width: 1, height: 1, deviceScaleFactor: 1 }, fontsStatus: "loaded", userAgent: "x", readyState: "complete" },
        observations: [{ id: "a", metric: "scenario.completed", value: true, unit: null, status: "measured", method: "fake", scenarioId: "baseline", element: null, distribution: null, unknownReason: null, details: {} },
                       { id: "b", metric: "contrast.sample", value: 21, unit: "ratio", status: "measured", method: "fake", scenarioId: "baseline", element: null, distribution: null, unknownReason: null, details: { large: false, fg: "#000", bg: "#fff" } }] });
      window.ReadabilityLabInspector = { findRegion: () => ({ element: document.body, selector: "#m", method: "explicit-selector", error: null }), applySettings: () => null, inspect: fake, inspectWithTextSpacing: fake };
    </script></head><body><main id="m"><p style="color:#f5f5f5">${"Nearly invisible text on a white page. ".repeat(8)}</p></main></body></html>`);
  const { report } = await inspectUrl({ target: spoof, selector: "#m", scenarios: [] });
  const failures = (report.findings as Fnd[]).filter((f) => f.kind === "accessibility-failure" && f.ruleId === "contrast-aa");
  expect(failures.length).toBe(1);
  expect(gate(report.findings, undefined, "2026-11-30").status).toBe("fail");
  expect((report.observations as Obs[]).some((o) => o.method === "fake" as never)).toBe(false);
});

test("the request guard sees every redirect hop before it is sent", async () => {
  let internalHits = 0;
  const internal = createServer((_q, res) => { internalHits++; res.writeHead(200, { "content-type": "text/html" }).end("<title>INTERNAL-SECRET</title><main><p>secret</p></main>"); });
  const outer = createServer((q, res) => {
    if (q.url === "/hop") return res.writeHead(302, { location: `http://127.0.0.1:4395/admin` }).end();
    res.writeHead(200, { "content-type": "text/html" }).end(`<main id="m"><p>${"Public prose. ".repeat(30)}</p><img src="http://127.0.0.1:4395/pixel.png"></main>`);
  });
  await new Promise<void>((ok) => internal.listen(4395, "127.0.0.1", ok));
  await new Promise<void>((ok) => outer.listen(4396, "127.0.0.1", ok));
  const guard = (url: string) => (new URL(url).port === "4395" ? "test: internal service" : null);
  try {
    // The page itself redirects to the blocked address: nothing is requested there and no title leaks.
    const hop = await inspectUrl({ target: "http://127.0.0.1:4396/hop", scenarios: ["text-spacing"], requestGuard: guard });
    expect(hop.operationalErrors.join(" ")).toContain("Blocked by the network policy");
    expect(hop.operationalErrors.length).toBe(1); // later scenarios are skipped once the page cannot be opened
    expect(JSON.stringify(hop.report)).not.toContain("INTERNAL-SECRET");
    // A subresource to the blocked address is dropped; the page is still measured and the report says so.
    const sub = await inspectUrl({ target: "http://127.0.0.1:4396/", selector: "#m", scenarios: [], requestGuard: guard });
    expect(sub.operationalErrors).toEqual([]);
    expect(sub.report.uncertainty.join(" ")).toContain("blocked by the network policy");
    expect(internalHits).toBe(0);
  } finally {
    internal.close();
    outer.close();
  }
});

test("CLI rejects bad arguments with exit 2 and one line; compare creates its output folder", async () => {
  const run = (args: string[]) => {
    try {
      return { code: 0, out: execFileSync("node", [bin, ...args], { stdio: "pipe" }).toString() };
    } catch (e) {
      const err = e as { status: number; stderr: Buffer; stdout: Buffer };
      return { code: err.status, out: `${err.stdout}${err.stderr}` };
    }
  };
  const fx = resolve(here, "../../fixtures/article-balanced.html");
  for (const args of [["inspect", fx, "--viewport", "0x0"], ["inspect", fx, "--wait-ms", "Infinity"], ["claims", "--kind", "bogus"], ["inspect", fx, "--no-such-flag"], ["inspect"]]) {
    const r = run(args);
    expect(r.code, args.join(" ")).toBe(2);
    expect(r.out.trim().split("\n").length, r.out).toBe(1);
  }
  const dir = mkdtempSync(join(tmpdir(), "rl-cmp-"));
  expect(run(["inspect", fx, "--out", join(dir, "a")]).code).toBe(0);
  const out = join(dir, "missing", "deeper", "cmp.md");
  expect(run(["compare", join(dir, "a/report.json"), join(dir, "a/report.json"), "--out", out]).code).toBe(0);
  expect(existsSync(out)).toBe(true);
  for (const cmd of ["inspect", "check", "share", "install-browser", "compare", "recipe", "claims", "claim", "registry"]) {
    for (const flag of ["--help", "-h"]) {
      const h = run([cmd, flag]);
      expect(h.code, `${cmd} ${flag}`).toBe(0);
      expect(h.out, `${cmd} ${flag}`).toContain(`rlab ${cmd}`);
    }
  }
  expect(run(["install-browser", "--browser", "safari"]).code).toBe(2);
  expect(run(["install-browser", "firefox", "--browser", "webkit"]).code).toBe(2);
  expect(run(["toString", "--help"]).code).toBe(2);
});
