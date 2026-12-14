import { groupAaa, type AaaRow } from "./aaa.js";
import { contrastThresholds } from "./color.js";
import { KIND_LABELS, KIND_ORDER, plural } from "./labels.js";
import { claimRevisions, getClaim, getRegistry, sourcesForClaims } from "./registry/index.js";
import { evaluate, getRule, METRICS, sampleMembers, selectorHash, visibleTextChange, type GateResult } from "./rules.js";
import type { Recipe, RuleException, TypographySettings } from "./schemas/presentation.js";
import {
  Policy as PolicySchema,
  Report,
  type Environment,
  type Finding,
  type FindingKind,
  type Observation,
  type PolicyInput,
  type Scenario,
} from "./schemas/report.js";
import { NRQI } from "./version.js";

export { groupAaa, type AaaRow } from "./aaa.js";
export { KIND_LABELS, KIND_ORDER, plural } from "./labels.js";

export const ALWAYS_NOT_PERFORMED: { check: string; reason: string }[] = [
  { check: "Assistive technology (screen readers, voice control)", reason: "Not automated by this tool." },
  { check: "Keyboard operability and focus visibility of page controls", reason: "Not automated for arbitrary pages; Readability Lab's own controls are tested separately." },
  { check: "Browser text-only zoom", reason: "Automation cannot set the user text-size preference; page zoom is approximated instead." },
  { check: "Apparent size (x-height at viewing distance), display luminance, ambient light, glare", reason: "Cannot be inferred from page styles." },
  { check: "Reading speed, comprehension, comfort", reason: "Require experiments with readers; no score is computed." },
  { check: "Complete WCAG conformance", reason: "Only the checks listed under 'performed' were run." },
];

const SCENARIO_CHECKS: Record<Scenario["kind"], string> = {
  baseline: "Rendered line lengths, computed typography, contrast of sampled text, clipping at baseline",
  "text-spacing": "WCAG 1.4.12 text-spacing overrides in a real browser",
  "reflow-320": "WCAG 1.4.10 reflow at 320×256 CSS px in a real browser",
  "zoom-200": "200% page zoom",
  recipe: "Recipe applied and re-measured",
  profile: "Reader profile applied and re-measured",
  custom: "Custom scenario",
};

export interface BuildReportInput {
  id?: string;
  target: Report["target"];
  environment: Environment;
  scenarios: Scenario[];
  observations: Observation[];
  policy?: PolicyInput;
  proposed?: { recipe?: Recipe | null; settings?: TypographySettings | null } | null;
  preferences?: string[];
  exceptions?: RuleException[];
  artifacts?: Report["artifacts"];
  uncertainty?: string[];
}

export function operationalErrors(r: Pick<Report, "observations">): string[] {
  return r.observations.filter((o) => o.metric === METRICS.measurementError).map((o) => o.unknownReason ?? "unknown error");
}

export function buildReport(input: BuildReportInput): Report {
  const findings = evaluate({
    observations: input.observations,
    scenarios: input.scenarios,
    policy: input.policy,
    viewportWidth: input.environment.viewport.width,
    regionMethod: input.target.regionMethod,
    extraExceptions: [...(input.exceptions ?? []), ...(input.proposed?.recipe?.exceptions ?? [])],
  });
  const claimIds = new Set<string>();
  for (const f of findings) f.claimIds.forEach((c) => claimIds.add(c));
  const completed = (id: string) => input.observations.some((o) => o.metric === METRICS.scenarioCompleted && o.scenarioId === id && o.value === true);
  const kinds = new Set(input.scenarios.map((s) => s.kind));
  const notPerformed = [...ALWAYS_NOT_PERFORMED];
  if (!input.observations.some((o) => o.metric === METRICS.readingControls && o.value === true)) {
    notPerformed.push({ check: "Arbitrary reader-adjustment controls", reason: "Only Readability Lab controls or [data-reading-controls] markers are detected automatically." });
  }
  if (!kinds.has("text-spacing")) notPerformed.push({ check: "WCAG 1.4.12 text spacing", reason: "Scenario not requested." });
  if (!kinds.has("reflow-320")) notPerformed.push({ check: "WCAG 1.4.10 reflow", reason: "Scenario not requested." });
  if (!kinds.has("zoom-200")) notPerformed.push({ check: "200% zoom approximation", reason: "Scenario not requested." });
  for (const rule of input.policy?.disabledRules ?? []) notPerformed.push({ check: rule, reason: "Rule disabled by policy." });
  const uncertainty = [...(input.uncertainty ?? [])];
  const unknowns = input.observations.filter((o) => o.status === "unknown" && o.metric !== METRICS.readingControls);
  if (unknowns.length) {
    const distinct = new Set(unknowns.map((o) => `${o.metric}|${o.element?.selector ?? ""}`)).size;
    const scCount = new Set(unknowns.map((o) => o.scenarioId)).size;
    const across = unknowns.length > distinct || scCount > 1 ? ` (${plural(unknowns.length, "observation")} across ${plural(scCount, "scenario")})` : "";
    uncertainty.push(`${plural(distinct, "measurement")} could not be determined${across} and ${distinct === 1 ? "was" : "were"} not treated as passing.`);
  }
  const estimated = input.observations.filter((o) => o.status === "estimated");
  if (estimated.length) {
    const distinct = new Set(estimated.map((o) => `${o.metric}|${o.element?.selector ?? ""}`)).size;
    const scCount = new Set(estimated.map((o) => o.scenarioId)).size;
    const across = estimated.length > distinct || scCount > 1 ? ` (${plural(estimated.length, "observation")} across ${plural(scCount, "scenario")})` : "";
    uncertainty.push(`${plural(distinct, "measurement")} ${distinct === 1 ? "is an estimate" : "are estimates"} (e.g. font availability)${across}.`);
  }
  const xh = input.observations.find((o) => o.metric === METRICS.xHeightPx && o.scenarioId === "baseline" && o.status === "measured");
  uncertainty.push(xh ? "Font size and x-height are measured; apparent size also depends on viewing distance, which cannot be known from the page." : "Nominal font size is reported; apparent size depends on the font's x-height and viewing distance, which are not measured.");
  return Report.parse({
    format: "readability-lab/report",
    formatVersion: 1,
    id: input.id ?? `report-${Date.now().toString(36)}`,
    createdAt: new Date().toISOString(),
    target: input.target,
    environment: input.environment,
    scenarios: input.scenarios,
    observations: input.observations,
    findings,
    proposed: input.proposed ? { recipe: input.proposed.recipe ?? null, settings: input.proposed.settings ?? null } : null,
    preferences: input.preferences ?? [],
    sourcesConsulted: sourcesForClaims([...claimIds]).map((s) => s.id),
    claimRevisions: claimRevisions(claimIds),
    coverage: {
      performed: input.scenarios.filter((s) => completed(s.id)).map((s) => `${SCENARIO_CHECKS[s.kind]}${s.fidelity === "approximation" ? " — approximation" : ""}`),
      notPerformed: [...notPerformed, ...input.scenarios.filter((s) => !completed(s.id)).map((s) => ({ check: SCENARIO_CHECKS[s.kind], reason: "Scenario was requested but did not complete." }))],
    },
    uncertainty,
    artifacts: input.artifacts ?? [],
    registryVersion: getRegistry().registryVersion,
    policy: PolicySchema.parse(input.policy ?? { format: "readability-lab/policy", formatVersion: 1 }),
  });
}

/* ------------------------------------------------------------------ */
/* Comparison                                                           */
/* ------------------------------------------------------------------ */

const COMPARED_METRICS = [
  METRICS.cpl,
  METRICS.lineCount,
  METRICS.columnWidthPx,
  METRICS.contentHeightPx,
  METRICS.fontSizePx,
  METRICS.lineHeightRatio,
  METRICS.paragraphGapEm,
  METRICS.fontWeight,
  METRICS.textAlign,
  METRICS.fontRendered,
] as const;

export interface MetricDelta {
  metric: string;
  before: Observation["value"];
  after: Observation["value"];
  unit: string | null;
  delta: number | null;
  beforeStatus: string | null;
  afterStatus: string | null;
}

export interface UnverifiedFinding {
  finding: Finding;
  /** Why the absence of this finding in the after report is not a confirmed fix. */
  reason: string;
}

export interface ReportComparison {
  comparable: boolean;
  conditionDifferences: string[];
  metrics: MetricDelta[];
  /**
   * Findings absent from the after report AND affirmatively re-measured as passing there:
   * same rule (enabled, same rule-relevant policy settings), same scenario conditions,
   * same element, with a passing measurement in the after report.
   */
  findingsResolved: Finding[];
  findingsIntroduced: Finding[];
  /** Findings from checks that ran before but not after (or not at the same fidelity): not resolved, untested. */
  findingsUntested: Finding[];
  /**
   * Findings absent from the after report whose fix cannot be confirmed: the rule was
   * disabled or its policy settings changed, the rule is unknown, conditions or coverage
   * differ, or the after measurement is unknown, missing or incomplete.
   */
  findingsUnverified: UnverifiedFinding[];
  findingCounts: { before: Record<string, number>; after: Record<string, number> };
  minContrast: { before: number | null; after: number | null };
}

function minContrast(r: Report): number | null {
  const v = r.observations.filter((o) => o.metric === METRICS.contrastSample && o.scenarioId === "baseline" && o.status === "measured" && o.details.layersVerified !== false && typeof o.value === "number").map((o) => o.value as number);
  return v.length ? Math.round(Math.min(...v) * 100) / 100 : null;
}

const findingKey = (f: Finding) => `${f.ruleId}|${f.kind}|${f.scenarioId}|${f.element?.selector ?? ""}|${f.kind === "pass" ? "" : f.title.replace(/[\d.]+/g, "#")}`;

function countKinds(fs: Finding[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of fs) out[f.kind] = (out[f.kind] ?? 0) + 1;
  return out;
}

/** Policy fields that change which findings a rule produces. */
const RULE_POLICY_FIELDS: Record<string, (keyof NonNullable<Report["policy"]>)[]> = {
  "contrast-target": ["contrastTarget", "conformanceTarget"],
  "cpl-range": ["ranges"],
  "font-size-range": ["ranges"],
  "line-height-range": ["ranges"],
  "paragraph-gap": ["ranges"],
  "experiment-line-height": ["ranges"],
};

/** Metric whose measured (not unknown) presence in the after report confirms a range/typography rule was re-evaluated. */
const RULE_METRIC: Record<string, string> = {
  "cpl-range": METRICS.cpl,
  "font-size-range": METRICS.fontSizePx,
  "line-height-range": METRICS.lineHeightRatio,
  "experiment-line-height": METRICS.lineHeightRatio,
  "paragraph-gap": METRICS.paragraphGapEm,
  alignment: METRICS.textAlign,
  weight: METRICS.fontWeight,
  "font-fallback": METRICS.fontRendered,
  "script-scope": METRICS.script,
  polarity: METRICS.themePolarity,
};

const ofScenario = (r: Report, metric: string, scenarioId: string) => r.observations.filter((o) => o.metric === metric && o.scenarioId === scenarioId);

/**
 * Affirmative evidence, in the after report, that a finding absent there was re-measured
 * and passes. Returns null when confirmed, or the reason it is not.
 */
function unconfirmedReason(f: Finding, before: Report, after: Report, policy: NonNullable<Report["policy"]>): string | null {
  const sc = f.scenarioId;
  const obsIds = new Set(f.observationIds);
  const usedMetrics = new Set(before.observations.filter((o) => obsIds.has(o.id)).map((o) => o.metric));
  if (f.ruleId === "contrast-aa" || f.ruleId === "contrast-target") {
    if (f.kind === "unsupported-check") return "Native field contrast requires manual verification.";
    if (usedMetrics.has(METRICS.contrastCoverage)) {
      const cov = ofScenario(after, METRICS.contrastCoverage, sc)[0];
      return cov?.status === "measured" && cov.value === 0 ? null : "Contrast coverage is still incomplete or was not recorded in the after report.";
    }
    const samples = ofScenario(after, METRICS.contrastSample, sc);
    const passes = (o: Observation) => {
      if (o.status !== "measured" || typeof o.value !== "number" || o.details.layersVerified === false) return false;
      const large = !!o.details.large;
      const th = contrastThresholds(large);
      if (f.ruleId === "contrast-aa") return o.value >= th.AA;
      const target = Math.round(policy.contrastTarget * (large ? 4.5 / 7 : 1) * 100) / 100;
      return o.value >= Math.max(policy.conformanceTarget === "AAA" ? th.AAA : th.AA, target);
    };
    const sel = f.element?.selector;
    if (!sel) return samples.length && samples.every(passes) ? null : "No complete passing contrast measurement in the after report.";
    // A finding can represent several elements. The first selector alone cannot
    // establish that the rest of that group were checked again.
    const members = new Set([selectorHash(sel)]);
    for (const o of before.observations) {
      if (obsIds.has(o.id) && o.metric === METRICS.contrastSample) {
        for (const id of sampleMembers(o)) members.add(id);
      }
    }
    for (const o of samples) {
      for (const id of sampleMembers(o)) {
        if (!members.has(id)) continue;
        if (!passes(o)) return `The after measurement for ${sel} or its group is unknown, estimated, not fully verified or still below the threshold.`;
        members.delete(id);
      }
    }
    return members.size ? `The after report has no contrast measurement for ${sel} or another member of its group.` : null;
  }
  const metric = RULE_METRIC[f.ruleId];
  if (metric && after.findings.some((x) => x.ruleId === "script-scope" && x.kind === "unsupported-check") && f.ruleId in RULE_POLICY_FIELDS)
    return "The after report skipped Latin ranges for this script.";
  if (metric && after.findings.some((x) => x.ruleId === f.ruleId && x.scenarioId === sc && (x.kind === "needs-review" || x.kind === "unsupported-check")))
    return `Rule ${f.ruleId} could not be evaluated cleanly in the after report (reported as needs-review or unsupported).`;
  if (metric) {
    const o = ofScenario(after, metric, sc)[0];
    return o && o.status !== "unknown" ? null : `The after report has no measured ${metric}.`;
  }
  if (f.ruleId === "text-spacing" || f.ruleId === "reflow" || f.ruleId === "zoom-200" || f.ruleId === "clipping") {
    // Content must be the same at baseline, and nothing may have disappeared in this scenario,
    // so the finding cannot have vanished because its element was removed or hidden.
    const vb = ofScenario(before, METRICS.visibleText, "baseline")[0];
    const va = ofScenario(after, METRICS.visibleText, "baseline")[0];
    if (!vb || !va || vb.status === "unknown" || va.status === "unknown") return "Visible text identity was not recorded in both reports, so removal of the affected content cannot be ruled out.";
    if (vb.value !== va.value) return "The visible text of the region changed, so the affected content may have been removed rather than fixed.";
    if (sc !== "baseline") {
      const ch = visibleTextChange(after.observations, sc);
      if (!ch) return `Visible text was not recorded for scenario "${sc}" in the after report.`;
      if (ch.state === "changed") return `Text still disappears under scenario "${sc}" in the after report, so the affected element may now be hidden rather than fixed.`;
    }
    if (f.ruleId === "text-spacing") {
      const cov = ofScenario(after, METRICS.overrideCoverage, sc)[0];
      const d = (cov?.details ?? {}) as { unverifiable?: number; unchecked?: number };
      if (!cov || cov.value !== 0 || Number(d.unverifiable ?? 0) > 0 || Number(d.unchecked ?? 0) > 0) return "The spacing overrides were not verified on every text element in the after report.";
    }
    const pageFinding = usedMetrics.has(METRICS.pageHorizontalOverflow) || usedMetrics.has(METRICS.horizontalOverflowUnattributed);
    const elementFinding = usedMetrics.has(METRICS.horizontalOverflowElement) || usedMetrics.has(METRICS.scrollingProse);
    if (pageFinding || elementFinding) {
      const page = ofScenario(after, METRICS.pageHorizontalOverflow, sc)[0];
      if (page?.status !== "measured" || typeof page.value !== "boolean") return "Horizontal scrolling was not measured in the after report.";
      const elements = ofScenario(after, METRICS.horizontalOverflowElement, sc);
      const prose = ofScenario(after, METRICS.scrollingProse, sc);
      if (ofScenario(after, METRICS.horizontalOverflowUnattributed, sc).length || (page.value && !elements.length))
        return "The cause of horizontal scrolling is still unknown.";
      if (pageFinding && page.value) return "The page still scrolls horizontally.";
      if (elementFinding) {
        if (page.details.elementsTotal !== elements.length || page.details.scrollingProseTotal !== prose.length)
          return "The complete list of horizontally scrolling elements was not recorded.";
        if (!f.element || [...elements, ...prose].some((o) => !o.element || o.element.selector === f.element?.selector))
          return "The affected element may still require horizontal scrolling.";
      }
    }
    return null;
  }
  return `No re-measurement evidence is defined for rule ${f.ruleId}.`;
}

/** Compare two reports. Flags differing conditions so results aren't over-read. */
export function compareReports(before: Report, after: Report): ReportComparison {
  const diffs: string[] = [];
  const blocking: string[] = []; // differences that make any "resolved" claim unverifiable
  const vb = before.environment.viewport;
  const va = after.environment.viewport;
  if (vb.width !== va.width || vb.height !== va.height || vb.deviceScaleFactor !== va.deviceScaleFactor) {
    blocking.push("the viewport differs");
    diffs.push(`Viewport differs: ${vb.width}×${vb.height}@${vb.deviceScaleFactor} vs ${va.width}×${va.height}@${va.deviceScaleFactor}`);
  }
  if (before.environment.browser !== after.environment.browser || before.environment.browserVersion !== after.environment.browserVersion) {
    diffs.push(`Browser differs: ${before.environment.browser} ${before.environment.browserVersion} vs ${after.environment.browser} ${after.environment.browserVersion}`);
    blocking.push("the browser differs");
  }
  if (before.target.regionSelector !== after.target.regionSelector) {
    diffs.push(`Region selector differs: ${before.target.regionSelector} vs ${after.target.regionSelector}`);
    blocking.push("the reading region differs");
  }
  if (before.registryVersion !== after.registryVersion) diffs.push(`Evidence registry differs: ${before.registryVersion} vs ${after.registryVersion}`);
  const fp = (r: Report, m: string) => r.observations.find((o) => o.metric === m && o.scenarioId === "baseline" && o.status !== "unknown")?.value ?? null;
  // Full visible text (headings, links, control labels) when both reports have it; prose fingerprint otherwise.
  const vtB = fp(before, METRICS.visibleText);
  const vtA = fp(after, METRICS.visibleText);
  if (vtB !== null && vtA !== null) {
    if (vtB !== vtA) diffs.push(`Visible text differs (fingerprint ${vtB} vs ${vtA}).`);
  } else if (fp(before, METRICS.contentFingerprint) === null || fp(after, METRICS.contentFingerprint) === null) diffs.push("Content fingerprint missing from one report; cannot confirm identical content.");
  else if (fp(before, METRICS.contentFingerprint) !== fp(after, METRICS.contentFingerprint)) diffs.push(`Content differs (fingerprint ${fp(before, METRICS.contentFingerprint)} vs ${fp(after, METRICS.contentFingerprint)}).`);
  if ((vtB === null) !== (vtA === null)) diffs.push("Visible text identity is missing from one report; headings and control labels cannot be compared.");
  if (vtB !== vtA || (vtB === null && (!fp(before, METRICS.contentFingerprint) || fp(before, METRICS.contentFingerprint) !== fp(after, METRICS.contentFingerprint)))) {
    blocking.push("the visible text of the region changed or could not be verified");
  }
  if (before.environment.colorScheme !== after.environment.colorScheme) {
    diffs.push(`Color scheme differs: ${before.environment.colorScheme} vs ${after.environment.colorScheme}`);
    blocking.push("the color scheme differs");
  }
  if (before.environment.fontsStatus !== after.environment.fontsStatus) diffs.push(`Font loading state differs: ${before.environment.fontsStatus} vs ${after.environment.fontsStatus}`);

  const ran = (r: Report) => new Map(r.scenarios.filter((sc) => r.observations.some((o) => o.metric === METRICS.scenarioCompleted && o.scenarioId === sc.id && o.value === true)).map((sc) => [sc.id, `${sc.kind}|${sc.fidelity}|${sc.viewport ? `${sc.viewport.width}x${sc.viewport.height}@${sc.viewport.deviceScaleFactor}` : ""}`]));
  const ranB = ran(before);
  const ranA = ran(after);
  for (const [id, sig] of ranB) {
    if (!ranA.has(id)) diffs.push(`Scenario "${id}" ran before but not after; its findings are untested, not resolved.`);
    else if (ranA.get(id) !== sig) diffs.push(`Scenario "${id}" ran under different conditions (${sig} vs ${ranA.get(id)}).`);
  }
  for (const id of ranA.keys()) if (!ranB.has(id)) diffs.push(`Scenario "${id}" ran only after.`);
  if (JSON.stringify(before.policy) !== JSON.stringify(after.policy)) diffs.push("Policies differ between the reports.");
  const bothRan = (id: string) => ranB.has(id) && ranA.get(id) === ranB.get(id);

  const defaults = PolicySchema.parse({ format: "readability-lab/policy", formatVersion: 1 });
  const pb = before.policy ?? defaults;
  const pa = after.policy ?? defaults;
  /** Why this rule's results are not comparable between the two reports, or null. */
  const ruleIncomparable = (ruleId: string): string | null => {
    if (!getRule(ruleId)) return `Rule ${ruleId} is unknown to this version, so its result cannot be re-checked.`;
    if (pa.disabledRules.includes(ruleId)) return `Rule ${ruleId} is disabled in the after policy; it was not evaluated.`;
    if (pb.disabledRules.includes(ruleId)) return `Rule ${ruleId} is disabled in the before policy.`;
    const changed = (RULE_POLICY_FIELDS[ruleId] ?? []).filter((k) => JSON.stringify(pb[k]) !== JSON.stringify(pa[k]));
    if (changed.length) return `Policy settings used by rule ${ruleId} changed (${changed.join(", ")}).`;
    return null;
  };

  const metrics: MetricDelta[] = COMPARED_METRICS.map((m) => {
    const b = before.observations.find((o) => o.metric === m && o.scenarioId === "baseline");
    const a = after.observations.find((o) => o.metric === m && o.scenarioId === "baseline");
    const bv = b?.value ?? null;
    const av = a?.value ?? null;
    return {
      metric: m,
      before: bv,
      after: av,
      unit: a?.unit ?? b?.unit ?? null,
      delta: typeof bv === "number" && typeof av === "number" ? Math.round((av - bv) * 100) / 100 : null,
      beforeStatus: b?.status ?? null,
      afterStatus: a?.status ?? null,
    };
  });
  const bk = new Map(before.findings.filter((f) => f.kind !== "pass" && f.kind !== "experiment-idea").map((f) => [findingKey(f), f]));
  const ak = new Map(after.findings.filter((f) => f.kind !== "pass" && f.kind !== "experiment-idea").map((f) => [findingKey(f), f]));
  const resolved: Finding[] = [];
  const untested: Finding[] = [];
  const unverified: UnverifiedFinding[] = [];
  for (const [k, f] of bk) {
    if (ak.has(k)) continue;
    if (!bothRan(f.scenarioId)) {
      untested.push(f);
      continue;
    }
    const reason = blocking.length ? `Conditions differ (${blocking.join(", ")}).` : ruleIncomparable(f.ruleId) ?? unconfirmedReason(f, before, after, pa);
    if (reason) unverified.push({ finding: f, reason });
    else resolved.push(f);
  }
  return {
    comparable: diffs.length === 0,
    conditionDifferences: diffs,
    metrics,
    findingsResolved: resolved,
    // Only findings the before report could have produced under the same rule settings count as introduced.
    findingsIntroduced: [...ak].filter(([k, f]) => !bk.has(k) && bothRan(f.scenarioId) && !blocking.length && !ruleIncomparable(f.ruleId)).map(([, f]) => f),
    findingsUntested: untested,
    findingsUnverified: unverified,
    findingCounts: { before: countKinds(before.findings), after: countKinds(after.findings) },
    minContrast: { before: minContrast(before), after: minContrast(after) },
  };
}

/* ------------------------------------------------------------------ */
/* Rendering                                                            */
/* ------------------------------------------------------------------ */

const esc = (s: unknown) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");

export function fmtValue(v: Observation["value"], unit: string | null): string {
  if (v === null) return "unknown";
  if (typeof v === "number") return `${Math.round(v * 100) / 100}${unit && unit !== "ratio" ? ` ${unit}` : ""}`;
  return String(v);
}

/** Page-controlled text (title, URL) on one line, so it cannot add its own lines to the report. */
export const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, " ").trim();
/** Page-controlled text sample safe inside a Markdown code span (backticks cannot close it). */
const mdSample = (s: string) => oneLine(s).slice(0, 80).replace(/`/g, "'");

function renderFindingBullets(L: string[], fs: Finding[], regionSelector: string | null, g?: GateResult): void {
  for (const f of fs) {
    L.push(`- **${f.title}** — rule \`${f.ruleId}\`${f.wcag ? `, WCAG ${f.wcag.criterion} (${f.wcag.level})` : ""}, scenario \`${f.scenarioId}\`, verification: ${f.verification}`);
    if (f.element?.textSample && f.element.selector !== regionSelector) L.push(`  - Text: \`${mdSample(f.element.textSample)}\``);
    if (f.element) L.push(`  - Region: \`${oneLine(f.element.selector).replace(/`/g, "'")}\``);
    L.push(`  - Why: ${f.reason}`);
    if (f.suggestion) L.push(`  - Suggested action: ${f.suggestion}`);
    if (f.claimIds.length) L.push(`  - Evidence: ${f.claimIds.map((id) => `\`${id}\``).join(", ")}`);
    if (f.exception) {
      // Only the evaluated gate knows whether the exception still applies.
      const label = !g ? "Exception" : g.excepted.includes(f) ? "Accepted exception" : "Expired exception (no longer applied)";
      L.push(`  - ${label}: ${f.exception.reason} (review by ${f.exception.reviewBy})`);
    }
  }
}

export interface ContrastSampleView {
  text: string | null;
  selector: string;
  /** Foreground as measured, or a label for gradient and transparent fills. */
  fill: string;
  /** Foreground colour when it is a plain fill, else null. */
  fg: string | null;
  bg: string | null;
  ratio: number | null;
  large: boolean;
  aa: number;
  result: string;
  /** true: AA pass; false: below AA; null: needs a manual check or is an estimate. */
  pass: boolean | null;
}

/** One baseline contrast sample as the reports present it (shared by Markdown and HTML). */
export function contrastSampleView(o: Observation): ContrastSampleView {
  const d = o.details as { fg?: string; bg?: string; large?: boolean; textFill?: string; layersVerified?: boolean };
  const plainFill = d.textFill !== "background-clip-text" && d.textFill !== "transparent";
  const fill = d.textFill === "background-clip-text" ? "gradient fill" : d.textFill === "transparent" ? "transparent fill" : (d.fg ?? "?");
  const aa = contrastThresholds(!!d.large).AA;
  const size = d.large ? " (large text)" : "";
  const ratio = typeof o.value === "number" ? o.value : null;
  let result: string;
  let pass: boolean | null = null;
  if (o.status === "measured" && ratio !== null) {
    // Same rule as the contrast check: without verified painted layers a ratio is a lead, not a result.
    if (d.layersVerified === false) result = `${ratio >= aa ? "check manually" : `below ${aa}:1, check manually`}${size}: painted layers not verified`;
    else {
      pass = ratio >= aa;
      result = `${pass ? "AA pass" : `below ${aa}:1 AA`}${size}`;
    }
  } else result = `${o.status === "estimated" ? "estimated" : "check manually"}${o.unknownReason ? `: ${o.unknownReason}` : ""}`;
  return { text: o.element?.textSample ?? null, selector: o.element?.selector ?? "", fill, fg: plainFill ? (d.fg ?? null) : null, bg: d.bg ?? null, ratio, large: !!d.large, aa, result, pass };
}

export function reportToMarkdown(r: Report, opts: { gate?: GateResult; collapseExperiments?: boolean } = {}): string {
  const L: string[] = [];
  const obs = (m: string) => r.observations.find((o) => o.metric === m && o.scenarioId === "baseline");
  const opErrors = operationalErrors(r);
  L.push(`# Readability Lab report`, "");
  L.push(`- **Target:** ${oneLine(r.target.url)}${r.target.title ? ` — ${oneLine(r.target.title)}` : ""}`);
  L.push(`- **Reading region:** \`${oneLine(r.target.regionSelector ?? "(whole document)").replace(/`/g, "'")}\` (${r.target.regionMethod})`);
  L.push(`- **Conditions:** ${r.environment.browser ?? "unknown browser"} ${r.environment.browserVersion ?? ""}, viewport ${r.environment.viewport.width}×${r.environment.viewport.height} @${r.environment.viewport.deviceScaleFactor}x, color scheme ${r.environment.colorScheme}, fonts ${r.environment.fontsStatus ?? "unknown"}`);
  L.push(`- **Tool:** ${r.environment.tool} ${r.environment.toolVersion}, evidence registry ${r.registryVersion}`);
  L.push(`- **Created:** ${r.createdAt}`);
  if (opErrors.length) {
    L.push(`- **Verdict:** **ERROR** — the page could not be inspected as requested; policy not evaluated`);
  } else if (opts.gate) {
    const expired = opts.gate.expiredExceptions.length ? `, ${plural(opts.gate.expiredExceptions.length, "expired exception")}` : "";
    L.push(`- **Verdict:** **${opts.gate.status.toUpperCase()}** (${opts.gate.failing.length} failing, ${plural(opts.gate.warnings.length, "warning")}, ${opts.gate.excepted.length} excepted${expired})`);
  } else {
    const fails = r.findings.filter((f) => f.kind === "accessibility-failure").length;
    const reviews = r.findings.filter((f) => f.kind === "needs-review").length;
    L.push(`- **Verdict:** ${plural(fails, "accessibility failure")}, ${reviews} ${reviews === 1 ? "needs" : "need"} review — policy gate not evaluated`);
  }
  L.push("", "> Automated checks describe what was tested, not complete accessibility conformance. No readability score is computed.", "");

  if (opErrors.length) {
    L.push("## Inspection incomplete", "", ...opErrors.map((e) => `- ${oneLine(e)}`), "");
  }

  const completedScenarios = r.scenarios.filter((s) => r.observations.some((o) => o.metric === METRICS.scenarioCompleted && o.scenarioId === s.id && o.value === true)).length;
  L.push("## Summary", "", "| Result | Count |", "|---|---|");
  for (const kind of KIND_ORDER) {
    const count = r.findings.filter((f) => f.kind === kind).length;
    if (count > 0) L.push(`| ${KIND_LABELS[kind]} | ${count} |`);
  }
  L.push(`| Scenarios completed | ${completedScenarios} of ${r.scenarios.length} |`, "");

  const actionKinds: FindingKind[] = ["accessibility-failure", "needs-review"];
  const hasAction = actionKinds.some((k) => r.findings.some((f) => f.kind === k));
  if (hasAction) {
    L.push("## Findings to act on", "");
    for (const kind of actionKinds) {
      const fs = r.findings.filter((f) => f.kind === kind);
      if (!fs.length) continue;
      L.push(`### ${KIND_LABELS[kind]} (${fs.length})`, "");
      renderFindingBullets(L, fs, r.target.regionSelector, opts.gate);
      L.push("");
    }
  }

  const advisoryKinds: FindingKind[] = ["heuristic-deviation", "unsupported-check", "preference", "experiment-idea"];
  const hasAdvisory = advisoryKinds.some((k) => r.findings.some((f) => f.kind === k));
  if (hasAdvisory) {
    L.push("## Advisory and AAA targets", "");
    const heur = r.findings.filter((f) => f.kind === "heuristic-deviation");
    const aaa = heur.filter((f) => f.ruleId === "contrast-target" && !f.exception);
    const otherHeur = heur.filter((f) => !(f.ruleId === "contrast-target" && !f.exception));
    if (aaa.length) {
      const rows = groupAaa(aaa, r.observations, r.policy);
      const totalEl = rows.reduce((s, row) => s + row.elements, 0);
      L.push(`### Enhanced contrast targets (${plural(rows.length, "colour pair")}, ${plural(totalEl, "element")})`, "");
      L.push("All listed pairs pass WCAG 1.4.3 AA. They are below the WCAG 1.4.6 AAA or policy contrast target (not an AA failure).", "");
      L.push("| Text | Colors | Ratio | Target | Elements | Example selector |", "|---|---|---|---|---|---|");
      for (const row of rows) {
        const txt = row.textSample ? `\`${esc(mdSample(row.textSample))}\`` : "—";
        const sel = row.selector ? `\`${esc(oneLine(row.selector).replace(/`/g, "'"))}\`` : "—";
        L.push(`| ${txt} | ${esc(row.fg)} on ${esc(row.bg)} | ${esc(row.ratio)} | ${esc(row.target || "—")} | ${row.elements} | ${sel} |`);
      }
      L.push("");
    }
    if (otherHeur.length) {
      L.push(`### ${KIND_LABELS["heuristic-deviation"]} (${otherHeur.length})`, "");
      renderFindingBullets(L, otherHeur, r.target.regionSelector, opts.gate);
      L.push("");
    }
    for (const kind of ["unsupported-check", "preference"] as FindingKind[]) {
      const fs = r.findings.filter((f) => f.kind === kind);
      if (!fs.length) continue;
      L.push(`### ${KIND_LABELS[kind]} (${fs.length})`, "");
      renderFindingBullets(L, fs, r.target.regionSelector, opts.gate);
      L.push("");
    }
    const exp = r.findings.filter((f) => f.kind === "experiment-idea");
    if (exp.length) {
      const expInPolicy = !!r.policy?.failOn.includes("experiment-idea") || !!r.policy?.warnOn.includes("experiment-idea");
      if (opts.collapseExperiments && !expInPolicy) {
        L.push(`### ${KIND_LABELS["experiment-idea"]} (${exp.length})`, "", exp.length === 1 ? "An optional idea to test with readers; it does not affect the verdict." : "Optional ideas to test with readers; they do not affect the verdict.", "", ...exp.map((f) => `- ${f.title}`), "");
      } else {
        L.push(`### ${KIND_LABELS["experiment-idea"]} (${exp.length})`, "");
        renderFindingBullets(L, exp, r.target.regionSelector, opts.gate);
        L.push("");
      }
    }
  }

  const pass = r.findings.filter((f) => f.kind === "pass");
  if (pass.length) {
    L.push(`## Passed checks (${pass.length})`, "");
    for (const f of pass) {
      L.push(`- **${f.title}** — rule \`${f.ruleId}\`${f.wcag ? `, WCAG ${f.wcag.criterion} (${f.wcag.level})` : ""}, scenario \`${f.scenarioId}\`, verification: ${f.verification}`);
    }
    L.push("");
  }

  L.push("## Measurements (baseline)", "", "| Metric | Value | Status | Method |", "|---|---|---|---|");
  for (const m of [METRICS.cpl, METRICS.lineCount, METRICS.columnWidthPx, METRICS.contentHeightPx, METRICS.fontSizePx, METRICS.xHeightPx, METRICS.lineHeightRatio, METRICS.paragraphGapEm, METRICS.fontWeight, METRICS.textAlign, METRICS.fontDeclared, METRICS.fontRendered]) {
    const o = obs(m);
    if (!o) continue;
    const dist = o.distribution ? ` (p10 ${o.distribution.p10}, p90 ${o.distribution.p90}, n=${o.distribution.count})` : "";
    L.push(`| ${m} | ${esc(fmtValue(o.value, o.unit))}${dist} | ${o.status}${o.unknownReason ? `: ${esc(o.unknownReason)}` : ""} | ${o.method} |`);
  }
  const contrast = r.observations.filter((o) => o.metric === METRICS.contrastSample && o.scenarioId === "baseline");
  if (contrast.length) {
    L.push("", "### Baseline contrast samples", "", "| Text | Element | Colors | Ratio | Large text | Result |", "|---|---|---|---|---|---|");
    for (const o of contrast) {
      const v = contrastSampleView(o);
      const txt = v.text ? `\`${esc(mdSample(v.text))}\`` : "—";
      L.push(`| ${txt} | \`${esc(oneLine(v.selector).replace(/`/g, "'"))}\` | ${esc(v.fill)} on ${esc(v.bg ?? "?")} | ${v.ratio === null ? "unknown" : `${v.ratio.toFixed(2)}:1`} | ${v.large ? "yes" : "no"} | ${esc(v.result)} |`);
    }
  }

  L.push("", "## Coverage", "", "**Performed:**", ...r.coverage.performed.map((c) => `- ${c}`), "", "**Not performed:**", ...r.coverage.notPerformed.map((c) => `- ${c.check} — ${c.reason}`), "");
  if (r.uncertainty.length) L.push("## Uncertainty", "", ...r.uncertainty.map((u) => `- ${u}`), "");
  if (r.sourcesConsulted.length) {
    L.push("## Evidence consulted", "");
    for (const [id, rev] of Object.entries(r.claimRevisions)) {
      const c = getClaim(id);
      L.push(`- \`${id}\` r${rev} (${c?.kind ?? "?"}) — ${c?.title ?? "missing from registry"}${c?.noReliableQuantitativeImprovement ? ` — ${NRQI}` : ""}`);
    }
    L.push("");
  }
  if (r.artifacts.length) L.push("## Artifacts", "", ...r.artifacts.map((a) => `- ${a.kind}: \`${a.path}\`${a.description ? ` — ${a.description}` : ""}`), "");
  return L.join("\n");
}

export function comparisonToMarkdown(cmp: ReportComparison, before: Report, after: Report): string {
  const L: string[] = ["# Readability Lab comparison", ""];
  L.push(`- **Before:** ${before.target.url} (${before.createdAt})`, `- **After:** ${after.target.url} (${after.createdAt})`);
  L.push(cmp.comparable ? "- **Conditions:** identical viewport, browser, region and registry." : `- **Conditions differ — interpret with care:**\n${cmp.conditionDifferences.map((d) => `  - ${d}`).join("\n")}`);
  L.push("", "## Measured changes", "", "| Metric | Before | After | Change |", "|---|---|---|---|");
  for (const m of cmp.metrics) L.push(`| ${m.metric} | ${esc(fmtValue(m.before, m.unit))} | ${esc(fmtValue(m.after, m.unit))} | ${m.delta === null ? (m.before === m.after ? "—" : "changed") : m.delta > 0 ? `+${m.delta}` : m.delta} |`);
  L.push(`| minimum verified baseline contrast | ${cmp.minContrast.before ?? "unknown"} | ${cmp.minContrast.after ?? "unknown"} | |`);
  L.push("", "## Findings resolved", "", ...(cmp.findingsResolved.length ? cmp.findingsResolved.map((f) => `- [${f.kind}] ${f.title} (\`${f.ruleId}\`; ${f.claimIds.join(", ")})`) : ["- none"]));
  L.push("", "## Findings introduced", "", ...(cmp.findingsIntroduced.length ? cmp.findingsIntroduced.map((f) => `- [${f.kind}] ${f.title} (\`${f.ruleId}\`; ${f.claimIds.join(", ")})`) : ["- none"]));
  if (cmp.findingsUntested.length) L.push("", "## Not re-tested (check missing or changed in the after report)", "", ...cmp.findingsUntested.map((f) => `- [${f.kind}] ${f.title} (\`${f.ruleId}\`, scenario \`${f.scenarioId}\`)`));
  const unverified = cmp.findingsUnverified ?? [];
  if (unverified.length) L.push("", "## Gone but not confirmed fixed", "", ...unverified.map((u) => `- [${u.finding.kind}] ${u.finding.title} (\`${u.finding.ruleId}\`, scenario \`${u.finding.scenarioId}\`): ${esc(u.reason)}`));
  L.push("", "> These are layout measurements under fixed conditions. They are not reading-performance results: no speed, comprehension or comfort change is implied.", "");
  return L.join("\n");
}

export function ruleTitle(id: string): string {
  return getRule(id)?.title ?? id;
}
