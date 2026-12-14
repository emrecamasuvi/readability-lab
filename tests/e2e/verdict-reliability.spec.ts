// Verdict reliability in a real browser: content that disappears at 320px, contrast of active
// controls and per-scenario contrast, capped checks that must not pass silently, and
// comparisons that claim a fix only with re-measured passing evidence.
import { expect, test } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inspectorSource, inspectUrl } from "../../packages/cli/dist/index.js";
import { compareReports, gate } from "../../packages/core/dist/index.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const fx = (n: string) => resolve(here, "../../fixtures/verdicts", n);
type Fnd = { kind: string; ruleId: string; scenarioId: string; title: string; element: { selector: string } | null };
type Obs = { metric: string; scenarioId: string; value: unknown; details: Record<string, unknown> };
const TODAY = "2026-12-13";
const SC = ["text-spacing", "reflow-320", "zoom-200"] as const;
const status = (r: { findings: Fnd[]; policy: unknown }) => gate(r.findings as never, r.policy as never, TODAY).status;

const HEAD = '<!doctype html><html lang="en"><meta charset="utf-8"><style>body{background:#fff;color:#000;font:18px/1.5 Arial,sans-serif}article{max-width:540px}p{margin:0 0 .8em}</style><article id="a">';
const P = "<p>Every resident must submit an application before the deadline, using an original copy of the form and the registration number.</p>";
const BAD = '<p id="warning" style="color:#ddd">Applications close on Monday.</p>';
const page = (path: string, body: string) => {
  writeFileSync(path, `${HEAD}${body}</article></html>`);
  return path;
};
const check = async (target: string, opts: Record<string, unknown> = {}) => (await inspectUrl({ target, selector: "#a", ...opts })).report;

test.describe("content at 320 CSS px", () => {
  const reflow = async (file: string) => (await check(fx(file), { scenarios: [...SC] })).findings.filter((f: Fnd) => f.ruleId === "reflow");

  test("a paragraph hidden by a media query is needs-review and named; the run is not a pass", async () => {
    const r = await check(fx("hide-deadline.html"), { scenarios: [...SC] });
    const lost = r.findings.filter((f: Fnd) => f.scenarioId === "reflow-320" && f.ruleId === "reflow");
    expect(lost.map((f: Fnd) => [f.kind, f.element?.selector])).toEqual([["needs-review", "#deadline"]]);
    expect(status(r)).toBe("warn");
    // No page text in the identity observation.
    const v = r.observations.find((o: Obs) => o.metric === "region.visibleText" && o.scenarioId === "reflow-320")!;
    expect(JSON.stringify(v)).not.toMatch(/deadline is noon/i);
  });
  test("a lost control label is needs-review", async () => {
    expect((await reflow("lost-control.html")).map((f: Fnd) => [f.kind, f.element?.selector])).toEqual([["needs-review", "#submit"]]);
  });
  test("a changed layout with identical text passes", async () => {
    expect((await reflow("layout-reorder.html")).map((f: Fnd) => f.kind)).toEqual(["pass"]);
  });
  test("text moved elsewhere in the region passes", async () => {
    expect((await reflow("moved-text.html")).map((f: Fnd) => f.kind)).toEqual(["pass"]);
  });
  test("text collapsed behind a disclosure control passes", async () => {
    expect((await reflow("disclosure.html")).map((f: Fnd) => f.kind)).toEqual(["pass"]);
  });
});

test.describe("contrast", () => {
  test("active control labels are measured; inactive controls are exempt", async () => {
    const r = await check(fx("control-contrast.html"));
    const failing = r.findings.filter((f: Fnd) => f.kind === "accessibility-failure").map((f: Fnd) => f.element?.selector);
    expect(failing.sort()).toEqual(["#pale", "#send"]);
    const cov = r.observations.find((o: Obs) => o.metric === "contrast.coverage")!;
    expect(cov.details.inactiveSkipped).toBe(2);
    expect(status(r)).toBe("fail");
  });
  test("a failure under a phone media query fails contrast for that scenario; reflow still passes", async () => {
    const r = await check(fx("phone-contrast.html"), { scenarios: ["reflow-320", "zoom-200"] });
    const at320 = r.findings.filter((f: Fnd) => f.scenarioId === "reflow-320");
    expect(at320.find((f: Fnd) => f.ruleId === "contrast-aa")).toMatchObject({ kind: "accessibility-failure", element: { selector: "#warning" } });
    expect(at320.find((f: Fnd) => f.ruleId === "reflow")?.kind).toBe("pass");
    // 640px zoom approximation does not match the phone query, so nothing is reported there.
    expect(r.findings.filter((f: Fnd) => f.scenarioId === "zoom-200" && f.ruleId === "contrast-aa")).toEqual([]);
    expect(r.findings.find((f: Fnd) => f.ruleId === "contrast-aa" && f.scenarioId === "baseline")?.kind).toBe("pass");
    expect(status(r)).toBe("fail");
  });
  test("page length does not change the verdict: failures past element 400 and after 80 unresolved samples are kept", async ({}, info) => {
    const long = await check(page(info.outputPath("long.html"), P.repeat(1200) + BAD));
    expect(long.findings.find((f: Fnd) => f.element?.selector === "#warning")?.kind).toBe("accessibility-failure");
    const many = await check(page(info.outputPath("many.html"), P + '<p style="background:linear-gradient(#fff,#fff)">Amber</p>'.repeat(90) + BAD));
    expect(many.findings.find((f: Fnd) => f.element?.selector === "#warning")?.kind).toBe("accessibility-failure");
    const unresolved = many.observations.filter((o: Obs) => o.metric === "contrast.sample" && o.scenarioId === "baseline" && (o as unknown as { status: string }).status === "unknown");
    expect(unresolved.reduce((n: number, o: Obs) => n + Number(o.details.elementCount ?? 1), 0)).toBe(90);
    expect(status(many)).toBe("fail");
  });
});

test.describe("capped checks", () => {
  test("beyond the hit-test budget, failures are still hit-tested and the rest is reported as incomplete coverage", async ({ page: pw }, info) => {
    await pw.goto(pathToFileURL(page(info.outputPath("budget.html"), P.repeat(6) + BAD + '<p style="color:#555;background:linear-gradient(#fff,#fff)">Amber</p>')).href);
    await pw.addScriptTag({ content: inspectorSource() });
    const r = await pw.evaluate(() => {
      type S = { element: Element; status: string; ratio: number | null; layersVerified: boolean; elementCount: number };
      const api = (globalThis as unknown as { ReadabilityLabInspector: { sampleContrast: (el: Element, o: object) => { samples: S[]; coverage: Record<string, number> } } }).ReadabilityLabInspector;
      const res = api.sampleContrast(document.getElementById("a")!, { maxElements: 2 });
      return { coverage: res.coverage, samples: res.samples.map((s) => ({ id: s.element.id, status: s.status, layersVerified: s.layersVerified, n: s.elementCount, ratio: s.ratio })) };
    });
    expect(r.coverage).toMatchObject({ textElements: 8, computedOnly: 4, notChecked: 0 });
    expect(r.samples.find((s) => s.id === "warning")).toMatchObject({ status: "measured", layersVerified: true });
    expect(r.samples.find((s) => s.status === "unknown")).toBeTruthy();
    expect(r.samples.find((s) => s.layersVerified === false)).toMatchObject({ n: 4 });
  });
  test("a blocked spacing override beyond 3000 text elements is found", async ({}, info) => {
    const r = await check(page(info.outputPath("spacing.html"), "<p>" + "<span>Word </span>".repeat(3000) + '<span id="tight" style="letter-spacing:0!important">Not spaced</span></p>'), { scenarios: ["text-spacing"] });
    const ts = r.findings.filter((f: Fnd) => f.scenarioId === "text-spacing" && f.ruleId === "text-spacing");
    expect(ts.some((f: Fnd) => f.kind === "pass")).toBe(false);
    expect(ts.find((f: Fnd) => /did not apply/.test(f.title))?.kind).toBe("needs-review");
  });
  test("text beyond the line-measurement budget still changes content identity", async ({}, info) => {
    const a = await check(page(info.outputPath("a.html"), P.repeat(400) + "<p>Offices close on Monday.</p>"));
    const b = await check(page(info.outputPath("b.html"), P.repeat(400) + "<p>Offices close on Friday.</p>"));
    expect(a.observations.find((o: Obs) => o.metric === "layout.lineCount")?.details.truncated).toBe(true);
    expect(compareReports(a, b).comparable).toBe(false);
  });
  test("a changed heading or action label makes reports non-comparable", async ({}, info) => {
    const a = await check(page(info.outputPath("keep.html"), `<h1>Review your subscription</h1>${P}<button>Keep subscription</button>`));
    const b = await check(page(info.outputPath("cancel.html"), `<h1>Cancel your subscription</h1>${P}<button>Cancel subscription</button>`));
    const cmp = compareReports(a, b);
    expect(cmp.comparable).toBe(false);
    expect(cmp.conditionDifferences.join(" ")).toMatch(/Visible text differs/);
  });
});

test.describe("comparison", () => {
  let before: Awaited<ReturnType<typeof check>>;
  test.beforeAll(async ({}, info) => {
    before = await check(page(info.outputPath("before.html"), P + BAD));
  });
  test("a genuine colour fix is resolved", async ({}, info) => {
    const after = await check(page(info.outputPath("fixed.html"), P + BAD.replace("#ddd", "#333")));
    const cmp = compareReports(before, after);
    expect(cmp.findingsResolved.map((f: Fnd) => f.element?.selector)).toEqual(["#warning"]);
    expect(cmp.findingsUnverified).toEqual([]);
  });
  test("an unchanged look that becomes unmeasurable is not a fix", async ({}, info) => {
    const after = await check(page(info.outputPath("gradient.html"), P + BAD.replace("color:#ddd", "color:#ddd;background-image:linear-gradient(#fff,#fff)")));
    const cmp = compareReports(before, after);
    expect(cmp.findingsResolved).toEqual([]);
    expect(cmp.findingsUnverified.map((u: { finding: Fnd }) => u.finding.element?.selector)).toEqual(["#warning"]);
  });
  test("disabling the rule is not a fix", async ({}, info) => {
    const after = await check(page(info.outputPath("same.html"), P + BAD), { policy: { format: "readability-lab/policy", formatVersion: 1, disabledRules: ["contrast-aa"] } });
    const cmp = compareReports(before, after);
    expect(cmp.findingsResolved).toEqual([]);
    expect(cmp.findingsUnverified[0]?.reason).toMatch(/disabled/);
  });
  test("a different viewport leaves findings untested", async ({}, info) => {
    const after = await check(page(info.outputPath("fixed-vp.html"), P + BAD.replace("#ddd", "#333")), { viewport: { width: 800, height: 600, deviceScaleFactor: 1 } });
    const cmp = compareReports(before, after);
    expect(cmp.findingsResolved).toEqual([]);
    expect(cmp.findingsUntested.length).toBe(1);
  });
  test("restoring content at 320px resolves the review finding; deleting it does not", async ({}, info) => {
    const deadline = '<p id="deadline">The deadline is noon Monday.</p>';
    const b = await check(page(info.outputPath("hidden.html"), `<style>@media (max-width:400px){#deadline{display:none}}</style>${P}${deadline}`), { scenarios: ["reflow-320"] });
    expect(b.findings.find((f: Fnd) => f.scenarioId === "reflow-320")?.kind).toBe("needs-review");
    const restored = await check(page(info.outputPath("restored.html"), `${P}${deadline}`), { scenarios: ["reflow-320"] });
    expect(compareReports(b, restored).findingsResolved.map((f: Fnd) => f.element?.selector)).toEqual(["#deadline"]);
    const deleted = compareReports(b, await check(page(info.outputPath("deleted.html"), P), { scenarios: ["reflow-320"] }));
    expect(deleted.findingsResolved).toEqual([]);
    expect(deleted.findingsUnverified.length).toBeGreaterThan(0);
  });
});

test("a hidden container with a closed disclosure still loses its deadline", async ({}, info) => {
  const body = `<style>@media(max-width:400px){#sidebar{display:none}}</style>${P}
    <aside id="sidebar"><p>Appeals close on Friday.</p><details><summary>More</summary><p>Details</p></details></aside>`;
  const r = await check(page(info.outputPath("hidden.html"), body), { scenarios: ["reflow-320"] });
  expect(r.findings.find((f: Fnd) => f.ruleId === "reflow")).toMatchObject({ kind: "needs-review", element: { selector: "#sidebar" } });
});

test("a hidden toggle cannot excuse a missing panel", async ({}, info) => {
  const body = `${P}<button hidden aria-expanded="false" aria-controls="panel">More</button>
    <style>@media(max-width:400px){#panel{display:none}}</style><p id="panel">Appeals close on Friday.</p>`;
  const r = await check(page(info.outputPath("toggle.html"), body), { scenarios: ["reflow-320"] });
  expect(r.findings.find((f: Fnd) => f.ruleId === "reflow")).toMatchObject({ kind: "needs-review", element: { selector: "#panel" } });
});

test("disabled fieldsets exempt controls and their labels except in the first legend", async ({}, info) => {
  const body = `${P}<style>input,label{background:white;color:#ddd}</style><fieldset disabled>
    <legend><input id="live" type="submit" value="Enable"></legend>
    <input type="submit" value="Send"><label for="name">Name</label><input id="name" value="A"></fieldset>`;
  const r = await check(page(info.outputPath("fieldset.html"), body));
  expect(r.findings.filter((f: Fnd) => f.kind === "accessibility-failure").map((f: Fnd) => f.element?.selector)).toEqual(["#live"]);
  expect(r.observations.find((o: Obs) => o.metric === "contrast.coverage")?.details).toMatchObject({ inactiveSkipped: 2, formFieldsNotMeasured: 0 });
});
