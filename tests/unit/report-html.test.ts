import { describe, expect, it } from "vitest";
import { findingSeverity, gate, Report, reportToHtml, reportToMarkdown, type ReportInput } from "../../packages/core/src/index.js";

const EVIL = `<script>alert(1)</script>"><img src=x onerror=alert(2)>`;

function sample(over: Partial<ReportInput> = {}): Report {
  return Report.parse({
    format: "readability-lab/report",
    formatVersion: 1,
    id: "r1",
    createdAt: "2026-12-14T10:00:00.000Z",
    target: { url: "https://example.test/post", title: `Post ${EVIL}`, regionSelector: "#main", regionMethod: "auto-detected" },
    environment: { tool: "readability-lab-cli", toolVersion: "0.5.0", browser: "chromium", browserVersion: "1", viewport: { width: 1280, height: 800, deviceScaleFactor: 1 } },
    scenarios: [{ id: "baseline", label: "Baseline", kind: "baseline", fidelity: "real-browser", description: "" }],
    observations: [
      { id: "o1", metric: "scenario.completed", value: true, status: "measured", method: "t", scenarioId: "baseline" },
      { id: "o2", metric: "layout.cpl", value: 68, unit: "characters", status: "measured", method: "rendered-line-rects@1", distribution: { count: 40, min: 20, p10: 50, median: 68, mean: 66, p90: 80, max: 90 } },
      {
        id: "o3",
        metric: "contrast.sample",
        value: 3.2,
        unit: "ratio",
        status: "measured",
        method: "c@2",
        element: { selector: `p.${EVIL}`, textSample: `Hello ${EVIL}` },
        details: { fg: "#777777", bg: "#ffffff", large: false, layersVerified: true },
      },
      {
        id: "o4",
        metric: "contrast.sample",
        value: 5,
        unit: "ratio",
        status: "measured",
        method: "c@2",
        element: { selector: "h1" },
        details: { fg: "red;background:url(https://evil.test/x)", bg: "#fff", large: true, layersVerified: true },
      },
    ],
    findings: [
      {
        id: "f1",
        ruleId: "contrast-aa",
        kind: "accessibility-failure",
        title: `Low contrast ${EVIL}`,
        reason: `Because ${EVIL}`,
        suggestion: "Darken the text.",
        element: { selector: `p.${EVIL}`, textSample: `Hello ${EVIL}` },
        claimIds: ["C-CONTRAST-001", "C-NOPE-999"],
        wcag: { criterion: "1.4.3", level: "AA" },
        verification: "computed-from-rendered-styles",
        priority: "essential",
      },
      { id: "f2", ruleId: "cpl-range", kind: "needs-review", title: "Mixed layout", reason: "r", verification: "computed-from-rendered-styles", priority: "recommended" },
      { id: "f3", ruleId: "experiment-font", kind: "experiment-idea", title: "Try faces", reason: "r", verification: "not-tested", priority: "experimental" },
      { id: "f4", ruleId: "reflow", kind: "pass", title: "No loss", reason: "r", verification: "automated-browser-test", priority: "informational" },
    ],
    sourcesConsulted: ["C-CONTRAST-001"],
    claimRevisions: { "C-CONTRAST-001": 1 },
    coverage: { performed: ["Contrast"], notPerformed: [{ check: "Screen readers", reason: "Not automated." }] },
    uncertainty: ["Some uncertainty."],
    artifacts: [
      { kind: "screenshot", path: "screenshots/baseline.png" },
      { kind: "screenshot", path: "javascript:alert(1)" },
    ],
    registryVersion: "2026.12.0",
    ...over,
  });
}

describe("reportToHtml", () => {
  it("escapes page-derived text everywhere and keeps unsafe colours out of style attributes", () => {
    const html = reportToHtml(sample());
    expect(html).not.toMatch(/<script|<img|onerror=alert\(2\)>/);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    // The bogus colour is shown as text but never reaches a style attribute.
    expect(html).not.toMatch(/style="[^"]*evil\.test/);
    expect(html).toContain("<code>red;background:url(https://evil.test/x)</code>");
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('<a href="screenshots/baseline.png">');
    // No script and no external resources: the only URLs are the target link and in-page anchors.
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/(?:src|href)="(?!#|screenshots\/|data:|https:\/\/example\.test\/post")/);
  });

  it("leads with the verdict, names the target and links findings to evidence", () => {
    const r = sample();
    const html = reportToHtml(r, { gate: gate(r.findings, undefined, "2026-12-14") });
    expect(html).toContain("<title>Post &lt;script&gt;");
    expect(html).toContain('<a href="https://example.test/post">');
    expect(html).toContain('<span class="badge fail">FAIL</span>');
    expect(html).toContain("1 accessibility failure to fix");
    expect(html.indexOf('class="verdict')).toBeLessThan(html.indexOf('id="contents"'));
    expect(html).toContain('<a href="#act">Go to the 2 findings</a>');
    expect(html).toContain('<a class="claim" href="#claim-C-CONTRAST-001">');
    expect(html).toContain('id="claim-C-CONTRAST-001"');
    // A claim that is not in the evidence list is shown, not linked.
    expect(html).toContain('<code class="id">C-NOPE-999</code>');
    expect(html).not.toContain('href="#claim-C-NOPE-999"');
    expect(html).toContain('<span class="pill fail">AA failure</span>');
    expect(html).toContain('<span class="pill review">Needs review</span>');
    expect(html).toContain('class="callout"');
    for (const id of ["overview", "act", "optional", "passed", "measurements", "coverage", "evidence", "outputs"]) {
      expect(html).toContain(`<li><a href="#${id}">`);
      expect(html).toContain(`id="${id}"`);
    }
  });

  it("shows colour pairs as swatches, collapses detail tables and stacks tables on phones", () => {
    const html = reportToHtml(sample(), { collapseExperiments: true });
    expect(html).toContain('<span class="aa-chip" style="--fg:#777777;--bg:#ffffff" aria-hidden="true"></span>');
    expect(html).toContain('<span class="swatch" style="--c:#777777"');
    expect(html).toContain("<summary>Baseline contrast samples (2; 1 below AA)</summary>");
    expect(html).toContain('<td role="cell" class="num"><span class="cell-k" aria-hidden="true" data-rl-ignore>Ratio</span><span class="cell-v">3.20:1</span></td>');
    expect(html).toContain("Characters per line");
    expect(html).toContain('<span class="key">layout.cpl</span>');
    expect(html).toContain("50–80");
    // Stacked cards label each value with real text, so nothing is lost when the header row is hidden.
    expect(html).toContain("table.stack .cell-k{display:block");
    // Collapsed experiments list titles only.
    expect(html).toContain('<ul class="plain-list"><li>Try faces</li></ul>');
    expect(html).toContain("<details><summary>Show 1 passed check</summary>");
  });

  it("reports an incomplete inspection as an error and links to the cause", () => {
    const r = sample();
    r.observations.push({ id: "e", metric: "measurement.error", value: "Navigation timed out", unit: null, status: "unknown", method: "t", scenarioId: "baseline", element: null, distribution: null, unknownReason: "Navigation timed out", details: {} });
    const html = reportToHtml(r);
    expect(html).toContain('<span class="badge error">ERROR</span>');
    expect(html).toContain('<a href="#incomplete">What went wrong</a>');
    expect(html).toContain("Inspection incomplete");
  });

  it("names severities from kind and WCAG level", () => {
    expect(findingSeverity({ kind: "needs-review", wcag: { criterion: "1.4.3", level: "AA" } }).label).toBe("Manual AA check");
    expect(findingSeverity({ kind: "accessibility-failure", wcag: null }).label).toBe("Failure");
    expect(findingSeverity({ kind: "heuristic-deviation", wcag: null }).tone).toBe("advisory");
  });

  it("leaves report.md unchanged", () => {
    const md = reportToMarkdown(sample());
    expect(md).toContain("| 3.20:1 | no | below 4.5:1 AA |");
    expect(md).toContain("# Readability Lab report");
  });
  describe("review regressions", () => {
    const today = "2026-12-14";
    const headline = (html: string) => /<p class="verdict-head">([^<]*)<\/p>/.exec(html)?.[1];
    const badge = (html: string) => /<span class="badge [a-z]+">([A-Z]+)<\/span>/.exec(html)?.[1];

    it("words the headline from the policy gate, so badge and headline agree", () => {
      // needs-review is blocking under this policy: FAIL must not read "No failures found".
      const strict = sample({ findings: sample().findings.filter((f) => f.kind === "needs-review") });
      const failOnReview = gate(strict.findings, { format: "readability-lab/policy", formatVersion: 1, failOn: ["needs-review"] }, today);
      const a = reportToHtml(strict, { gate: failOnReview });
      expect(badge(a)).toBe("FAIL");
      expect(headline(a)).toBe("1 finding fails the policy");

      // An accepted exception: PASS must not say there is a failure to fix.
      const base = sample();
      const excepted = sample({
        findings: base.findings.filter((f) => f.kind === "accessibility-failure").map((f) => ({ ...f, exception: { ruleId: f.ruleId, selector: null, reason: "Brand colour, approved", approvedBy: null, reviewBy: "2027-01-01" } })),
      });
      const b = reportToHtml(excepted, { gate: gate(excepted.findings, undefined, today) });
      expect(badge(b)).toBe("PASS");
      expect(headline(b)).toBe("No open findings; 1 finding covered by accepted exceptions");
      expect(b).toContain("<dt>Accepted exception</dt>");
      expect(reportToMarkdown(excepted, { gate: gate(excepted.findings, undefined, today) })).toContain("  - Accepted exception: Brand colour, approved");

      // A heuristic the policy fails on is listed to act on, not as optional.
      const heur = sample({ findings: [{ id: "h", ruleId: "cpl-range", kind: "heuristic-deviation", title: "Long lines", reason: "r", verification: "computed-from-rendered-styles", priority: "recommended" }] });
      const c = reportToHtml(heur, { gate: gate(heur.findings, { format: "readability-lab/policy", formatVersion: 1, failOn: ["heuristic-deviation"] }, today) });
      expect(badge(c)).toBe("FAIL");
      expect(c).toMatch(/id="act"[\s\S]*Long lines/);
      expect(c).not.toContain('id="optional"');
    });

    it("keeps untested checks out of the optional section and says they are not passes", () => {
      const r = sample({ findings: [{ id: "u", ruleId: "unsupported-placeholder", kind: "unsupported-check", title: "Placeholder contrast not measured", reason: "r", verification: "not-tested", priority: "recommended" }] });
      const html = reportToHtml(r, { gate: gate(r.findings, undefined, today) });
      expect(badge(html)).toBe("WARN");
      expect(headline(html)).toBe("No blocking findings; 1 item to check");
      expect(html).toContain('<a href="#untested">');
      expect(html).toMatch(/id="untested"[\s\S]*gaps in coverage, not passes[\s\S]*Placeholder contrast not measured/);
      expect(html).not.toContain('id="optional"');
    });

    it("does not show a pass when no scenario completed", () => {
      const empty = sample({ scenarios: [], observations: [], findings: [] });
      const html = reportToHtml(empty, { gate: gate([], undefined, today) });
      expect(badge(html)).toBe("INCONCLUSIVE");
      expect(headline(html)).toBe("No scenario completed, so nothing on the page was checked.");
      expect(html).toContain("Policy gate PASS: 0 failing");
    });

    it("labels an expired exception as expired", () => {
      const base = sample();
      const r = sample({ findings: base.findings.filter((f) => f.kind === "accessibility-failure").map((f) => ({ ...f, exception: { ruleId: f.ruleId, selector: null, reason: "Old approval", approvedBy: null, reviewBy: "2026-12-13" } })) });
      const html = reportToHtml(r, { gate: gate(r.findings, undefined, today) });
      expect(badge(html)).toBe("FAIL");
      expect(html).toContain("<dt>Expired exception (no longer applied)</dt>");
      expect(html).not.toContain("<dt>Accepted exception</dt>");
      expect(reportToHtml(r)).toContain("<dt>Exception</dt>");
      const md = reportToMarkdown(r, { gate: gate(r.findings, undefined, today) });
      expect(md).toContain("  - Expired exception (no longer applied): Old approval (review by 2026-12-13)");
      expect(md).not.toContain("Accepted exception");
      expect(reportToMarkdown(r)).toContain("  - Exception: Old approval");
    });

    it("names how key measurements were aggregated and keeps estimates marked", () => {
      const base = sample();
      const r = sample({ observations: [...base.observations, { id: "lh", metric: "text.lineHeightRatio", value: 1.4, unit: "ratio", status: "estimated", method: "m" }] });
      const html = reportToHtml(r);
      expect(html).not.toContain("Medians unless noted");
      expect(html).toContain("<dd>1.4 (estimated)</dd>");
    });

    it("tolerates non-string colours in untyped observation details", () => {
      const base = sample();
      for (const fg of [42, ["#000"], { c: "#000" }]) {
        const r = sample({ observations: [...base.observations, { id: `x${String(fg)}`, metric: "contrast.sample", value: 5, unit: "ratio", status: "measured", method: "c", details: { fg, bg: { x: 1 }, layersVerified: true } }] });
        expect(() => reportToHtml(r)).not.toThrow();
        expect(() => reportToMarkdown(r)).not.toThrow();
      }
    });

    it("links claims only when the evidence list is rendered, and bounds claim IDs", () => {
      const html = reportToHtml(sample({ sourcesConsulted: [] }));
      expect(html).not.toContain('href="#claim-');
      expect(html).not.toContain('id="evidence"');
      const long = `C-${"A".repeat(512)}-001`;
      const r = sample();
      r.findings[0]!.claimIds = [long];
      r.claimRevisions = { [long]: 1 };
      expect(reportToHtml(r)).not.toContain(`<code class="id">${long}</code>`);
    });

    it("never links absolute or network artifact paths", () => {
      const html = reportToHtml(sample({ artifacts: [{ kind: "s", path: "\\\\share.test\\image.png" }, { kind: "s", path: "/etc/passwd" }, { kind: "s", path: "shots\\a.png" }] }));
      expect(html).not.toMatch(/href="[^"#]*share\.test/);
      expect(html).not.toContain('href="/etc/passwd"');
      expect(html).toContain('<a href="shots/a.png">');
    });
  });
});
