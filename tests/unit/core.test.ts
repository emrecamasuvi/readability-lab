import { describe, expect, it } from "vitest";
import {
  analyzePerformance,
  applyPreset,
  applySitePreset,
  contrastRatio,
  createProfile,
  createRecipe,
  decodeSettings,
  dependentsOfClaim,
  encodeSettings,
  evaluate,
  exportProfile,
  gate,
  getClaim,
  getRegistry,
  importProfile,
  isLargeText,
  parseColor,
  planConfirmation,
  planExploration,
  PRESETS,
  resolvePresentation,
  RULES,
  staleClaimReferences,
  summarizePreferences,
  THEMES,
  toCss,
  williamsRow,
  type Observation,
  type Passage,
  type Scenario,
} from "../../packages/core/src/index.js";

const obs = (o: Partial<Observation> & Pick<Observation, "metric" | "value">): Observation => ({
  id: `${o.scenarioId ?? "baseline"}:${o.metric}:${Math.random()}`,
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
const el = (selector: string, matched: string[] = []) => ({ selector, box: null, textSample: null, matchedSelectors: matched });

describe("WCAG contrast math", () => {
  it("matches known reference ratios", () => {
    const white = parseColor("#fff")!;
    expect(contrastRatio(parseColor("#000")!, white)).toBeCloseTo(21, 5);
    expect(contrastRatio(parseColor("#767676")!, white)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(parseColor("#777777")!, white)).toBeLessThan(4.5); // 4.48: must not round up to pass
    expect(contrastRatio(parseColor("rgb(89 89 89)")!, white)).toBeCloseTo(7.0, 1);
  });
  it("uses the WCAG large-text definition (18pt, or 14pt bold)", () => {
    expect(isLargeText(18, 400)).toBe(false); // 18px body text is not large
    expect(isLargeText(24, 400)).toBe(true);
    expect(isLargeText(18.67, 700)).toBe(true);
    expect(isLargeText(18.67, 600)).toBe(false);
  });
  it("every built-in theme pair is at least 7:1", () => {
    for (const t of Object.values(THEMES)) {
      expect(contrastRatio(parseColor(t.foreground)!, parseColor(t.background)!), t.name).toBeGreaterThanOrEqual(7);
      if (t.link) expect(contrastRatio(parseColor(t.link)!, parseColor(t.background)!), `${t.name} link`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("profiles and recipes", () => {
  const recipe = createRecipe({ name: "Publisher", settings: { fontSizePx: 17, lineHeight: 1.4, measure: { value: 70, unit: "cpl" } }, responsive: [{ label: "Phone", minWidthPx: null, maxWidthPx: 600, settings: { fontSizePx: 18 } }] });
  it("reader choices beat publisher layers, including responsive overrides", () => {
    const profile = createProfile({ settings: { fontSizePx: 22 }, needs: ["fontSizePx"] });
    const r = resolvePresentation({ recipe, profile, viewportWidth: 390 });
    expect(r.settings.fontSizePx).toBe(22);
    expect(r.origins.fontSizePx).toBe("reader-need");
    expect(r.settings.lineHeight).toBe(1.4);
    expect(r.origins.lineHeight).toBe("publisher");
  });
  it("applies publisher responsive overrides only at matching widths", () => {
    expect(resolvePresentation({ recipe, viewportWidth: 390 }).settings.fontSizePx).toBe(18);
    expect(resolvePresentation({ recipe, viewportWidth: 1280 }).settings.fontSizePx).toBe(17);
  });
  it("per-site reader settings override global reader settings", () => {
    const profile = createProfile({ settings: { lineHeight: 1.5 }, sites: { "example.org": { mode: "page", settings: { lineHeight: 1.8 }, regionSelector: null } } });
    expect(resolvePresentation({ profile, host: "example.org" }).settings.lineHeight).toBe(1.8);
    expect(resolvePresentation({ profile, host: "other.org" }).settings.lineHeight).toBe(1.5);
  });
  it("presets keep declared access needs", () => {
    const p = createProfile({ settings: { fontSizePx: 26, lineHeight: 1.9 }, needs: ["fontSizePx"] });
    const after = applyPreset(p, "compact");
    expect(after.settings.fontSizePx).toBe(26);
    expect(after.settings.lineHeight).toBe(1.4);
  });
  it("exports for sharing without site history and round-trips", () => {
    const p = createProfile({ settings: { fontSizePx: 20 }, sites: { "bank.example": { mode: "page", settings: {}, regionSelector: null } } });
    const shared = exportProfile(p);
    expect(Object.keys(shared.sites)).toEqual([]);
    expect(importProfile(JSON.stringify(shared)).settings.fontSizePx).toBe(20);
    expect(() => importProfile({ format: "readability-lab/profile", formatVersion: 2 })).toThrow(/formatVersion/);
    expect(decodeSettings(encodeSettings({ fontSizePx: 19, theme: THEMES.sepia }))).toEqual({ fontSizePx: 19, theme: THEMES.sepia });
  });
  it("scopes CSS correctly for selector lists", () => {
    const css = toCss({ paragraphGapEm: 0.75, fontSizePx: 18 }, { scope: "main, article" });
    expect(css).toContain(":is(main, article) :is(p)");
    expect(css).not.toMatch(/^main, article p/m);
  });
  it("starting presets are labelled as starting choices and cite claims", () => {
    for (const p of PRESETS) {
      expect(p.caveat).toContain("No reliable quantitative improvement established.");
      for (const id of p.claimIds) expect(getClaim(id), `${p.id} → ${id}`).toBeTruthy();
    }
  });
});

describe("rules: honesty invariants", () => {
  const scen = (kind: Scenario["kind"], id: string, fidelity: Scenario["fidelity"] = "real-browser"): Scenario => ({ id, label: id, kind, fidelity, description: id, viewport: null, appliedCss: null });
  it("heuristic deviations are never accessibility failures and do not fail the default gate", () => {
    const f = evaluate({
      observations: [obs({ metric: "layout.cpl", value: 120 }), obs({ metric: "text.fontSizePx", value: 13 }), obs({ metric: "text.lineHeightRatio", value: 1.15 }), obs({ metric: "text.align", value: "justify" }), obs({ metric: "contrast.sample", value: 5.2, details: { large: false, fg: "#666", bg: "#fff" } })],
      scenarios: [scen("baseline", "baseline")],
      viewportWidth: 1280,
    });
    expect(f.some((x) => x.kind === "accessibility-failure")).toBe(false);
    expect(f.filter((x) => x.kind === "heuristic-deviation").map((x) => x.ruleId)).toEqual(expect.arrayContaining(["cpl-range", "font-size-range", "line-height-range", "alignment", "contrast-target"]));
    expect(gate(f, undefined, "2026-11-12").status).toBe("pass");
  });
  it("contrast just below 4.5 fails; unknown and estimated backgrounds need review", () => {
    const f = evaluate({
      observations: [
        obs({ metric: "contrast.sample", value: 4.499, details: { large: false, fg: "#777", bg: "#fff" }, element: el("#a") }),
        obs({ metric: "contrast.sample", value: null, status: "unknown", unknownReason: "gradient", element: el("#b") }),
        obs({ metric: "contrast.sample", value: 12, status: "estimated", details: { large: false }, element: el("#c") }),
      ],
      scenarios: [scen("baseline", "baseline")],
      viewportWidth: 1280,
    });
    expect(f.find((x) => x.element?.selector === "#a")?.kind).toBe("accessibility-failure");
    expect(f.find((x) => x.element?.selector === "#b")?.kind).toBe("needs-review");
    expect(f.find((x) => x.element?.selector === "#c")?.kind).toBe("needs-review");
    expect(f.some((x) => x.ruleId === "contrast-aa" && x.kind === "pass")).toBe(false);
  });
  it("scenarios without a completion record or with unapplied overrides never pass", () => {
    const f = evaluate({ observations: [obs({ metric: "scenario.completed", value: true, scenarioId: "text-spacing" }), obs({ metric: "scenario.overridesNotApplied", value: 3, scenarioId: "text-spacing" })], scenarios: [scen("text-spacing", "text-spacing"), scen("reflow-320", "reflow-320")], viewportWidth: 1280 });
    expect(f.filter((x) => x.kind === "pass")).toEqual([]);
    expect(f.find((x) => x.ruleId === "reflow")?.title).toMatch(/did not complete/);
  });
  it("approximation scenarios produce needs-review, not failures", () => {
    const f = evaluate({
      observations: [obs({ metric: "scenario.completed", value: true, scenarioId: "zoom-200" }), obs({ metric: "overflow.clippedText", value: 50, scenarioId: "zoom-200", element: el("#x") })],
      scenarios: [scen("zoom-200", "zoom-200", "approximation")],
      viewportWidth: 640,
    });
    expect(f.find((x) => x.element?.selector === "#x")?.kind).toBe("needs-review");
  });
  it("exceptions match only browser-resolved selectors and expire", () => {
    const observations = [obs({ metric: "contrast.sample", value: 3, details: { large: false }, element: el("#intro-extra", []) }), obs({ metric: "contrast.sample", value: 3.1, details: { large: false }, element: el("#intro", ["#intro"]) })];
    const policy = { format: "readability-lab/policy" as const, formatVersion: 1 as const, exceptions: [{ ruleId: "contrast-aa", selector: "#intro", reason: "Brand banner pending redesign", reviewBy: "2026-12-31", approvedBy: null }] };
    const f = evaluate({ observations, scenarios: [scen("baseline", "baseline")], viewportWidth: 1280, policy });
    expect(f.find((x) => x.element?.selector === "#intro")?.exception).toBeTruthy();
    expect(f.find((x) => x.element?.selector === "#intro-extra")?.exception).toBeNull();
    expect(gate(f, policy, "2026-11-12").failing.length).toBe(1);
    expect(gate(f, policy, "2027-01-15").failing.length).toBe(2); // expired exception no longer excuses
  });
});

describe("evidence registry traceability", () => {
  it("every claim id referenced by rules and presets exists", () => {
    for (const r of RULES) for (const id of r.claimIds) expect(getClaim(id), `${r.id} → ${id}`).toBeTruthy();
  });
  it("preserves local choices and inherited access needs when replacing a site preset", () => {
    const profile = createProfile({ name: "My settings", settings: { fontSizePx: 24, theme: THEMES.dark } });
    profile.needs = ["fontSizePx"];
    profile.sites["a.test"] = { settings: { lineHeight: 2 }, mode: "reader", regionSelector: "#story" };
    const next = applySitePreset(profile, "a.test", "compact");
    expect(next.sites["a.test"]).toMatchObject({ mode: "reader", regionSelector: "#story" });
    expect(next.sites["a.test"]!.settings.fontSizePx).toBeUndefined();
    expect(next.sites["a.test"]!.settings.theme).toBeUndefined();
    expect(resolvePresentation({ profile: next, host: "a.test" }).settings).toMatchObject({ fontSizePx: 24, theme: THEMES.dark });
    expect(resolvePresentation({ profile: next, host: "b.test" }).settings).toEqual(profile.settings);
  });
  it("a revised claim is traced to dependent rules, presets and recipes", () => {
    const recipe = createRecipe({ name: "Docs", settings: { lineHeight: 1.6 }, claimRevisions: { "C-LH-003": getClaim("C-LH-003")!.revision }, rationale: [{ field: "lineHeight", note: "Hypothesis to test", claimIds: ["C-LH-003"] }] });
    const d = dependentsOfClaim("C-LH-003", [recipe]);
    expect(d.rules).toContain("line-height-range");
    expect(d.presets).toContain("larger-text");
    expect(d.recipes).toEqual([recipe.id]);
    // Simulate a revision in the registry and confirm the recipe is flagged as stale.
    const claim = getClaim("C-LH-003")!;
    const original = claim.revision;
    claim.revision = original + 1;
    claim.history.push({ revision: original + 1, date: "2026-12-01", change: "New replication added", reason: "test", by: null });
    try {
      expect(staleClaimReferences(recipe)).toEqual([expect.objectContaining({ claimId: "C-LH-003", status: "revised", recordedRevision: original })]);
    } finally {
      claim.revision = original;
      claim.history.pop();
    }
  });
  it("registry statements use the exact NRQI wording when flagged", () => {
    for (const c of getRegistry().claims.filter((x) => x.noReliableQuantitativeImprovement)) expect(c.statement, c.id).toContain("No reliable quantitative improvement established.");
  });
});

describe("personal experiments", () => {
  it("Williams rows balance first-order carryover for even n", () => {
    const n = 4;
    const pairs = new Map<string, number>();
    for (let r = 0; r < n; r++) {
      const row = williamsRow(n, r);
      expect(new Set(row).size).toBe(n);
      for (let i = 1; i < n; i++) pairs.set(`${row[i - 1]}>${row[i]}`, (pairs.get(`${row[i - 1]}>${row[i]}`) ?? 0) + 1);
    }
    expect([...pairs.values()].every((v) => v === 1)).toBe(true);
  });
  const passages: Passage[] = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, title: `P${i}`, words: 600, language: "en", license: "original-cc-by-4.0", attribution: "Readability Lab", questions: [] }));
  const conditions = [
    { id: "a", label: "A", concealedLabel: "Option K", settings: { lineHeight: 1.4 } },
    { id: "b", label: "B", concealedLabel: "Option M", settings: { lineHeight: 1.6 } },
  ];
  it("refuses to reuse passages and stays inconclusive without held-out confirmation", () => {
    expect(() => planExploration({ id: "e", seed: 1, conditions, passages: passages.slice(0, 3) })).toThrow(/distinct passages/);
    let exp = planExploration({ id: "e", seed: 7, conditions, passages });
    const ids = exp.schedule.map((s) => s.passageId);
    expect(new Set(ids).size).toBe(ids.length);
    exp = { ...exp, trials: exp.schedule.map((s, slot) => ({ slot, startedAt: "", activeReadingMs: s.conditionId === "a" ? 120000 : 150000, comprehension: { correct: 5, total: 6 }, comfort: 6, interruptions: [], excluded: null })) };
    const v1 = analyzePerformance(exp);
    expect(v1.verdict).toBe("inconclusive");
    exp = planConfirmation(exp);
    const confirmSlots = exp.schedule.map((s, i) => ({ s, i })).filter((x) => x.s.phase === "confirmation");
    expect(confirmSlots.every((x) => !ids.includes(x.s.passageId))).toBe(true);
    exp = { ...exp, trials: [...exp.trials, ...confirmSlots.map(({ s, i }) => ({ slot: i, startedAt: "", activeReadingMs: s.conditionId === "a" ? 121000 : 149000, comprehension: { correct: 5, total: 6 }, comfort: 6, interruptions: [], excluded: null }))] };
    const v2 = analyzePerformance(exp);
    expect(v2.verdict).toBe("consistent-personal-difference");
    expect(v2.disclaimer).toMatch(/not an optimal setting/);
  });
  it("preference summaries are labelled as preference only", () => {
    const s = summarizePreferences({ format: "readability-lab/preference-session", formatVersion: 1, id: "x", createdAt: "", seed: 1, concealFontNames: true, sampleId: "s", conditions, comparisons: [{ left: "a", right: "b", choice: "left", at: "" }] });
    expect(s.validAs).toBe("preference only");
    expect(s.mostPreferred).toEqual(["a"]);
  });
});

describe("review 2 regressions (pure)", () => {
  it("rejects CSS injection through imported settings", async () => {
    const { TypographySettings } = await import("../../packages/core/src/index.js");
    expect(TypographySettings.safeParse({ fontFamily: "x; } body { display:none" }).success).toBe(false);
    expect(TypographySettings.safeParse({ theme: { name: "custom", foreground: "red;}*{display:none", background: "#fff", link: null } }).success).toBe(false);
    expect(() => toCss({ fontFamily: "Georgia }" } as never, { scope: "main" })).toThrow();
    for (const bad of ["main } body {", "main</style><script>", "main; x", "main /* x */"]) expect(() => toCss({ fontSizePx: 18 }, { scope: bad })).toThrow(/Unsafe scope/);
    // Responsive labels are free text: they must not end the comment, the rule or a <style> element.
    const { Recipe, recipeToCss } = await import("../../packages/core/src/index.js");
    for (const label of ["*/ } body { background: red } /*", "</style><script>x</script><style>"]) {
      const css = recipeToCss(Recipe.parse({ format: "readability-lab/recipe", formatVersion: 1, id: "x", name: "x", settings: { fontSizePx: 18 }, responsive: [{ label, maxWidthPx: 600, settings: { fontSizePx: 16 } }] }));
      expect(css).not.toMatch(/<|body \{|\*\/ \}/);
      expect(css).toContain("@media (max-width: 600px)");
    }
    // Child combinators are ordinary selectors (real pages need them, e.g. "#postContent > article").
    expect(toCss({ fontSizePx: 18 }, { scope: "#postContent > article" })).toContain("#postContent > article :is(p");
    expect(() => importProfile({ format: "readability-lab/profile", formatVersion: 1, id: "x", updatedAt: "", settings: { fontFamily: "a{}" } })).toThrow(/Invalid profile/);
    expect(TypographySettings.safeParse({ fontFamily: '"Source Serif 4", Georgia, serif', theme: THEMES.dark }).success).toBe(true);
  });
  it("a site turned off applies no reader layers", () => {
    const profile = createProfile({ settings: { fontSizePx: 24 }, sites: { "news.example": { mode: "off", settings: {}, regionSelector: null } } });
    const recipe = createRecipe({ name: "P", settings: { lineHeight: 1.5 } });
    const r = resolvePresentation({ recipe, profile, host: "news.example" });
    expect(r.readerEnabled).toBe(false);
    expect(r.settings).toEqual({ lineHeight: 1.5 });
  });
});

describe("independent review, 0.1.1 (pure)", () => {
  const scen = (id: string, kind: Scenario["kind"]): Scenario => ({ id, label: id, kind, fidelity: "real-browser", description: id, viewport: null, appliedCss: null });
  const base = { scenarios: [scen("baseline", "baseline")], viewportWidth: 1280 };
  const sample = (value: number, large = false) => obs({ metric: "contrast.sample", value, details: { large, fg: "#000", bg: "#fff" }, element: el("#x") });

  it("a pixel measure may be hundreds of px; character measures stay bounded", async () => {
    const { Measure } = await import("../../packages/core/src/index.js");
    expect(Measure.safeParse({ value: 650, unit: "px" }).success).toBe(true);
    expect(Measure.safeParse({ value: 5000, unit: "px" }).success).toBe(false);
    expect(Measure.safeParse({ value: 650, unit: "cpl" }).success).toBe(false);
    expect(Measure.safeParse({ value: 65, unit: "cpl" }).success).toBe(true);
  });
  it("the policy's contrast target is honoured, and never drops below AA", () => {
    const policy = (contrastTarget: number) => ({ format: "readability-lab/policy" as const, formatVersion: 1 as const, contrastTarget });
    const kinds = (value: number, target: number, large = false) => evaluate({ ...base, observations: [sample(value, large)], policy: policy(target) }).filter((f) => f.ruleId === "contrast-target").map((f) => f.kind);
    expect(kinds(6, 5)).toEqual([]); // 6:1 meets a 5:1 target
    expect(kinds(6, 7)).toEqual(["heuristic-deviation"]);
    expect(kinds(8, 10)).toEqual(["heuristic-deviation"]); // a stricter target than AAA
    expect(kinds(4, 7, true)).toEqual(["heuristic-deviation"]); // large text: 4.5:1 goal
    expect(kinds(4.6, 7, true)).toEqual([]);
    expect(kinds(4.6, 3)).toEqual([]); // a target under AA is raised to AA, which 4.6:1 meets
    // Never labelled a WCAG failure unless the policy targets AAA.
    const f = evaluate({ ...base, observations: [sample(6)], policy: policy(7) }).find((x) => x.ruleId === "contrast-target")!;
    expect(f.kind).toBe("heuristic-deviation");
  });
  it("a renewed exception is not shadowed by the expired entry it replaces", () => {
    const ex = (reviewBy: string) => ({ ruleId: "contrast-aa", selector: null, reason: "legacy brand colour", approvedBy: null, reviewBy });
    for (const exceptions of [[ex("2025-01-01"), ex("2099-01-01")], [ex("2099-01-01"), ex("2025-01-01")]]) {
      const policy = { format: "readability-lab/policy" as const, formatVersion: 1 as const, exceptions };
      const g = gate(evaluate({ ...base, observations: [sample(2)], policy }), policy, "2026-11-30");
      expect({ status: g.status, failing: g.failing.length, excepted: g.excepted.length }).toEqual({ status: "pass", failing: 0, excepted: 1 });
    }
  });
  it("page-level overflow without a culprit, or not assessed, is never a pass", () => {
    const run = (page: Observation) => evaluate({ observations: [obs({ metric: "scenario.completed", value: true, scenarioId: "reflow-320" }), page], scenarios: [scen("baseline", "baseline"), scen("reflow-320", "reflow-320")], viewportWidth: 320 }).filter((f) => f.scenarioId === "reflow-320").map((f) => f.kind);
    expect(run(obs({ metric: "overflow.pageHorizontal", value: true, scenarioId: "reflow-320" }))).toEqual(["needs-review"]);
    expect(run(obs({ metric: "overflow.pageHorizontal", value: null, status: "unknown", unknownReason: "Vertical writing mode", scenarioId: "reflow-320" }))).toEqual(["unsupported-check"]);
    expect(run(obs({ metric: "overflow.pageHorizontal", value: false, scenarioId: "reflow-320" }))).toEqual(["pass"]);
  });
  it("Markdown: code spans stay literal, and page titles cannot add report lines", async () => {
    const { markdownToHtml } = await import("../../packages/core/src/index.js");
    const html = markdownToHtml("Use `[evil](https://evil.test)` and `a**b` + `c**d`, then **bold** and [ok](https://ok.test).");
    expect(html).toBe('<p>Use <code>[evil](https://evil.test)</code> and <code>a**b</code> + <code>c**d</code>, then <strong>bold</strong> and <a href="https://ok.test">ok</a>.</p>');
    expect(() => markdownToHtml("stray \u00005\u0000 marker")).not.toThrow();
  });
  it("Markdown tables: numeric cells get class num, colour pairs get code tokens, prose stays plain", async () => {
    const { markdownToHtml, htmlDocument } = await import("../../packages/core/src/index.js");
    const md = [
      "## Table",
      "| Metric | Value | Colors | Note |",
      "|---|---|---|---|",
      "| Scenarios completed | 4 of 4 | rgb(102, 102, 102) on #ffffff | unknown |",
      "| Ratio | 5.50:1 | #666666 on #ffffff | measured |",
      "| Width | 680 px | ? on #fff | `680 px` |",
      "| CPL | 87 characters (p10 83.2, p90 89, n=12) | ? on ? | 3 characters too long, then more |",
      "| Evil | 4 of 4 <b> | #fff on <img src=x> | red on white |",
    ].join("\n");
    const html = markdownToHtml(md);
    for (const v of ["4 of 4", "5.50:1", "680 px", "87 characters (p10 83.2, p90 89, n=12)"]) expect(html).toContain(`<td class="num">${v}</td>`);
    expect(html).toContain('<td class="colors"><code>rgb(102, 102, 102)</code> on <code>#ffffff</code></td>');
    expect(html).toContain('<td class="colors"><code>#666666</code> on <code>#ffffff</code></td>');
    expect(html).toContain('<td class="colors">? on <code>#fff</code></td>');
    // Non-numeric, code-span, both-unknown and hostile cells stay plain (and escaped).
    for (const v of ["Scenarios completed", "unknown", "measured", "<code>680 px</code>", "? on ?", "3 characters too long, then more", "4 of 4 &lt;b&gt;", "#fff on &lt;img src=x&gt;", "red on white"]) expect(html).toContain(`<td>${v}</td>`);
    expect(html).not.toMatch(/<(b|img)\b/);
    const doc = htmlDocument("Report", html);
    expect(doc).toMatch(/td\.num\{font-family:var\(--mono\);[^}]*tabular-nums\}/);
    expect(doc).toContain("td.colors code{");
    // Claim IDs get a no-wrap hook; other code spans do not.
    const ids = markdownToHtml("Evidence: `C-CPL-005`, `C-WCAG-001` and `#main`");
    expect(ids).toContain('<code class="id">C-CPL-005</code>');
    expect(ids).toContain('<code class="id">C-WCAG-001</code>');
    expect(ids).toContain("<code>#main</code>");
    expect(doc).toContain("code.id{white-space:nowrap}");
  });
  it("Markdown report HTML applies site editorial structure, verdict badges, nested findings and escaping", async () => {
    const { markdownToHtml, htmlDocument } = await import("../../packages/core/src/index.js");
    const md = [
      "# Readability Lab report",
      "",
      "- **Target:** https://example.test — <script>alert(1)</script>",
      "- **Verdict:** **FAIL** (2 failing, 1 warning, <img src=x>)",
      "",
      "> Automated checks caveat.",
      "",
      "## Summary",
      "| Result | Count |",
      "|---|---|",
      "| Pass | 1 |",
      "",
      "## Findings to act on",
      "- **Clipped text** — rule `clipping`",
      "  - Region: `#chip`",
      "  - Why: <b>overflow</b> hides text.",
      "",
      "## Evidence consulted",
      "- `C-WCAG-001` r1 (normative) — WCAG 1.4.12",
    ].join("\n");
    const html = markdownToHtml(md);
    expect(html).toContain('<header class="panel report-head">');
    expect(html).toContain("<h1>Readability Lab <span>report</span></h1>");
    expect(html).toContain('<ul class="meta-list">');
    expect(html).toContain('<span class="badge fail">FAIL</span>');
    expect(html).toContain('<section class="panel tone-measure">');
    expect(html).toContain('<section class="panel tone-review">');
    expect(html).toContain('<section class="panel tone-cite">');
    expect(html).toContain('<table class="compact">');
    expect(html).toContain('<ul class="findings">');
    expect(html).toContain('<li class="finding">');
    expect(html).toContain('<ul class="finding-details">');
    expect(html).toContain('<span class="detail-k">Why:</span> &lt;b&gt;overflow&lt;/b&gt; hides text.');
    expect(html).not.toMatch(/<(script|img|b)\b/);
    // Pass, warn, error, and ungated inspect verdicts each map to their badge class.
    expect(markdownToHtml("# Readability Lab report\n- **Verdict:** **PASS** (0 failing)")).toContain('<span class="badge pass">PASS</span>');
    expect(markdownToHtml("# Readability Lab report\n- **Verdict:** **WARN** (1 warning)")).toContain('<span class="badge warn">WARN</span>');
    expect(markdownToHtml("# Readability Lab report\n- **Verdict:** **ERROR** — incomplete")).toContain('<span class="badge error">ERROR</span>');
    expect(markdownToHtml("# Readability Lab report\n- **Verdict:** 0 accessibility failures — policy gate not evaluated")).toContain('<span class="badge info">INSPECT</span>');
    // Self-contained document uses Readability Lab tokens, type voices, dark/contrast/forced-colors, and zero external URLs in head/style.
    const doc = htmlDocument("Readability Lab report", html);
    const head = doc.slice(0, doc.indexOf("</head>"));
    expect(head).not.toMatch(/(?:href|src|url)\s*[=(]\s*["']?https?:\/\//i);
    for (const token of ["--page:#fdfcf8", "--panel:#f4f0e6", "--highlight:#d6f26b", "--cite:#3550c8", "--pencil:#b83a14", "--book:", "--sign:", "--figure:", "--mono:", "prefers-color-scheme:dark", "prefers-contrast:more", "forced-colors:active"]) {
      expect(doc).toContain(token);
    }
  });
  it("tokens and CSS reject or describe edge cases instead of emitting broken output", async () => {
    const { createRecipe, recipeToTokens } = await import("../../packages/core/src/index.js");
    const tokens = recipeToTokens(createRecipe({ name: "Full width", settings: { measure: { value: 1, unit: "none" } } })) as { reading: { measure: { $value: unknown } } };
    expect(tokens.reading.measure.$value).toBe("none");
    expect(JSON.stringify(tokens)).not.toContain("null");
    expect(() => toCss({ fontSizePx: 18 }, { scope: "   " })).toThrow(/Empty scope/);
  });
});

describe("0.3.0 rules, report rendering and browser helpers", () => {
  const scen = (id: string, kind: Scenario["kind"]): Scenario => ({ id, label: id, kind, fidelity: "real-browser", description: id, viewport: null, appliedCss: null });
  const env = { tool: "readability-lab-cli", toolVersion: "0.2.0", browser: "chromium", browserVersion: "158", viewport: { width: 1280, height: 800, deviceScaleFactor: 1 }, colorScheme: "dark" as const, fontsStatus: "loaded", loadState: "networkidle" };
  const target = { url: "https://example.test", title: "Example", regionSelector: "#main", regionMethod: "auto-detected" as const };

  it("report copy states what was measured, the AA target for manual checks and each sample's result", async () => {
    const { buildReport, reportToMarkdown } = await import("../../packages/core/src/index.js");
    const contrast = (value: number | null, details: Record<string, unknown>, selector: string, extra: Partial<Observation> = {}) =>
      obs({ metric: "contrast.sample", value, details: { layersVerified: true, elementCount: 1, ...details }, element: el(selector), ...extra });
    const r = buildReport({
      target,
      environment: env,
      scenarios: [scen("baseline", "baseline"), { ...scen("zoom-200", "zoom-200"), fidelity: "approximation" }],
      observations: [
        obs({ metric: "text.fontSizePx", value: 16 }),
        obs({ metric: "font.xHeightPx", value: 8.13, unit: "px" }),
        obs({ metric: "scenario.completed", value: true }),
        obs({ metric: "scenario.completed", value: true, scenarioId: "zoom-200" }),
        contrast(16, { fg: "#111111", bg: "#ffffff", elementCount: 3 }, "#a"),
        contrast(16, { fg: "#111111", bg: "#ffffff", large: true, elementCount: 2 }, "#b"),
        contrast(3.71, { fg: "#7e7e7d", bg: "#f4f4f1", large: true, elementCount: 1 }, "#c"),
        contrast(null, { fg: "rgba(0, 0, 0, 0)", bg: null, large: true, textFill: "background-clip-text" }, "#grad", { status: "unknown", unknownReason: "gradient" }),
      ],
    });
    const md = reportToMarkdown(r);
    // Counts elements and distinct colour pairs, not sample groups.
    expect(md).toContain("6 text elements in 2 colour pairs meet 1.4.3 AA");
    // The manual gradient check names the threshold that applies to large text.
    expect(md).toContain("it needs at least 3:1 (WCAG 1.4.3 AA for large-scale text)");
    // Contrast table: readable fill, explicit per-sample result.
    expect(md).toContain("| gradient fill on ? |");
    expect(md).toContain("| 3.71:1 | yes | AA pass (large text) |");
    expect(md).not.toContain("rgba(0, 0, 0, 0) on");
    // Approximation is said once; measured x-height is not called unmeasured.
    expect(md).toContain("- 200% page zoom — approximation");
    expect(md).not.toContain("(approximation) — approximation");
    expect(md).toContain("Font size and x-height are measured");
    expect(md).toContain("| font.xHeightPx | 8.13 px |");

    // A ratio without verified painted layers is not reported as a pass; one element reads in the singular.
    const lone = buildReport({
      target,
      environment: env,
      scenarios: [scen("baseline", "baseline")],
      observations: [
        contrast(9, { fg: "#222222", bg: "#ffffff" }, "#ok"),
        contrast(8, { fg: "#333333", bg: "#ffffff", layersVerified: false }, "#deep"),
      ],
    });
    const loneMd = reportToMarkdown(lone);
    expect(loneMd).toContain("1 text element in 1 colour pair meets 1.4.3 AA");
    expect(loneMd).toContain("| 8.00:1 | no | check manually: painted layers not verified |");
  });

  it("baseline failure skips spurious contrast/experiment findings and explains skipped scenarios", () => {
    const f = evaluate({
      observations: [obs({ metric: "measurement.error", value: null, status: "unknown", unknownReason: 'Selector "#nope" matched no element.' })],
      scenarios: [scen("baseline", "baseline"), scen("text-spacing", "text-spacing")],
      viewportWidth: 1280,
    });
    expect(f.some((x) => x.title.includes("No text contrast samples"))).toBe(false);
    expect(f.some((x) => x.kind === "experiment-idea")).toBe(false);
    const ts = f.find((x) => x.ruleId === "text-spacing");
    expect(ts?.kind).toBe("needs-review");
    expect(ts?.reason).toContain("baseline inspection failed");
  });

  it("mixed-layout guard triggers on auto-detected regions with wide line-width spread only", () => {
    const mkObs = (p10: number, p90: number) => [
      obs({ metric: "layout.cpl", value: 46, element: el("#main"), distribution: { count: 40, min: 20, p10: 26, median: 46, mean: 45, p90: 62, max: 80, histogram: [] }, details: { blocks: 30 } }),
      obs({ metric: "layout.lineCount", value: 80 }),
      obs({ metric: "layout.lineWidthPx", value: 360, distribution: { count: 40, min: 150, p10, median: 360, mean: 350, p90, max: 750, histogram: [] } }),
    ];
    const mixed = evaluate({ observations: mkObs(300, 700), scenarios: [scen("baseline", "baseline")], viewportWidth: 1280, regionMethod: "auto-detected" }).find((f) => f.ruleId === "cpl-range")!;
    expect(mixed.kind).toBe("needs-review");
    expect(mixed.title).toContain("mixes several layouts");
    const explicit = evaluate({ observations: mkObs(300, 700), scenarios: [scen("baseline", "baseline")], viewportWidth: 1280, regionMethod: "explicit-selector" }).find((f) => f.ruleId === "cpl-range")!;
    expect(explicit.kind).toBe("heuristic-deviation");
    const narrowSpread = evaluate({ observations: mkObs(500, 600), scenarios: [scen("baseline", "baseline")], viewportWidth: 1280, regionMethod: "auto-detected" }).find((f) => f.ruleId === "cpl-range")!;
    expect(narrowSpread.kind).toBe("heuristic-deviation");
  });

  it("gradient-filled and transparent text get dedicated titles and manual-review guidance", () => {
    const f = evaluate({
      observations: [
        obs({ metric: "contrast.sample", value: null, status: "unknown", unknownReason: "text filled with a gradient or image (background-clip: text)", element: { selector: "h1 > span", box: null, textSample: "Headline", matchedSelectors: [] }, details: { textFill: "background-clip-text" } }),
        obs({ metric: "contrast.sample", value: null, status: "unknown", unknownReason: "transparent text fill", element: { selector: "p > span", box: null, textSample: "Ghost", matchedSelectors: [] }, details: { textFill: "transparent" } }),
      ],
      scenarios: [scen("baseline", "baseline")],
      viewportWidth: 1280,
    });
    const grad = f.find((x) => x.element?.selector === "h1 > span")!;
    expect(grad.kind).toBe("needs-review");
    expect(grad.title).toMatch(/Gradient-filled text/);
    const trans = f.find((x) => x.element?.selector === "p > span")!;
    expect(trans.kind).toBe("needs-review");
    expect(trans.title).toMatch(/Transparent text fill/);
    expect(trans.reason).not.toContain("Background could not be determined");
  });

  it("reportToMarkdown orders sections cleanly, groups AAA rows, shows samples and dedupes uncertainty", async () => {
    const { buildReport, plural, reportToMarkdown } = await import("../../packages/core/src/index.js");
    expect(plural(1, "warning")).toBe("1 warning");
    expect(plural(2, "warning")).toBe("2 warnings");
    const mkSample = (id: string, sel: string, textSample: string | null, value: number, fg: string, bg: string, elementCount = 1, scenarioId = "baseline") =>
      obs({ id, metric: "contrast.sample", value, scenarioId, element: { selector: sel, box: null, textSample, matchedSelectors: [] }, details: { fg, bg, large: false, elementCount, layersVerified: true } });
    const observations: Observation[] = [
      obs({ metric: "scenario.completed", value: true, scenarioId: "baseline" }),
      obs({ metric: "scenario.completed", value: true, scenarioId: "text-spacing" }),
      obs({ metric: "scenario.overridesNotApplied", value: 0, scenarioId: "text-spacing" }),
      obs({ metric: "text.fontSizePx", value: 16 }),
      obs({ metric: "text.lineHeightRatio", value: 1.5 }),
      obs({ metric: "font.firstAvailableFamily", value: "Inter", status: "estimated", scenarioId: "baseline" }),
      obs({ metric: "font.firstAvailableFamily", value: "Inter", status: "estimated", scenarioId: "text-spacing" }),
      obs({ metric: "controls.readingSettings", value: null, status: "unknown", scenarioId: "baseline" }),
      obs({ metric: "controls.readingSettings", value: null, status: "unknown", scenarioId: "text-spacing" }),
      obs({ id: "b:unk", metric: "contrast.sample", value: null, status: "unknown", scenarioId: "baseline", element: { selector: "#hero", box: null, textSample: "Hero `title`", matchedSelectors: [] }, unknownReason: "text filled with a gradient or image (background-clip: text)", details: { textFill: "background-clip-text" } }),
      obs({ id: "ts:unk", metric: "contrast.sample", value: null, status: "unknown", scenarioId: "text-spacing", element: { selector: "#hero", box: null, textSample: "Hero `title`", matchedSelectors: [] }, unknownReason: "text filled with a gradient or image (background-clip: text)", details: { textFill: "background-clip-text" } }),
      mkSample("c1", "#a", "Card one", 5.5, "#666666", "#ffffff", 4),
      mkSample("c2", "#b", "Card two", 5.5, "#666666", "#ffffff", 3),
      mkSample("c3", "#c", "Card three", 5.5, "#666666", "#ffffff", 2),
    ];
    const report = buildReport({ target, environment: env, scenarios: [scen("baseline", "baseline"), scen("text-spacing", "text-spacing")], observations });
    const aaaFindings = report.findings.filter((f) => f.ruleId === "contrast-target");
    expect(aaaFindings).toHaveLength(3);
    // Uncertainty excludes controls.readingSettings and deduplicates #hero across 2 scenarios.
    expect(report.uncertainty.join("\n")).toContain("1 measurement could not be determined (2 observations across 2 scenarios)");
    expect(report.uncertainty.join("\n")).toContain("1 measurement is an estimate");
    const g = gate(report.findings, undefined, "2026-12-14");
    const mdCheck = reportToMarkdown(report, { gate: g, collapseExperiments: true });
    expect(mdCheck).toContain("color scheme dark");
    expect(mdCheck).toContain("1 warning");
    expect(mdCheck).not.toContain("1 warnings");
    // Verdict -> Summary -> Findings to act on -> Advisory -> Passed checks -> Measurements -> Coverage -> Uncertainty
    const positions = ["## Summary", "## Findings to act on", "## Advisory and AAA targets", "## Passed checks", "## Measurements (baseline)", "## Coverage", "## Uncertainty"].map((h) => mdCheck.indexOf(h));
    expect(positions.every((p) => p > 0)).toBe(true);
    for (let i = 1; i < positions.length; i++) expect(positions[i]!).toBeGreaterThan(positions[i - 1]!);
    // 3 identical-pair AAA findings collapse to 1 table row with summed elementCount = 9.
    expect(mdCheck).toContain("1 colour pair, 9 elements");
    expect(mdCheck).toContain("| `Card one` | #666666 on #ffffff | 5.50:1 | 7:1 | 9 | `#a` |");
    // Text sample shown with backticks sanitized; experiments collapsed only when requested and not in policy.
    expect(mdCheck).toContain("Text: `Hero 'title'`");
    // Collapsed experiments list their titles instead of asking for a rerun.
    expect(mdCheck).toContain("they do not affect the verdict");
    expect(mdCheck).not.toContain("run `rlab inspect`");
    expect(reportToMarkdown(report, { gate: g })).toContain("### Experiment idea");
    const expPolicy = { format: "readability-lab/policy" as const, formatVersion: 1 as const, failOn: ["accessibility-failure" as const, "experiment-idea" as const] };
    const expReport = buildReport({ target, environment: env, scenarios: [scen("baseline", "baseline")], observations: [obs({ metric: "text.fontSizePx", value: 16 }), obs({ metric: "text.lineHeightRatio", value: 1.5 })], policy: expPolicy });
    expect(reportToMarkdown(expReport, { gate: gate(expReport.findings, expPolicy, "2026-12-14"), collapseExperiments: true })).toContain("### Experiment idea");
    // Without gate (inspect), experiments are listed in full and verdict copy is accurate.
    const mdInspect = reportToMarkdown(report);
    expect(mdInspect).toContain("1 needs review — policy gate not evaluated");
    expect(mdInspect).toContain("### Experiment idea");
    // Region-level findings omit Text: excerpt of the whole container; pass-only reports omit Advisory heading.
    const regionOnly = buildReport({
      target,
      environment: env,
      scenarios: [scen("baseline", "baseline")],
      observations: [obs({ metric: "layout.cpl", value: 40, element: { selector: "#main", box: null, textSample: "Whole page excerpt", matchedSelectors: [] } })],
    });
    expect(reportToMarkdown(regionOnly)).not.toContain("- Text:");
    const passOnly = buildReport({
      target,
      environment: env,
      scenarios: [scen("baseline", "baseline")],
      observations: [obs({ metric: "contrast.sample", value: 12, element: el("#p"), details: { fg: "#000000", bg: "#ffffff", large: false, layersVerified: true } })],
    });
    const passMd = reportToMarkdown(passOnly);
    expect(passMd).toContain("## Passed checks");
    expect(passMd).not.toContain("## Advisory and AAA targets");
    // Privacy mode (textSample: null) omits Text lines.
    const privReport = buildReport({
      target,
      environment: env,
      scenarios: [scen("baseline", "baseline")],
      observations: [obs({ metric: "contrast.sample", value: null, status: "unknown", element: { selector: "#h", box: null, textSample: null, matchedSelectors: [] } })],
    });
    expect(reportToMarkdown(privReport)).not.toContain("- Text:");
    // Operational error renders ERROR verdict and Inspection incomplete, never WARN.
    const errReport = buildReport({
      target,
      environment: env,
      scenarios: [scen("baseline", "baseline")],
      observations: [obs({ metric: "measurement.error", value: null, status: "unknown", unknownReason: 'Selector "#x" matched no element.' })],
    });
    const errMd = reportToMarkdown(errReport, { gate: gate(errReport.findings, undefined, "2026-12-14") });
    expect(errMd).toContain("**Verdict:** **ERROR**");
    expect(errMd).toContain("## Inspection incomplete");
    expect(errMd).not.toContain("**WARN**");
  });

  it("browser helpers classify Playwright 1.65 errors and build install args", async () => {
    const { installArgs, isMissingBrowserError, isMissingHostDepsError, skipDownload } = await import("../../packages/cli/src/browsers.js");
    expect(isMissingBrowserError(new Error("browserType.launch: Executable doesn't exist at /tmp/chrome\n╔═══╗"))).toBe(true);
    expect(isMissingBrowserError(new Error("browserType.launch: Host system is missing dependencies!"))).toBe(false);
    expect(isMissingHostDepsError(new Error("browserType.launch: Host system is missing dependencies!"))).toBe(true);
    expect(installArgs("chromium")).toEqual(["install", "--only-shell", "chromium"]);
    expect(installArgs("chromium", true)).toEqual(["install", "--with-deps", "--only-shell", "chromium"]);
    expect(installArgs("firefox")).toEqual(["install", "firefox"]);
    expect(skipDownload({ RLAB_SKIP_BROWSER_DOWNLOAD: "1" })).toBe(true);
    expect(skipDownload({ RLAB_SKIP_BROWSER_DOWNLOAD: "true" })).toBe(true);
    expect(skipDownload({ PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "1" })).toBe(true);
    expect(skipDownload({ PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "on" })).toBe(true);
    expect(skipDownload({ PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "0" })).toBe(false);
    expect(skipDownload({ PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "false" })).toBe(false);
    expect(skipDownload({})).toBe(false);
  });

  it("compareReports marks a cpl-range deviation that became mixed-layout needs-review as unverified, not resolved", async () => {
    const { buildReport, compareReports } = await import("../../packages/core/src/index.js");
    const vt = obs({ metric: "region.visibleText", value: "fnv1a32:aaaa0001:200", details: { characters: 200, units: 2, multiset: "aaaa0001", hidden: [], hiddenTotal: 0 } });
    const done = obs({ metric: "scenario.completed", value: true });
    const mk = (p10: number, p90: number) =>
      buildReport({
        target,
        environment: env,
        scenarios: [scen("baseline", "baseline")],
        observations: [
          done,
          vt,
          obs({ metric: "layout.cpl", value: 25, element: el("#main"), distribution: { count: 20, min: 20, p10: 22, median: 25, mean: 25, p90: 28, max: 30, histogram: [] }, details: { blocks: 4 } }),
          obs({ metric: "layout.lineCount", value: 24 }),
          obs({ metric: "layout.lineWidthPx", value: 300, distribution: { count: 20, min: 280, p10, median: 300, mean: 400, p90, max: p90, histogram: [] } }),
        ],
      });
    const before = mk(295, 305);
    const after = mk(300, 700);
    expect(before.findings.find((f) => f.ruleId === "cpl-range")?.kind).toBe("heuristic-deviation");
    expect(after.findings.find((f) => f.ruleId === "cpl-range")?.kind).toBe("needs-review");
    const cmp = compareReports(before, after);
    expect(cmp.findingsResolved.some((f) => f.ruleId === "cpl-range")).toBe(false);
    expect(cmp.findingsUnverified.some((u) => u.finding.ruleId === "cpl-range")).toBe(true);
  });
});
