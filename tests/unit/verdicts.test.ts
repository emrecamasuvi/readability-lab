// Verdict reliability: content loss, per-scenario contrast, capped coverage and comparison.
// Browser-level counterparts live in tests/e2e/verdict-reliability.spec.ts.
import { describe, expect, it } from "vitest";
import { buildReport, compareReports, evaluate, gate, selectorHash, visibleTextChange, type Observation, type PolicyInput, type Scenario } from "../../packages/core/src/index.js";

let seq = 0;
const obs = (o: Partial<Observation> & Pick<Observation, "metric" | "value">): Observation => ({
  id: `${o.scenarioId ?? "baseline"}:${o.metric}:${++seq}`,
  unit: null,
  status: "measured",
  method: "test",
  scenarioId: "baseline",
  element: null,
  distribution: null,
  unknownReason: null,
  details: {},
  ...o,
});
const el = (selector: string) => ({ selector, box: null, textSample: null, matchedSelectors: [] });
const scen = (kind: Scenario["kind"], id: string = kind, fidelity: Scenario["fidelity"] = "real-browser"): Scenario => ({ id, label: id, kind, fidelity, description: id, viewport: null, appliedCss: null });
const done = (id: string) => obs({ metric: "scenario.completed", value: true, scenarioId: id });
const vt = (scenarioId: string, characters: number, multiset: string, extra: Record<string, unknown> = {}) =>
  obs({ metric: "region.visibleText", value: `fnv1a32:${multiset}:${characters}`, scenarioId, details: { characters, units: 2, multiset, disclosable: { multiset: "00000000", characters: 0, units: 0 }, hidden: [], hiddenTotal: 0, ...extra } });
const contrast = (value: number, scenarioId = "baseline", selector = "#t", details: Record<string, unknown> = {}, status: Observation["status"] = "measured") =>
  obs({ metric: "contrast.sample", value, status, scenarioId, element: el(selector), details: { fg: "#dddddd", bg: "#ffffff", large: false, elementCount: 1, layersVerified: true, ...details } });
const reflowOnly = (f: ReturnType<typeof evaluate>, id = "reflow-320") => f.filter((x) => x.scenarioId === id);

describe("content that disappears in a scenario", () => {
  const scenarios = [scen("baseline"), scen("reflow-320")];
  it("identical text in a different layout or order passes", () => {
    const f = evaluate({ observations: [done("reflow-320"), vt("baseline", 169, "aaaa0001"), vt("reflow-320", 169, "aaaa0001")], scenarios, viewportWidth: 1280 });
    expect(reflowOnly(f).map((x) => x.kind)).toEqual(["pass"]);
  });
  it("a hidden paragraph is needs-review (not a failure) and names the element", () => {
    const f = evaluate({
      observations: [done("reflow-320"), vt("baseline", 169, "aaaa0001"), vt("reflow-320", 126, "aaaa0002", { hidden: [{ selector: "#deadline", characters: 43, matchedSelectors: [], disclosure: false }], hiddenTotal: 1 })],
      scenarios,
      viewportWidth: 1280,
    });
    const r = reflowOnly(f);
    expect(r.map((x) => x.kind)).toEqual(["needs-review"]);
    expect(r[0]!.element?.selector).toBe("#deadline");
    expect(r[0]!.title).toMatch(/43 characters/);
    expect(gate(f, undefined, "2026-12-13").status).toBe("warn");
  });
  it("text that moved behind a disclosure control is not reported", () => {
    const f = evaluate({
      observations: [
        done("reflow-320"),
        vt("baseline", 169, "aaaa0001"),
        // The phone layout adds a 12-character toggle and collapses a 43-character panel behind it.
        vt("reflow-320", 138, "bbbb0002", { hidden: [{ selector: "#more", characters: 43, matchedSelectors: [], disclosure: true }], hiddenTotal: 1 }),
      ],
      scenarios,
      viewportWidth: 1280,
    });
    expect(reflowOnly(f).map((x) => x.kind)).toEqual(["pass"]);
  });
  it("hidden text not accounted for by disclosures is still reported", () => {
    const f = evaluate({ observations: [done("reflow-320"), vt("baseline", 169, "aaaa0001"), vt("reflow-320", 100, "bbbb0002", { hidden: [{ selector: "#more", characters: 43, matchedSelectors: [], disclosure: true }], hiddenTotal: 1 })], scenarios, viewportWidth: 1280 });
    expect(reflowOnly(f).map((x) => x.kind)).toEqual(["needs-review"]);
  });
  it("reports without visible-text observations are evaluated as before", () => {
    const f = evaluate({ observations: [done("reflow-320")], scenarios, viewportWidth: 1280 });
    expect(reflowOnly(f).map((x) => x.kind)).toEqual(["pass"]);
    expect(visibleTextChange([], "reflow-320")).toBeNull();
  });
});

describe("contrast in every measured scenario", () => {
  it("a phone-only failure fails contrast for that scenario while reflow still passes", () => {
    const f = evaluate({ observations: [done("reflow-320"), contrast(21, "baseline", "#t", { fg: "#000000" }), contrast(1.36, "reflow-320")], scenarios: [scen("baseline"), scen("reflow-320")], viewportWidth: 1280 });
    const r = reflowOnly(f);
    expect(r.find((x) => x.ruleId === "contrast-aa")).toMatchObject({ kind: "accessibility-failure", wcag: { criterion: "1.4.3" } });
    expect(r.find((x) => x.ruleId === "reflow")?.kind).toBe("pass");
    expect(gate(f, undefined, "2026-12-13").status).toBe("fail");
  });
  it("an approximation scenario yields needs-review, not a failure", () => {
    const f = evaluate({ observations: [done("zoom-200"), contrast(21, "baseline", "#t", { fg: "#000000" }), contrast(1.36, "zoom-200")], scenarios: [scen("baseline"), scen("zoom-200", "zoom-200", "approximation")], viewportWidth: 1280 });
    expect(reflowOnly(f, "zoom-200").find((x) => x.ruleId === "contrast-aa")).toMatchObject({ kind: "needs-review", verification: "approximation" });
  });
  it("a failure already reported at baseline is not repeated per scenario", () => {
    const f = evaluate({ observations: [done("reflow-320"), contrast(1.36), contrast(1.36, "reflow-320")], scenarios: [scen("baseline"), scen("reflow-320")], viewportWidth: 1280 });
    expect(f.filter((x) => x.ruleId === "contrast-aa" && x.kind === "accessibility-failure").map((x) => x.scenarioId)).toEqual(["baseline"]);
  });
  it("a failure computed without hit-testing is a lead for review, and its pass is not counted", () => {
    const f = evaluate({ observations: [contrast(1.36, "baseline", "#a", { layersVerified: false }), contrast(21, "baseline", "#b", { fg: "#000000", layersVerified: false })], scenarios: [scen("baseline")], viewportWidth: 1280 });
    expect(f.filter((x) => x.ruleId === "contrast-aa").map((x) => x.kind)).toEqual(["needs-review"]);
  });
  it("capped contrast coverage is incomplete, never a silent pass", () => {
    const cov = obs({ metric: "contrast.coverage", value: 1, details: { textElements: 401, layerChecked: 400, computedOnly: 1, notChecked: 0, formFieldsNotMeasured: 0 } });
    const f = evaluate({ observations: [contrast(21, "baseline", "#t", { fg: "#000000" }), cov], scenarios: [scen("baseline")], viewportWidth: 1280 });
    expect(f.find((x) => /fully checked for 400 of 401/.test(x.title))?.kind).toBe("needs-review");
    expect(gate(f, undefined, "2026-12-13").status).toBe("warn");
    expect(gate(f, { format: "readability-lab/policy", formatVersion: 1, failOn: ["accessibility-failure", "needs-review"] }, "2026-12-13").status).toBe("fail");
  });
  it("spacing overrides beyond the verification limit make text spacing incomplete", () => {
    const f = evaluate({ observations: [done("text-spacing"), obs({ metric: "scenario.overridesNotApplied", value: 0, scenarioId: "text-spacing", details: { checked: 20000, unchecked: 5, unverifiable: 0 } })], scenarios: [scen("baseline"), scen("text-spacing")], viewportWidth: 1280 });
    const ts = reflowOnly(f, "text-spacing");
    expect(ts.some((x) => x.kind === "pass")).toBe(false);
    expect(ts.find((x) => /verified for 20000 of 20005/.test(x.title))?.kind).toBe("needs-review");
  });
});

describe("comparison claims a fix only with re-measured passing evidence", () => {
  const env = { tool: "test", toolVersion: "0", browser: "chromium", browserVersion: "1", viewport: { width: 1280, height: 800, deviceScaleFactor: 1 } };
  const target = { url: "file:///x.html", regionSelector: "article", regionMethod: "explicit-selector" as const };
  const report = (observations: Observation[], policy?: PolicyInput, scenarios: Scenario[] = [scen("baseline")]) =>
    buildReport({ target, environment: env, scenarios, observations: [done("baseline"), vt("baseline", 155, "aaaa0001"), ...observations], policy });
  const before = report([contrast(1.36, "baseline", "#warning")]);
  const failing = (r: ReturnType<typeof report>) => r.findings.filter((f) => f.kind === "accessibility-failure").map((f) => f.title);

  it.each([1.36, 5.74])("keeps a new grouped scenario failure at %s:1 even if the first member already failed", (ratio) => {
    const sc = [scen("baseline"), scen("reflow-320")];
    const policy = { format: "readability-lab/policy", formatVersion: 1, conformanceTarget: "AAA" } as const;
    const pair = { fg: ratio < 4.5 ? "#dddddd" : "#666666" };
    const grouped = contrast(ratio, "reflow-320", "#first", { ...pair, elementCount: 2, memberHashes: [selectorHash("#first"), selectorHash("#last")] });
    const common = [contrast(ratio, "baseline", "#first", pair), done("reflow-320"), grouped];
    expect(failing(report(common, policy, sc))).toHaveLength(2);
    const repeated = report([...common, contrast(ratio, "baseline", "#last", pair)], policy, sc);
    expect(repeated.findings.filter((f) => f.scenarioId === "reflow-320" && f.kind === "accessibility-failure")).toHaveLength(0);
  });
  it.each(["reflow-320", "zoom-200"] as const)("requires a complete overflow measurement before confirming a %s fix", (scenarioId) => {
    const sc = [scen("baseline"), scen(scenarioId)];
    const run = (...extra: Observation[]) => report([done(scenarioId), vt(scenarioId, 155, "aaaa0001"), ...extra], undefined, sc);
    const page = obs({ scenarioId, metric: "overflow.pageHorizontal", value: false, details: { elementsTotal: 0, scrollingProseTotal: 0 } });
    const wide = obs({ scenarioId, metric: "overflow.horizontalElement", element: el("#wide"), value: 18 });
    const old = run({ ...page, value: true, details: { elementsTotal: 1, scrollingProseTotal: 0 } }, wide);
    for (const after of [
      run(), run({ ...page, status: "unknown", value: null, unknownReason: "vertical" }),
      run({ ...page, value: true }, obs({ scenarioId, metric: "overflow.pageHorizontalUnattributed", value: null, status: "unknown", unknownReason: "no cause" })),
      run({ ...page, value: true, details: { elementsTotal: 26, scrollingProseTotal: 0 } }, { ...wide, element: el("#other") }),
      run({ ...page, details: { elementsTotal: 0, scrollingProseTotal: 26 } }),
    ]) {
      const comparison = compareReports(old, after);
      expect(comparison.findingsResolved).toEqual([]);
      expect(comparison.findingsUnverified[0]?.finding.element?.selector).toBe("#wide");
    }
    expect(compareReports(old, run(page)).findingsResolved).toHaveLength(1);
  });
  it("a grouped failure needs passing measurements for every member", () => {
    const group = report([contrast(1.36, "baseline", "#first", { elementCount: 2, memberHashes: [selectorHash("#first"), selectorHash("#last")] })]);
    const fixed = contrast(12.6, "baseline", "#first", { fg: "#333333" });
    expect(compareReports(group, report([fixed])).findingsResolved).toEqual([]);
    expect(compareReports(group, report([fixed, contrast(12.6, "baseline", "#last")])).findingsResolved).toHaveLength(1);
  });
  it("a mobile failure still counts when there are no eligible labels at baseline", () => {
    const r = report([done("reflow-320"), contrast(1.36, "reflow-320")], undefined, [scen("baseline"), scen("reflow-320")]);
    expect(failing(r)).toHaveLength(1);
  });
  it("does not declare very short phone lines a pass or set a new minimum", () => {
    const findings = evaluate({ observations: [obs({ metric: "layout.cpl", value: 4 })], scenarios: [scen("baseline")], viewportWidth: 320 });
    expect(findings.filter((f) => f.ruleId === "cpl-range")).toEqual([]);
  });
  it("a genuine colour fix, measured for the same element, is resolved", () => {
    const after = report([contrast(12.6, "baseline", "#warning", { fg: "#333333" })]);
    const cmp = compareReports(before, after);
    expect(failing(before)).toHaveLength(1);
    expect(cmp.findingsResolved.map((f) => f.element?.selector)).toEqual(["#warning"]);
    expect(cmp.findingsUnverified).toEqual([]);
  });
  it("a fix confirmed through a grouped sample's member hashes is resolved", () => {
    const after = report([contrast(21, "baseline", "body > p", { fg: "#000000", elementCount: 7, otherSelectors: [], memberHashes: [selectorHash("body > p"), selectorHash("#warning")] })]);
    expect(compareReports(before, after).findingsResolved).toHaveLength(1);
  });
  it("an unknown after measurement is unverified, not resolved", () => {
    const after = report([contrast(Number.NaN, "baseline", "#warning", {}, "unknown")].map((o) => ({ ...o, value: null, unknownReason: "background image or gradient on p" })));
    const cmp = compareReports(before, after);
    expect(cmp.findingsResolved).toEqual([]);
    expect(cmp.findingsUnverified[0]?.reason).toMatch(/unknown/);
  });
  it("a disabled rule is unverified", () => {
    const after = report([contrast(1.36, "baseline", "#warning")], { format: "readability-lab/policy", formatVersion: 1, disabledRules: ["contrast-aa"] });
    const cmp = compareReports(before, after);
    expect(cmp.comparable).toBe(false);
    expect(cmp.findingsResolved).toEqual([]);
    expect(cmp.findingsUnverified[0]?.reason).toMatch(/disabled/);
  });
  it("an element missing from the after measurement is unverified", () => {
    const cmp = compareReports(before, report([contrast(21, "baseline", "#other", { fg: "#000000" })]));
    expect(cmp.findingsResolved).toEqual([]);
    expect(cmp.findingsUnverified[0]?.reason).toMatch(/no contrast measurement for #warning/);
  });
  it("a passing measurement whose painted layers were not hit-tested is unverified", () => {
    const cmp = compareReports(before, report([contrast(12.6, "baseline", "#warning", { fg: "#333333", layersVerified: false })]));
    expect(cmp.findingsResolved).toEqual([]);
  });
  it("changed range settings leave range findings unverified", () => {
    const b = report([obs({ metric: "layout.cpl", value: 90 })]);
    const a = report([obs({ metric: "layout.cpl", value: 90 })], { format: "readability-lab/policy", formatVersion: 1, ranges: { cpl: [40, 100] } });
    const cmp = compareReports(b, a);
    expect(b.findings.some((f) => f.ruleId === "cpl-range" && f.kind === "heuristic-deviation")).toBe(true);
    expect(cmp.findingsResolved.filter((f) => f.ruleId === "cpl-range")).toEqual([]);
    expect(cmp.findingsUnverified.find((u) => u.finding.ruleId === "cpl-range")?.reason).toMatch(/ranges/);
  });
  it("findings of rules unknown to this version are unverified", () => {
    const b = { ...before, findings: [...before.findings, { ...before.findings[0]!, id: "X1", ruleId: "future-rule", title: "Something new" }] };
    const cmp = compareReports(b, report([contrast(12.6, "baseline", "#warning", { fg: "#333333" })]));
    expect(cmp.findingsUnverified.find((u) => u.finding.ruleId === "future-rule")?.reason).toMatch(/unknown/);
  });
  it("a scenario fix needs the same content and nothing newly hidden", () => {
    const sc = [scen("baseline"), scen("reflow-320")];
    const lost = { hidden: [{ selector: "#deadline", characters: 43, matchedSelectors: [], disclosure: false }], hiddenTotal: 1 };
    const b = report([done("reflow-320"), vt("reflow-320", 112, "aaaa0002", lost)], undefined, sc);
    expect(b.findings.find((f) => f.scenarioId === "reflow-320")?.kind).toBe("needs-review");
    const fixed = report([done("reflow-320"), vt("reflow-320", 155, "aaaa0001")], undefined, sc);
    expect(compareReports(b, fixed).findingsResolved.map((f) => f.element?.selector)).toEqual(["#deadline"]);
    // Removing the paragraph everywhere also makes the finding disappear, but that is not a fix.
    const removed = buildReport({ target, environment: env, scenarios: sc, observations: [done("baseline"), done("reflow-320"), vt("baseline", 112, "aaaa0002"), vt("reflow-320", 112, "aaaa0002")] });
    const cmp = compareReports(b, removed);
    expect(cmp.comparable).toBe(false);
    expect(cmp.findingsResolved).toEqual([]);
    expect(cmp.findingsUnverified[0]?.reason).toMatch(/visible text of the region changed/);
  });
  it("visible text differences (headings, labels) make reports non-comparable", () => {
    const a = report([contrast(1.36, "baseline", "#warning")]);
    a.observations = a.observations.map((o) => (o.metric === "region.visibleText" ? { ...o, value: "fnv1a32:deadbeef:155" } : o));
    expect(compareReports(before, a).conditionDifferences.join(" ")).toMatch(/Visible text differs/);
  });
});
