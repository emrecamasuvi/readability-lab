/**
 * report.html, rendered straight from the Report data rather than from report.md.
 *
 * Everything page-derived (title, URL, selectors, text samples, colours, reasons) goes
 * through `escapeHtml`; colours are also checked against a strict pattern before they
 * reach a style attribute. The page makes no requests and runs no script.
 */
import { groupAaa } from "./aaa.js";
import { KIND_LABELS, KIND_ORDER, plural } from "./labels.js";
import { escapeHtml as h, htmlDocument } from "./markdown.js";
import { getClaim } from "./registry/index.js";
import { contrastSampleView, fmtValue, oneLine, operationalErrors } from "./report.js";
import { METRICS, type GateResult } from "./rules.js";
import type { Finding, FindingKind, Observation, Report } from "./schemas/report.js";
import { NRQI } from "./version.js";

export interface ReportHtmlOptions {
  gate?: GateResult;
  collapseExperiments?: boolean;
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                        */
/* ------------------------------------------------------------------ */

const t = (s: string | null | undefined) => h(oneLine(String(s ?? "")));
const inlineCode = (s: string | null | undefined) => t(s).replace(/`([^`]+)`/g, "<code>$1</code>");
const anchor = (prefix: string, id: string) => `${prefix}-${id.replace(/[^A-Za-z0-9_-]+/g, "-")}`;
const COLOR_RE = /^(?:#[0-9a-f]{3,8}|rgba?\([\d.,\s%/]+\))$/i;
// Observation details are untyped, so a "colour" may be any JSON value.
const safeColor = (c: unknown): string | null => (typeof c === "string" && COLOR_RE.test(c.trim()) ? c.trim() : null);
// Bounded so an unbreakable (nowrap) claim ID cannot widen the page.
const CLAIM_RE = /^C-[A-Z0-9]{1,16}-\d{3}$/;

function targetLabel(r: Report): string {
  if (r.target.title) return oneLine(r.target.title);
  try {
    return new URL(r.target.url).host || r.target.url;
  } catch {
    return oneLine(r.target.url);
  }
}

function targetLink(url: string): string {
  const u = oneLine(url);
  return /^https?:\/\//i.test(u) ? `<a href="${h(u)}">${h(u)}</a>` : h(u);
}

const VERIFICATION_LABELS: Record<Finding["verification"], string> = {
  "automated-browser-test": "tested in a real browser",
  "computed-from-rendered-styles": "computed from rendered styles",
  approximation: "approximation",
  "manual-review-required": "needs manual review",
  "not-tested": "not tested",
};

const REGION_METHOD_LABELS: Record<Report["target"]["regionMethod"], string> = {
  "explicit-selector": "set with --selector",
  "auto-detected": "auto-detected",
  "user-picked": "picked by hand",
  "whole-document": "whole document",
};

type Severity = { label: string; tone: "fail" | "review" | "advisory" | "pass" | "plain" };

/** A short label naming how much a finding matters, derived from its kind and WCAG level. */
export function findingSeverity(f: Pick<Finding, "kind" | "wcag">): Severity {
  switch (f.kind) {
    case "accessibility-failure":
      return { label: f.wcag ? `${f.wcag.level} failure` : "Failure", tone: "fail" };
    case "needs-review":
      return { label: f.wcag ? `Manual ${f.wcag.level} check` : "Needs review", tone: "review" };
    case "heuristic-deviation":
      return { label: "Advisory", tone: "advisory" };
    case "unsupported-check":
      return { label: "Not tested", tone: "plain" };
    case "preference":
      return { label: "Preference", tone: "plain" };
    case "experiment-idea":
      return { label: "Experiment", tone: "plain" };
    case "pass":
      return { label: "Pass", tone: "pass" };
  }
}

const pill = (s: Severity) => `<span class="pill ${s.tone}">${h(s.label)}</span>`;

function swatch(color: unknown): string {
  const c = safeColor(color);
  return c ? `<span class="swatch" style="--c:${h(c)}" aria-hidden="true"></span>` : "";
}

/** "fg on bg" with swatches and a two-bar preview painted in the pair, when both colours are plain. */
function colorPair(fg: unknown, fgLabel: unknown, bg: unknown): string {
  const f = safeColor(fg);
  const b = safeColor(bg);
  const chip = f && b ? `<span class="aa-chip" style="--fg:${h(f)};--bg:${h(b)}" aria-hidden="true"></span>` : "";
  return `<span class="pair">${chip}<span class="pair-v">${swatch(f)}<code>${t(String(fgLabel ?? "?"))}</code> on ${swatch(b)}<code>${t(String(bg ?? "?"))}</code></span></span>`;
}

function claimLink(id: string, known: Set<string>): string {
  if (!CLAIM_RE.test(id)) return `<code>${t(id)}</code>`;
  return known.has(id) ? `<a class="claim" href="#${anchor("claim", id)}"><code class="id">${h(id)}</code></a>` : `<code class="id">${h(id)}</code>`;
}

interface Col {
  label: string;
  num?: boolean;
}

/**
 * A table that becomes stacked label/value cards at narrow widths. Cells are trusted HTML.
 * Column labels live in the header row on wide screens and in each card on narrow ones, so
 * both copies carry `data-rl-ignore`: the same labels move, and the visible-text check
 * should not count that as text lost or added.
 */
function table(caption: string, cols: Col[], rows: string[][], cls = ""): string {
  const head = cols.map((c) => `<th scope="col" role="columnheader"${c.num ? ' class="num"' : ""}>${h(c.label)}</th>`).join("");
  const body = rows
    .map((r) => `<tr role="row">${r.map((cell, i) => `<td role="cell"${cols[i]!.num ? ' class="num"' : ""}><span class="cell-k" aria-hidden="true" data-rl-ignore>${h(cols[i]!.label)}</span><span class="cell-v">${cell}</span></td>`).join("")}</tr>`)
    .join("");
  return `<div class="table-wrap" role="region" tabindex="0" aria-label="${h(caption)}"><table class="stack${cls ? ` ${cls}` : ""}" role="table" aria-label="${h(caption)}"><thead role="rowgroup" data-rl-ignore><tr role="row">${head}</tr></thead><tbody role="rowgroup">${body}</tbody></table></div>`;
}

/* ------------------------------------------------------------------ */
/* Findings                                                             */
/* ------------------------------------------------------------------ */

interface Ctx {
  r: Report;
  known: Set<string>;
  gate?: GateResult;
  scenarioLabel: (id: string) => string;
}

function exceptionLabel(f: Finding, g: GateResult | undefined): string {
  if (!g) return "Exception";
  return g.excepted.includes(f) ? "Accepted exception" : "Expired exception (no longer applied)";
}

function renderFinding(f: Finding, { r, known, gate: g, scenarioLabel }: Ctx): string {
  const sub = [
    f.wcag ? `WCAG ${h(f.wcag.criterion)} (${h(f.wcag.level)})` : null,
    h(scenarioLabel(f.scenarioId)),
    h(VERIFICATION_LABELS[f.verification]),
    `rule <code>${t(f.ruleId)}</code>`,
  ].filter(Boolean);
  const out = [`<article class="finding" id="${anchor("finding", f.id)}">`];
  out.push(`<div class="finding-top">${pill(findingSeverity(f))}<h4>${t(f.title)}</h4></div>`);
  out.push(`<p class="finding-sub">${sub.join('<span class="sep" aria-hidden="true"> · </span>')}</p>`);
  if (f.element?.textSample && f.element.selector !== r.target.regionSelector) {
    out.push(`<blockquote class="sample"><span class="vh">Text on the page: </span>“${t(f.element.textSample)}”</blockquote>`);
  }
  out.push(`<p class="why">${t(f.reason)}</p>`);
  if (f.suggestion) out.push(`<div class="callout"><span class="callout-k">Suggested action</span><p>${inlineCode(f.suggestion)}</p></div>`);
  const meta: string[] = [];
  if (f.element) meta.push(`<div><dt>Element</dt><dd><code>${t(f.element.selector)}</code></dd></div>`);
  if (f.claimIds.length) meta.push(`<div><dt>Evidence</dt><dd class="claim-links">${f.claimIds.map((id) => claimLink(id, known)).join(" ")}</dd></div>`);
  if (f.exception) meta.push(`<div><dt>${h(exceptionLabel(f, g))}</dt><dd>${t(f.exception.reason)} (review by ${t(f.exception.reviewBy)})</dd></div>`);
  if (meta.length) out.push(`<dl class="finding-meta">${meta.join("")}</dl>`);
  out.push("</article>");
  return out.join("\n");
}

/* ------------------------------------------------------------------ */
/* Measurements                                                         */
/* ------------------------------------------------------------------ */

const MEASURES: [string, string][] = [
  [METRICS.cpl, "Characters per line"],
  [METRICS.lineCount, "Lines measured"],
  [METRICS.columnWidthPx, "Column width"],
  [METRICS.contentHeightPx, "Content height"],
  [METRICS.fontSizePx, "Font size"],
  [METRICS.xHeightPx, "x-height"],
  [METRICS.lineHeightRatio, "Line height"],
  [METRICS.paragraphGapEm, "Paragraph gap"],
  [METRICS.fontWeight, "Font weight"],
  [METRICS.textAlign, "Text alignment"],
  [METRICS.fontDeclared, "Declared font"],
  [METRICS.fontRendered, "First available font"],
];

const round = (n: number | null) => (n === null ? "?" : String(Math.round(n * 100) / 100));

function measureRow(label: string, o: Observation): string[] {
  const numeric = typeof o.value === "number";
  const value = numeric ? h(fmtValue(o.value, o.unit)) : o.value === null ? "unknown" : `<span class="val-wrap">${t(String(o.value))}</span>`;
  const d = o.distribution;
  const spread = d ? `${round(d.p10)}–${round(d.p90)} <span class="muted">(p10–p90, n=${d.count})</span>` : '<span class="muted">—</span>';
  const status = `${h(o.status)}${o.unknownReason ? `: ${t(o.unknownReason)}` : ""}`;
  return [`${h(label)}<span class="key">${h(o.metric)}</span>`, value, spread, status, `<code>${t(o.method)}</code>`];
}

/* ------------------------------------------------------------------ */
/* Page                                                                 */
/* ------------------------------------------------------------------ */

interface Section {
  id: string;
  label: string;
  folio: string;
  tone: "tone-measure" | "tone-review" | "tone-cite" | "tone-plain";
  html: string;
}

export function reportToHtml(r: Report, opts: ReportHtmlOptions = {}): string {
  const opErrors = operationalErrors(r);
  const scenarioLabel = (id: string) => r.scenarios.find((s) => s.id === id)?.label ?? id;
  // Claim links only when the evidence section that holds their targets is rendered.
  const known = new Set(r.sourcesConsulted.length ? Object.keys(r.claimRevisions) : []);
  const by = (k: FindingKind) => r.findings.filter((f) => f.kind === k);
  const g = opts.gate;
  const ctx: Ctx = { r, known, gate: g, scenarioLabel };
  const fails = by("accessibility-failure");
  const reviews = by("needs-review");
  const untested = by("unsupported-check");
  const experiments = by("experiment-idea");
  const passes = by("pass");
  const expInPolicy = !!r.policy?.failOn.includes("experiment-idea") || !!r.policy?.warnOn.includes("experiment-idea");
  const completed = r.scenarios.filter((s) => r.observations.some((o) => o.metric === METRICS.scenarioCompleted && o.scenarioId === s.id && o.value === true)).length;
  // Anything the policy fails or warns on is listed to act on, whatever its kind.
  const gated = new Set<Finding>(g ? [...g.failing, ...g.warnings] : []);
  const act = r.findings.filter((f) => f.kind === "accessibility-failure" || f.kind === "needs-review" || (gated.has(f) && f.kind !== "unsupported-check" && f.kind !== "pass"));
  const actSet = new Set(act);
  const advisory = r.findings.filter((f) => (f.kind === "heuristic-deviation" || f.kind === "preference") && !actSet.has(f));
  const optionalExperiments = experiments.filter((f) => !actSet.has(f));
  const sections: Section[] = [];

  /* Header: verdict first ----------------------------------------- */
  // The headline follows the policy gate when there is one, so badge and words agree.
  const blocking = g ? g.failing : fails;
  const toCheck = g ? g.warnings : [...reviews, ...untested];
  const inconclusive = !opErrors.length && completed === 0;
  const status = opErrors.length ? "error" : inconclusive ? "info" : g ? g.status : "info";
  const badge = opErrors.length ? "ERROR" : inconclusive ? "INCONCLUSIVE" : g ? g.status.toUpperCase() : "INSPECTED";
  let headline: string;
  if (opErrors.length) headline = "The page could not be inspected as requested.";
  else if (inconclusive) headline = "No scenario completed, so nothing on the page was checked.";
  else if (blocking.length) {
    const n = blocking.length;
    headline = blocking.every((f) => f.kind === "accessibility-failure") ? `${plural(n, "accessibility failure")} to fix` : `${plural(n, "finding")} ${n === 1 ? "fails" : "fail"} the policy`;
  } else if (toCheck.length) headline = `No ${g ? "blocking findings" : "failures found"}; ${plural(toCheck.length, "item")} to check`;
  else if (g?.expiredExceptions.length) headline = `No open findings, but ${plural(g.expiredExceptions.length, "exception")} expired`;
  else if (g?.excepted.length) headline = `No open findings; ${plural(g.excepted.length, "finding")} covered by accepted exceptions`;
  else headline = "No failures or items to check";
  const tally = [
    plural(fails.length, "failure"),
    `${reviews.length} to review`,
    untested.length ? `${untested.length} not tested` : null,
    `${advisory.length} advisory`,
    plural(passes.length, "passed check"),
  ]
    .filter(Boolean)
    .join('<span class="sep" aria-hidden="true"> · </span>');
  let gateLine: string;
  if (opErrors.length) gateLine = "Policy not evaluated.";
  else if (g) {
    const expired = g.expiredExceptions.length ? `, ${plural(g.expiredExceptions.length, "expired exception")}` : "";
    gateLine = `Policy gate${inconclusive ? ` ${g.status.toUpperCase()}` : ""}: ${g.failing.length} failing, ${plural(g.warnings.length, "warning")}, ${g.excepted.length} excepted${expired}.`;
  } else gateLine = "Policy gate not evaluated.";
  const jump = opErrors.length
    ? `<a href="#incomplete">What went wrong</a>`
    : act.length
      ? `<a href="#act">Go to the ${plural(act.length, "finding")}</a>`
      : untested.length
        ? `<a href="#untested">Go to what was not tested</a>`
        : "";
  const env = r.environment;
  const head = `<header class="panel report-head" id="top">
<div class="index" aria-hidden="true"><span>Local inspection</span></div>
<h1>${h(targetLabel(r))}</h1>
<p class="target-url">${targetLink(r.target.url)}</p>
<div class="verdict verdict-${status}">
<span class="badge ${status}">${badge}</span>
<div class="verdict-text"><p class="verdict-head">${h(headline)}</p><p class="verdict-tally">${tally}</p><p class="verdict-gate">${h(gateLine)}${jump ? ` ${jump}` : ""}</p></div>
</div>
<dl class="run-meta">
<div><dt>Reading region</dt><dd><code>${t(r.target.regionSelector ?? "(whole document)")}</code> <span class="muted">${h(REGION_METHOD_LABELS[r.target.regionMethod])}</span></dd></div>
<div><dt>Browser</dt><dd>${t(env.browser ?? "unknown")} ${t(env.browserVersion ?? "")}</dd></div>
<div><dt>Viewport</dt><dd><span class="nums">${env.viewport.width}×${env.viewport.height} @${env.viewport.deviceScaleFactor}x</span>, ${h(env.colorScheme)} scheme, fonts ${t(env.fontsStatus ?? "unknown")}</dd></div>
<div><dt>Created</dt><dd><time class="nums" datetime="${t(r.createdAt)}">${t(r.createdAt.replace("T", " ").replace(/\.\d+Z$|Z$/, " UTC"))}</time> <span class="muted">${t(env.tool)} ${t(env.toolVersion)}, registry ${t(r.registryVersion)}</span></dd></div>
</dl>
<p class="disclaimer">Automated checks describe what was tested, not complete accessibility conformance. No readability score is computed.</p>
</header>`;

  /* Incomplete ------------------------------------------------------ */
  if (opErrors.length) {
    sections.push({ id: "incomplete", label: "Incomplete", folio: "Incomplete", tone: "tone-review", html: `<h2>Inspection incomplete</h2><ul>${opErrors.map((e) => `<li>${t(e)}</li>`).join("")}</ul>` });
  }

  /* Overview -------------------------------------------------------- */
  const stats: [string, number | string, string][] = [
    ["Failures", fails.length, fails.length ? "fail" : ""],
    ["To review", reviews.length, reviews.length ? "review" : ""],
    ["Not tested", untested.length, untested.length ? "review" : ""],
    ["Advisory", advisory.length, ""],
    ["Passed checks", passes.length, ""],
    ["Scenarios run", `${completed}<span class="of"> of ${r.scenarios.length}</span>`, ""],
  ];
  sections.push({
    id: "overview",
    label: "Overview",
    folio: "Overview",
    tone: "tone-measure",
    html: `<h2>Overview</h2><dl class="stats">${stats.map(([k, v, cls]) => `<div class="stat${cls ? ` ${cls}` : ""}"><dt>${h(k)}</dt><dd>${v}</dd></div>`).join("")}</dl>`,
  });

  /* To act on ------------------------------------------------------- */
  if (act.length) {
    const parts = ["<h2>Findings to act on</h2>"];
    const policyOnly = act.some((f) => f.kind !== "accessibility-failure" && f.kind !== "needs-review");
    if (policyOnly) parts.push('<p class="lede">Includes advisory findings that your policy fails or warns on.</p>');
    for (const kind of KIND_ORDER) {
      const fs = act.filter((f) => f.kind === kind);
      if (!fs.length) continue;
      parts.push(`<h3>${h(KIND_LABELS[kind])} <span class="count">${fs.length}</span></h3>`, ...fs.map((f) => renderFinding(f, ctx)));
    }
    sections.push({ id: "act", label: `To act on (${act.length})`, folio: "Checks", tone: "tone-review", html: parts.join("\n") });
  }

  /* Not tested ------------------------------------------------------ */
  if (untested.length) {
    sections.push({
      id: "untested",
      label: `Not tested (${untested.length})`,
      folio: "Gaps",
      tone: "tone-review",
      html: ["<h2>Not tested</h2>", '<p class="lede">These checks could not be run automatically on this page. They are gaps in coverage, not passes: check them by hand.</p>', ...untested.map((f) => renderFinding(f, ctx))].join("\n"),
    });
  }

  /* Optional -------------------------------------------------------- */
  if (advisory.length || optionalExperiments.length) {
    const parts = ["<h2>Optional improvements</h2>", '<p class="lede">These do not affect WCAG A/AA conformance: stricter targets, preferences and ideas to test.</p>'];
    const heur = advisory.filter((f) => f.kind === "heuristic-deviation");
    const aaa = heur.filter((f) => f.ruleId === "contrast-target" && !f.exception);
    const otherHeur = heur.filter((f) => !(f.ruleId === "contrast-target" && !f.exception));
    if (aaa.length) {
      const rows = groupAaa(aaa, r.observations, r.policy);
      const totalEl = rows.reduce((s, row) => s + row.elements, 0);
      parts.push(`<h3>Enhanced contrast targets <span class="count">${plural(rows.length, "colour pair")}, ${plural(totalEl, "element")}</span></h3>`);
      parts.push("<p>All listed pairs pass WCAG 1.4.3 AA. They are below the WCAG 1.4.6 AAA or policy contrast target (not an AA failure).</p>");
      parts.push(
        table(
          "Enhanced contrast targets",
          [{ label: "Text" }, { label: "Colours" }, { label: "Ratio", num: true }, { label: "Target", num: true }, { label: "Elements", num: true }, { label: "Example element" }],
          rows.map((row) => [
            row.textSample ? `<q>${t(row.textSample)}</q>` : '<span class="muted">—</span>',
            colorPair(row.fg, row.fg, row.bg),
            t(row.ratio),
            t(row.target || "—"),
            String(row.elements),
            row.selector ? `<code>${t(row.selector)}</code>` : '<span class="muted">—</span>',
          ]),
        ),
      );
    }
    for (const [label, fs] of [["Heuristic deviations", otherHeur], [KIND_LABELS.preference, advisory.filter((f) => f.kind === "preference")]] as [string, Finding[]][]) {
      if (!fs.length) continue;
      parts.push(`<h3>${h(label)} <span class="count">${fs.length}</span></h3>`, ...fs.map((f) => renderFinding(f, ctx)));
    }
    if (optionalExperiments.length) {
      const exp = optionalExperiments;
      parts.push(`<h3>Experiment ideas <span class="count">${exp.length}</span></h3>`);
      if (opts.collapseExperiments && !expInPolicy) {
        parts.push(`<p>${exp.length === 1 ? "An optional idea to test with readers; it does not affect the verdict." : "Optional ideas to test with readers; they do not affect the verdict."}</p>`);
        parts.push(`<ul class="plain-list">${exp.map((f) => `<li>${t(f.title)}</li>`).join("")}</ul>`);
      } else parts.push(...exp.map((f) => renderFinding(f, ctx)));
    }
    sections.push({ id: "optional", label: `Optional (${advisory.length + optionalExperiments.length})`, folio: "Optional", tone: "tone-plain", html: parts.join("\n") });
  }

  /* Passed ---------------------------------------------------------- */
  if (passes.length) {
    const items = passes.map((f) => {
      const sub = [f.wcag ? `WCAG ${h(f.wcag.criterion)} (${h(f.wcag.level)})` : null, h(scenarioLabel(f.scenarioId)), h(VERIFICATION_LABELS[f.verification])].filter(Boolean).join('<span class="sep" aria-hidden="true"> · </span>');
      return `<li>${pill(findingSeverity(f))}<span class="pass-text"><span class="pass-title">${t(f.title)}</span><span class="pass-sub">${sub}</span></span></li>`;
    });
    sections.push({
      id: "passed",
      label: `Passed (${passes.length})`,
      folio: "Verified",
      tone: "tone-measure",
      html: `<h2>Passed checks</h2><details><summary>Show ${plural(passes.length, "passed check")}</summary><ul class="pass-list" role="list">${items.join("")}</ul></details>`,
    });
  }

  /* Measurements ---------------------------------------------------- */
  const base = (m: string) => r.observations.find((o) => o.metric === m && o.scenarioId === "baseline");
  const mRows = MEASURES.flatMap(([m, label]) => {
    const o = base(m);
    return o ? [measureRow(label, o)] : [];
  });
  const contrast = r.observations.filter((o) => o.metric === METRICS.contrastSample && o.scenarioId === "baseline");
  if (mRows.length || contrast.length) {
    const key = (m: string) => {
      const o = base(m);
      if (!o || typeof o.value !== "number") return null;
      return `${fmtValue(o.value, o.unit)}${o.status === "estimated" ? " (estimated)" : ""}`;
    };
    const keyStats = (
      [
        ["Characters per line", key(METRICS.cpl)],
        ["Font size", key(METRICS.fontSizePx)],
        ["Line height", key(METRICS.lineHeightRatio)],
        ["Column width", key(METRICS.columnWidthPx)],
      ] as [string, string | null][]
    ).filter(([, v]) => v !== null);
    const parts = ["<h2>Measurements</h2>", '<p class="lede">Baseline scenario, reading region only. Characters per line is the median over full lines; font size, line height and weight come from the text style that covers the most characters; column width is the region’s box.</p>'];
    if (keyStats.length) parts.push(`<dl class="stats">${keyStats.map(([k, v]) => `<div class="stat"><dt>${h(k)}</dt><dd>${h(v!)}</dd></div>`).join("")}</dl>`);
    if (mRows.length) {
      parts.push(
        `<details><summary>All typography measurements (${mRows.length})</summary>${table("Typography measurements", [{ label: "Measure" }, { label: "Value", num: true }, { label: "Spread", num: true }, { label: "Status" }, { label: "Method" }], mRows)}</details>`,
      );
    }
    if (contrast.length) {
      const views = contrast.map(contrastSampleView);
      const failing = views.filter((v) => v.pass === false).length;
      const manual = views.filter((v) => v.pass === null).length;
      const note = [failing ? `${failing} below AA` : null, manual ? `${manual} to check manually` : null].filter(Boolean).join(", ");
      parts.push(
        `<details><summary>Baseline contrast samples (${contrast.length}${note ? `; ${note}` : ""})</summary>${table(
          "Baseline contrast samples",
          [{ label: "Text" }, { label: "Colours" }, { label: "Ratio", num: true }, { label: "Size" }, { label: "Result" }, { label: "Element" }],
          views.map((v) => [
            v.text ? `<q>${t(v.text)}</q>` : '<span class="muted">—</span>',
            colorPair(v.fg, v.fill, v.bg),
            v.ratio === null ? '<span class="muted">unknown</span>' : `${v.ratio.toFixed(2)}:1`,
            v.large ? "large" : "normal",
            `<span class="result ${v.pass === true ? "ok" : v.pass === false ? "bad" : "manual"}">${t(v.result)}</span>`,
            `<code>${t(v.selector)}</code>`,
          ]),
        )}</details>`,
      );
    }
    sections.push({ id: "measurements", label: "Measurements", folio: "Measured", tone: "tone-measure", html: parts.join("\n") });
  }

  /* Coverage -------------------------------------------------------- */
  {
    const parts = ["<h2>Coverage</h2>", '<div class="cols">'];
    parts.push(`<div><h3>Performed <span class="count">${r.coverage.performed.length}</span></h3><ul class="check-list" role="list">${r.coverage.performed.map((c) => `<li>${t(c)}</li>`).join("")}</ul></div>`);
    parts.push(
      `<div><h3>Not performed <span class="count">${r.coverage.notPerformed.length}</span></h3><ul class="gap-list" role="list">${r.coverage.notPerformed.map((c) => `<li><span class="gap-check">${t(c.check)}</span><span class="gap-why">${t(c.reason)}</span></li>`).join("")}</ul></div>`,
    );
    parts.push("</div>");
    if (r.uncertainty.length) parts.push(`<h3>Uncertainty</h3><ul>${r.uncertainty.map((u) => `<li>${t(u)}</li>`).join("")}</ul>`);
    sections.push({ id: "coverage", label: "Coverage", folio: "Scope", tone: "tone-review", html: parts.join("\n") });
  }

  /* Evidence -------------------------------------------------------- */
  if (r.sourcesConsulted.length && known.size) {
    const items = Object.entries(r.claimRevisions).map(([id, rev]) => {
      const c = getClaim(id);
      return `<li id="${anchor("claim", id)}"><code${CLAIM_RE.test(id) ? ' class="id"' : ""}>${t(id)}</code> <span class="muted">r${rev} · ${t(c?.kind ?? "?")}</span><span class="claim-title">${t(c?.title ?? "missing from registry")}${c?.noReliableQuantitativeImprovement ? ` <span class="nrqi">${h(NRQI)}</span>` : ""}</span></li>`;
    });
    sections.push({ id: "evidence", label: "Evidence", folio: "Citations", tone: "tone-cite", html: `<h2>Evidence consulted</h2><ul class="claim-list" role="list">${items.join("")}</ul>` });
  }

  /* Artifacts ------------------------------------------------------- */
  if (r.artifacts.length) {
    const items = r.artifacts.map((a) => {
      const p = oneLine(a.path);
      // Only plain relative paths become links. Schemes, absolute and network paths
      // (including Windows "\\host" forms, which browsers treat as "//host") stay text.
      const rel = p.replace(/\\/g, "/");
      const linkable = rel !== "" && !rel.includes(":") && !rel.startsWith("/");
      const path = linkable ? `<a href="${h(rel)}"><code>${h(p)}</code></a>` : `<code>${h(p)}</code>`;
      return `<li><span class="muted">${t(a.kind)}</span> ${path}${a.description ? ` — ${t(a.description)}` : ""}</li>`;
    });
    sections.push({ id: "outputs", label: "Outputs", folio: "Outputs", tone: "tone-plain", html: `<h2>Artifacts</h2><ul>${items.join("")}</ul>` });
  }

  const toc = `<nav class="panel toc" id="contents" aria-label="Contents"><ol>${sections.map((s) => `<li><a href="#${s.id}">${h(s.label)}</a></li>`).join("")}</ol></nav>`;
  const body = [
    head,
    toc,
    ...sections.map(
      (s) =>
        `<section class="panel ${s.tone}" id="${s.id}">\n<div class="index" aria-hidden="true"><span>${h(s.folio)}</span></div>\n${s.html}\n<p class="to-top"><a href="#contents">Back to contents</a></p>\n</section>`,
    ),
  ].join("\n");
  return htmlDocument(`${targetLabel(r)} · Readability Lab report`, body, REPORT_HTML_CSS);
}

/* ------------------------------------------------------------------ */
/* Styles added on top of the shared report CSS                         */
/* ------------------------------------------------------------------ */

const REPORT_HTML_CSS = `
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.muted{color:var(--body)}
.sep{color:var(--mark)}
.nums{font-variant-numeric:lining-nums tabular-nums}
.report-head h1{margin-top:4px;overflow-wrap:anywhere}
.target-url{margin:10px 0 0;max-width:none;font:500 1rem/1.4 var(--sign);overflow-wrap:anywhere}
.verdict{display:flex;flex-wrap:wrap;align-items:flex-start;gap:12px 18px;margin:22px 0 0;padding:16px 18px;border-radius:12px;background:var(--stage);border:1px solid var(--line);max-width:48rem}
.verdict .badge{flex:none;margin-top:2px}
.verdict-text{flex:1 1 18rem;min-width:0}
.verdict-text p{margin:0;max-width:none}
.verdict-head{font:600 clamp(1.125rem,1.6vw,1.3rem)/1.3 var(--sign);letter-spacing:-.012em;color:var(--ink)}
.verdict-text .verdict-tally{margin-top:4px;font:500 1rem/1.45 var(--figure);font-variant-numeric:lining-nums tabular-nums;color:var(--body)}
.verdict-text .verdict-gate{margin-top:6px;font-size:.9375rem;color:var(--body)}
.verdict-gate a{font-weight:600;white-space:nowrap}
.badge.info{background:var(--panel)}
.run-meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(13rem,1fr));gap:10px 24px;margin:20px 0 0}
.run-meta dt{font:500 .875rem/1.4 var(--sign);color:var(--body)}
.run-meta dd{margin:2px 0 0;color:var(--ink);font-size:.9375rem;overflow-wrap:anywhere}
.disclaimer{margin-top:18px;font-size:.9375rem}
.toc{padding-block:14px}
.toc ol{list-style:none;display:flex;flex-wrap:wrap;gap:6px 8px;margin:0;padding:0}
.toc li{margin:0}
.toc a{display:inline-block;padding:6px 12px;border-radius:999px;background:var(--stage);border:1px solid var(--line);font:500 .9375rem/1.3 var(--sign);text-decoration:none;color:var(--ink)}
.toc a:hover{border-color:var(--ink)}
.to-top{margin:22px 0 0;font:500 .9375rem/1.4 var(--sign)}
.lede{margin:-4px 0 0}
h3 .count{font:500 .9375rem/1 var(--figure);color:var(--body);font-variant-numeric:lining-nums tabular-nums;margin-inline-start:6px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(9.5rem,1fr));gap:8px;margin:0}
.lede+.stats{margin-top:16px}
.stat{background:var(--stage);border-radius:10px;padding:12px 14px;border:1px solid var(--line)}
.stat dt{font:500 .9375rem/1.35 var(--sign);color:var(--body)}
.stat dd{margin:4px 0 0;font:600 1.5rem/1.2 var(--figure);letter-spacing:-.01em;color:var(--ink);font-variant-numeric:lining-nums tabular-nums}
.stat .of{font-size:.6em;font-weight:500;color:var(--body);letter-spacing:0}
.stat.fail dd{text-decoration:underline wavy 2px var(--pencil);text-underline-offset:.22em;text-decoration-skip-ink:none}
.stat.review dd{text-decoration:underline dotted 2px var(--pencil);text-underline-offset:.22em;text-decoration-skip-ink:none}
.pill{display:inline-block;flex:none;font:600 .8125rem/1.3 var(--sign);letter-spacing:.02em;padding:3px 9px 5px;border-radius:6px;background:var(--stage);border:1px solid var(--line);color:var(--ink);white-space:nowrap}
.pill.fail{text-decoration:underline wavy 1.5px var(--pencil);text-underline-offset:.22em;text-decoration-skip-ink:none}
.pill.review{text-decoration:underline dotted 2px var(--pencil);text-underline-offset:.22em;text-decoration-skip-ink:none}
.pill.pass{background:var(--highlight);color:#17150f;border-color:transparent}
.pill.plain,.pill.advisory{background:transparent}
.finding{padding:18px 0;border-top:1px solid var(--line)}
h3+.finding{border-top:0;padding-top:2px}
.finding-top{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 10px}
.finding-top h4{margin:0;font:600 1.0625rem/1.35 var(--sign);letter-spacing:-.01em;flex:1 1 16rem;min-width:0}
.finding-sub{margin:6px 0 0;max-width:none;font-size:.9375rem;color:var(--body)}
.finding-sub code{font-size:.85em}
blockquote.sample{margin:12px 0 0;padding:6px 0 6px 14px;border-inline-start:3px solid var(--highlight);font:400 1.0625rem/1.45 var(--book);color:var(--ink);max-width:52ch}
.why{margin-top:10px}
.callout{margin:12px 0 0;padding:10px 14px;border-radius:10px;background:var(--stage);border:1px solid var(--line);max-width:56ch}
.callout-k{display:block;font:600 .875rem/1.4 var(--sign);color:var(--ink)}
.callout p{margin:2px 0 0;color:var(--ink)}
.callout code,.verdict code{background:var(--panel)}
.finding-meta{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:4px 14px;margin:12px 0 0;font-size:.9375rem;max-width:56rem}
.finding-meta>div{display:contents}
.finding-meta dt{font:500 .875rem/1.6 var(--sign);color:var(--body)}
.finding-meta dd{margin:0;overflow-wrap:anywhere;color:var(--ink)}
.finding-meta dd code{overflow-wrap:anywhere}
.claim-links{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center}
a.claim{display:inline-flex;align-items:center;min-block-size:24px;text-decoration:none}
a.claim code{text-decoration:underline 1.5px var(--cite);text-underline-offset:.2em}
a.claim:hover code{text-decoration-thickness:2px}
.plain-list{margin-top:8px}
details{margin-top:14px;border-top:1px solid var(--line);padding-top:10px}
details+details{margin-top:6px}
summary{cursor:pointer;font:600 1rem/1.4 var(--sign);color:var(--ink);padding-block:6px;max-width:none}
summary::marker{color:var(--mark)}
details>.table-wrap{margin-top:10px}
.pass-list{list-style:none;padding:0;margin:8px 0 0}
.pass-list>li{display:flex;align-items:baseline;gap:10px;margin:0;padding:8px 0;border-top:1px solid var(--line);max-width:none}
.pass-list>li:first-child{border-top:0}
.pass-text{display:flex;flex-direction:column;min-width:0}
.pass-title{color:var(--ink)}
.pass-sub{font-size:.875rem;color:var(--body)}
.key{display:block;font:400 .8125rem/1.35 var(--mono);color:var(--body)}
.swatch{display:inline-block;width:.85em;height:.85em;border-radius:3px;background:var(--c);border:1px solid var(--line);border-color:color-mix(in oklab,var(--ink) 26%,transparent);vertical-align:-.08em;margin-inline-end:4px}
.pair{display:inline-flex;align-items:center;gap:8px;white-space:nowrap}
.pair-v code{font-size:.85em}
.aa-chip{display:inline-flex;flex-direction:column;justify-content:center;gap:3px;flex:none;width:2.1em;height:1.5em;padding:0 6px;border-radius:5px;background:var(--bg);border:1px solid var(--line);border-color:color-mix(in oklab,var(--ink) 26%,transparent)}
.aa-chip::before,.aa-chip::after{content:"";display:block;height:3px;border-radius:2px;background:var(--fg)}
.aa-chip::after{width:62%}
.val-wrap{white-space:normal;overflow-wrap:anywhere}
.cell-k{display:none}
th.num,td.num{text-align:end}
td q{quotes:"“" "”";color:var(--ink)}
td .result.bad{text-decoration:underline wavy 1.5px var(--pencil);text-underline-offset:.22em;text-decoration-skip-ink:none}
td .result.manual{text-decoration:underline dotted 2px var(--pencil);text-underline-offset:.22em;text-decoration-skip-ink:none}
.cols{display:grid;grid-template-columns:minmax(0,1fr);gap:4px 32px}
.cols h3{margin-top:10px}
.check-list,.gap-list{list-style:none;padding:0;margin:0}
.check-list>li,.gap-list>li{margin:0;padding:8px 0;border-top:1px solid var(--line);max-width:none}
.check-list>li:first-child,.gap-list>li:first-child{border-top:0;padding-top:2px}
.gap-check{display:block;color:var(--ink)}
.gap-why{display:block;font-size:.9375rem;color:var(--body)}
.claim-list{list-style:none;padding:0;margin:0;columns:2 22rem;column-gap:32px}
.claim-list>li{break-inside:avoid;margin:0;padding:8px 0;border-top:1px solid var(--line);max-width:none}
.claim-list>li:target{background:var(--stage);outline:2px solid var(--cite);outline-offset:2px;border-radius:4px;padding-inline:8px;margin-inline:-8px;border-top-color:transparent}
.claim-title{display:block;color:var(--ink);font-size:.9375rem}
.nrqi{color:var(--body)}
@media (min-width:64rem){.cols{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}}
@media (max-width:60rem){
  .verdict{padding:14px}
  .finding-meta{grid-template-columns:minmax(0,1fr);gap:0}
  .finding-meta dd{margin-bottom:8px}
  table.stack{min-width:0!important}
  table.stack,table.stack tbody,table.stack tr,table.stack td{display:block}
  table.stack thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  table.stack tr{padding:10px 14px;border-bottom:1px solid var(--line)}
  table.stack tr:last-child{border-bottom:0}
  table.stack tbody td{display:grid;grid-template-columns:6.5rem minmax(0,1fr);gap:10px;padding:3px 0;border:0;max-width:none!important;min-width:0!important;text-align:start;white-space:normal}
  table.stack .cell-k{display:block;font:600 .875rem/1.5 var(--sign);color:var(--body)}
  table.stack .cell-v{min-width:0;overflow-wrap:anywhere}
  table.stack .pair{white-space:normal;flex-wrap:wrap}
  table.stack code{overflow-wrap:anywhere}
}
@media (prefers-contrast:more){
  .swatch,.aa-chip{border-color:var(--ink)}
}
@media (forced-colors:active){
  .pill,.stat,.verdict,.callout,.toc a,.aa-chip,.swatch{border:1px solid CanvasText}
  .swatch,.aa-chip{forced-color-adjust:none}
  .claim-list>li:target{outline-color:Highlight}
  blockquote.sample{border-inline-start-color:CanvasText}
}
@media print{
  .toc,.to-top{display:none}
  details::details-content{content-visibility:visible;display:block}
  summary{list-style:none}
}`;
