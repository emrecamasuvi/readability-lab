import { composite, contrastRatio, isLargeText, selectorHash, toHex, type Rgba } from "@camasuvi/readability-lab-core";
import { composedContains, composedParent, isHiddenInTree, isRendered, isVisuallyHidden, selectorCache, selectorFor, textNodes } from "./dom.js";

/**
 * @2: covers active control labels (buttons, input buttons) as well as page text; skips
 * inactive controls (disabled, aria-disabled) per the WCAG 1.4.3 exception; hit-tests
 * painted layers for a budget of elements, then compares the rest from computed colours
 * only (failures among them are still hit-tested); never discards failures; and reports
 * its coverage so a cap yields incomplete coverage instead of a silent pass.
 */
export const CONTRAST_METHOD = "computed-colors-ancestor-composite@2";

let ctx: CanvasRenderingContext2D | null = null;

/** Normalise any CSS color the engine supports to sRGB 8-bit via a 1×1 canvas. */
export function normalizeColor(css: string): Rgba | null {
  if (!ctx) {
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    ctx = c.getContext("2d", { willReadFrequently: true });
  }
  if (!ctx) return null;
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = "rgba(0,0,0,0)";
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const d = ctx.getImageData(0, 0, 1, 1).data;
  return { r: d[0]!, g: d[1]!, b: d[2]!, a: d[3]! / 255 };
}

export interface BackgroundResult {
  color: Rgba | null;
  status: "measured" | "estimated" | "unknown";
  reason: string | null;
  notes: string[];
}

function clipValues(cs: CSSStyleDeclaration): string[] {
  const raw = cs.backgroundClip || "";
  const wk = cs.getPropertyValue("-webkit-background-clip") || "";
  const src = /\btext\b/i.test(raw) ? raw : /\btext\b/i.test(wk) ? wk : raw;
  return src ? src.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean) : [];
}

/** True only when EVERY background layer on this element clips exclusively to text glyphs. */
function isPureTextClip(cs: CSSStyleDeclaration): boolean {
  const vals = clipValues(cs);
  return vals.length > 0 && vals.every((v) => v === "text");
}

function hasAnyTextClip(cs: CSSStyleDeclaration): boolean {
  return clipValues(cs).includes("text");
}

/**
 * Resolve the effective background behind an element by compositing ancestor background
 * colors (innermost first) until an opaque layer is found. Every ancestor is still checked
 * for effects (opacity, filters, blending) that change the rendered result, and any
 * background image above the opaque layer makes the result unknown.
 */
export function resolveBackground(el: Element): BackgroundResult {
  const layers: Rgba[] = [];
  const notes: string[] = [];
  let opaqueFound = false;
  let cur: Element | null = el;
  while (cur) {
    const cs = getComputedStyle(cur);
    const tag = cur.tagName.toLowerCase();
    if (cs.filter !== "none" || (cs.backdropFilter && cs.backdropFilter !== "none")) return { color: null, status: "unknown", reason: `CSS filter on ${tag} changes rendered colors`, notes };
    if (cs.mixBlendMode !== "normal") return { color: null, status: "unknown", reason: `mix-blend-mode: ${cs.mixBlendMode} on ${tag}`, notes };
    if (parseFloat(cs.opacity) < 1) return { color: null, status: "unknown", reason: `opacity ${cs.opacity} on ${tag} blends text with content behind it`, notes };
    if (!opaqueFound && !isPureTextClip(cs)) {
      // A background image paints above the same element's background color.
      // Only skip when EVERY layer clips to text; mixed clipping (e.g. "text, padding-box") paints a backdrop.
      if (cs.backgroundImage && cs.backgroundImage !== "none") return { color: null, status: "unknown", reason: `background image or gradient on ${tag}`, notes };
      const bg = normalizeColor(cs.backgroundColor);
      if (bg && bg.a > 0) layers.push(bg);
      if (bg && bg.a >= 0.999) opaqueFound = true;
    }
    cur = cur.parentElement ?? (((cur.getRootNode() as ShadowRoot).host as Element | undefined) ?? null);
  }
  let status: BackgroundResult["status"] = "measured";
  let base: Rgba;
  if (!opaqueFound) {
    const scheme = getComputedStyle(document.documentElement).colorScheme;
    const dark = /dark/.test(scheme) && matchMedia("(prefers-color-scheme: dark)").matches;
    base = dark ? { r: 18, g: 18, b: 18, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
    status = "estimated";
    notes.push(`No opaque background found; assumed the browser's default ${dark ? "dark" : "white"} canvas.`);
  } else base = layers.pop()!;
  while (layers.length) base = composite(layers.pop()!, base);
  return { color: base, status, reason: null, notes };
}

function paints(s: Element): boolean {
  const cs = getComputedStyle(s);
  const bg = normalizeColor(cs.backgroundColor);
  return (!!bg && bg.a > 0) || cs.backgroundImage !== "none" || /^(IMG|VIDEO|CANVAS|PICTURE|IFRAME|svg)$/i.test(s.tagName);
}

/**
 * Check painted layers at sample points on the text. Any non-ancestor that paints behind
 * the text, or any non-descendant that paints above it (e.g. a translucent overlay),
 * makes the ancestor-based result untrustworthy → unknown. Text outside the viewport is
 * scrolled into view first (scroll is restored by the caller).
 */
function layerProblem(el: Element, lineRects: DOMRect[]): string | null {
  // Sample points inside actual line boxes of the text (not its bounding box, which can
  // include gaps between lines or extend past the viewport).
  const pts: [number, number][] = [];
  const first = lineRects[0];
  const last = lineRects[lineRects.length - 1];
  for (const [r, fx] of [[first, 0.15], [first, 0.5], [last, 0.15]] as [DOMRect | undefined, number][]) {
    if (!r) continue;
    const left = Math.max(r.left, 1);
    const right = Math.min(r.right, innerWidth - 2);
    const y = r.top + r.height / 2;
    if (right <= left || y < 0 || y >= innerHeight) continue;
    pts.push([left + (right - left) * fx, y]);
  }
  if (!pts.length) return "text could not be brought into the viewport to check painted layers";
  // Hit-test from the text's own tree: document.elementsFromPoint stops at shadow hosts.
  const scope = el.getRootNode() as Document | ShadowRoot;
  const root: DocumentOrShadowRoot = typeof (scope as ShadowRoot).elementsFromPoint === "function" ? (scope as ShadowRoot) : document;
  // A display:contents element has no box of its own; its text is hit on the nearest boxed ancestor.
  let own: Element = el;
  for (let p: Element | null = el; p && getComputedStyle(p).display === "contents"; p = composedParent(p)) own = composedParent(p) ?? p;
  let hits = 0;
  for (const [x, y] of pts) {
    const stack = root.elementsFromPoint(x, y);
    const idx = stack.findIndex((s) => s === own || composedContains(own, s));
    if (idx < 0) {
      const top = stack[0];
      if (top && !composedContains(top, own) && paints(top)) return `${top.tagName.toLowerCase()} is painted over the text`;
      continue; // point fell between glyph boxes; try the next one
    }
    hits++;
    // If the text's own element paints an opaque background, nothing behind it can show through.
    const ownCs = getComputedStyle(own);
    const ownBg = normalizeColor(ownCs.backgroundColor);
    const ownOpaque = !!ownBg && ownBg.a >= 0.999 && ownCs.backgroundImage === "none";
    for (const s of stack.slice(0, idx)) {
      if (composedContains(own, s) || composedContains(s, own)) continue;
      if (paints(s)) return `${s.tagName.toLowerCase()} is painted over the text`;
    }
    if (ownOpaque) continue;
    for (const s of stack.slice(idx + 1)) {
      if (composedContains(s, own)) {
        // Anything painted below an opaque ancestor is hidden by it.
        const cs = getComputedStyle(s);
        const bg = normalizeColor(cs.backgroundColor);
        if (bg && bg.a >= 0.999 && cs.backgroundImage === "none") break;
        continue;
      }
      if (paints(s)) return `${s.tagName.toLowerCase()} painted behind the text is not an ancestor`;
    }
  }
  return hits ? null : "text is not hit-testable at its own position";
}

/** Scroll auto/scroll ancestors so the start of the text lies inside each one's visible box. */
function revealInScrollContainers(el: Element, range: Range, saved: Map<Element, [number, number]>): void {
  for (let box = composedParent(el); box && box !== document.documentElement && box !== document.body; box = composedParent(box)) {
    const cs = getComputedStyle(box);
    const y = /^(auto|scroll)$/.test(cs.overflowY) && box.scrollHeight > box.clientHeight + 1;
    const x = /^(auto|scroll)$/.test(cs.overflowX) && box.scrollWidth > box.clientWidth + 1;
    if (!x && !y) continue;
    const r = Array.from(range.getClientRects()).find((q) => q.width > 2 && q.height > 2);
    if (!r) return;
    const b = box.getBoundingClientRect();
    const outY = y && (r.top < b.top || r.bottom > b.top + box.clientHeight);
    const outX = x && (r.left < b.left || r.right > b.left + box.clientWidth);
    if (!outX && !outY) continue;
    if (!saved.has(box)) saved.set(box, [box.scrollLeft, box.scrollTop]);
    box.scrollTo({
      left: outX ? box.scrollLeft + r.left - b.left - 8 : box.scrollLeft,
      top: outY ? box.scrollTop + r.top - b.top - box.clientHeight / 2 + r.height / 2 : box.scrollTop,
      behavior: "instant" as ScrollBehavior,
    });
  }
}

export interface ContrastSample {
  element: Element;
  ratio: number | null;
  fg: string | null;
  bg: string | null;
  large: boolean;
  fontSizePx: number;
  fontWeight: number;
  status: "measured" | "estimated" | "unknown";
  reason: string | null;
  notes: string[];
  elementCount: number;
  selectors: Element[];
  /** false when painted layers were not hit-tested (computed colours only). */
  layersVerified: boolean;
  /** Hashes of the selectors of every element in this sample (see selectorHash in core). */
  memberHashes: string[];
  /** Present when glyph fill is non-solid (e.g. "background-clip-text"). */
  textFill?: string;
}

export interface ContrastCoverage {
  /** Rendered, visible text-holding elements (and input buttons) found in the region. */
  textElements: number;
  /** Fully checked, including hit-testing of painted layers. */
  layerChecked: number;
  /** Compared from computed colours only (beyond the hit-test budget). */
  computedOnly: number;
  /** Not checked at all (beyond the scan limit). */
  notChecked: number;
  /** Text in disabled or aria-disabled controls (WCAG 1.4.3 inactive-component exception). */
  inactiveSkipped: number;
  /** Text fields, selects and text areas whose value or placeholder text is not measured. */
  formFieldsNotMeasured: number;
}

export interface ContrastOptions {
  /** Elements fully checked, including hit-testing of painted layers. Default 5000. */
  maxElements?: number;
  /** Failing or unresolved samples kept one per element before grouping. Default 80. */
  maxPerElementSamples?: number;
  /** Elements compared at all (computed colours beyond maxElements). Default 20000. */
  maxScan?: number;
  /** Extra hit-tests for computed failures found beyond maxElements. Default 200. */
  maxExtraLayerChecks?: number;
  /** Elements with different keys are never grouped together (e.g. matched exception selectors). */
  groupKey?: (el: Element) => string;
}

const SKIP_CONTENT = "svg, select, textarea, iframe, object, embed, video, audio, canvas";
const INACTIVE = "button:disabled, [aria-disabled='true']";
const INPUT_BUTTONS = "input[type='button' i], input[type='submit' i], input[type='reset' i]";

function inactive(el: Element): boolean {
  if (el.matches(":disabled") || el.closest(INACTIVE)) return true;
  const label = el.closest("label") as HTMLLabelElement | null;
  return !!label?.control?.matches(":disabled, [aria-disabled='true']");
}

/**
 * Sample text colour pairs in the region. Passing samples with identical conditions are
 * grouped; failing and unresolved samples are kept per element (up to a limit, then
 * grouped by colours and reason, never dropped) so exceptions and fixes apply to exactly
 * the elements they name.
 */
export function sampleContrast(region: Element, opts: ContrastOptions = {}): { samples: ContrastSample[]; hiddenSkipped: number; coverage: ContrastCoverage } {
  const max = opts.maxElements ?? 5000;
  const selCache = selectorCache();
  const maxSingles = opts.maxPerElementSamples ?? 80;
  const maxScan = opts.maxScan ?? 20000;
  let extraChecks = opts.maxExtraLayerChecks ?? 200;
  const groupKey = opts.groupKey ?? (() => "");
  const seen = new Set<Element>();
  const groups = new Map<string, ContrastSample>();
  const singles: ContrastSample[] = [];
  const coverage: ContrastCoverage = { textElements: 0, layerChecked: 0, computedOnly: 0, notChecked: 0, inactiveSkipped: 0, formFieldsNotMeasured: 0 };
  let hiddenSkipped = 0;
  const sx = scrollX;
  const sy = scrollY;
  // Scroll positions of inner scroll containers changed while sampling; restored afterwards.
  const scrolled = new Map<Element, [number, number]>();
  // Make every element hit-testable so overlays with pointer-events: none are seen, and render deferred content.
  const hit = document.createElement("style");
  hit.setAttribute("data-readability-lab", "hit-test");
  // Render content-visibility:auto subtrees too: skipped content is not hit-testable until it renders.
  hit.textContent = "*, *::before, *::after { pointer-events: auto !important; content-visibility: visible !important; }";
  (document.head ?? document.documentElement).appendChild(hit);

  const measure = (el: Element, range: Range, checkLayers: boolean): ContrastSample => {
    const cs = getComputedStyle(el);
    const size = parseFloat(cs.fontSize);
    const weight = parseInt(cs.fontWeight, 10) || 400;
    const large = isLargeText(size, weight);
    const fillCss = cs.getPropertyValue("-webkit-text-fill-color") || cs.color;
    const fgRaw = normalizeColor(fillCss);
    if (fgRaw && fgRaw.a < 1) {
      let clipped = false;
      for (let cur: Element | null = el; cur; cur = composedParent(cur)) {
        const ccs = getComputedStyle(cur);
        if (hasAnyTextClip(ccs)) {
          const cbg = normalizeColor(ccs.backgroundColor);
          if ((ccs.backgroundImage && ccs.backgroundImage !== "none") || (cbg && cbg.a > 0)) {
            clipped = true;
            break;
          }
        }
      }
      if (clipped) {
        return { element: el, ratio: null, fg: fillCss, bg: null, large, fontSizePx: size, fontWeight: weight, status: "unknown", reason: "text filled with a gradient or image (background-clip: text)", notes: [], elementCount: 1, selectors: [el], layersVerified: true, memberHashes: [], textFill: "background-clip-text" };
      }
      if (fgRaw.a === 0) {
        return { element: el, ratio: null, fg: fillCss, bg: null, large, fontSizePx: size, fontWeight: weight, status: "unknown", reason: "transparent text fill", notes: [], elementCount: 1, selectors: [el], layersVerified: true, memberHashes: [], textFill: "transparent" };
      }
    }
    const bgRes = resolveBackground(el);
    const notes = [...bgRes.notes];
    if (cs.textShadow && cs.textShadow !== "none") notes.push("text-shadow present; perceived contrast may differ");
    if (/^(BUTTON|INPUT)$/.test(el.tagName) && cs.appearance && cs.appearance !== "none") notes.push("native control appearance; the browser may paint the control differently from its computed colours");
    let ratio: number | null = null;
    let status = bgRes.status;
    let reason = bgRes.reason;
    let fgHex: string | null = null;
    let bgHex: string | null = null;
    if (checkLayers && status !== "unknown") {
      const lines = () => Array.from(range.getClientRects()).filter((r) => r.width > 2 && r.height > 2);
      // Text below the fold of an inner scroll container is not at its own position until that
      // container is scrolled; do that first, then position the window.
      revealInScrollContainers(el, range, scrolled);
      let rects = lines();
      const f = rects[0];
      // Test layers with the text in the middle band of the viewport, away from sticky or
      // fixed headers/footers that would otherwise cover it at an arbitrary scroll position.
      if (f && (f.top < innerHeight * 0.3 || f.bottom > innerHeight * 0.7 || f.left < 0 || f.left > innerWidth - 4)) {
        // Scroll only this window (scrollIntoView would also scroll ancestor frames' containers).
        scrollTo({ left: Math.max(0, f.left + scrollX - 8), top: Math.max(0, f.top + scrollY - innerHeight / 2), behavior: "instant" as ScrollBehavior });
        rects = lines();
      }
      const problem = layerProblem(el, rects);
      if (problem) {
        status = "unknown";
        reason = problem;
      }
    }
    if (fgRaw && bgRes.color && status !== "unknown") {
      const fg = fgRaw.a < 1 ? composite(fgRaw, bgRes.color) : fgRaw;
      ratio = contrastRatio(fg, bgRes.color);
      fgHex = toHex(fg);
      bgHex = toHex(bgRes.color);
    } else if (!fgRaw) {
      status = "unknown";
      reason = `could not parse text color ${cs.color}`;
    }
    return { element: el, ratio, fg: fgHex ?? cs.color, bg: bgHex, large, fontSizePx: size, fontWeight: weight, status, reason, notes, elementCount: 1, selectors: [el], layersVerified: checkLayers || status === "unknown", memberHashes: [] };
  };

  const record = (sample: ContrastSample) => {
    const el = sample.element;
    const passes = sample.status === "measured" && sample.ratio !== null && sample.ratio >= (sample.large ? 3 : 4.5);
    if (!passes && singles.length < maxSingles) {
      singles.push(sample);
      return;
    }
    // Passing samples group by colours; failing/unresolved ones beyond the per-element limit group
    // by colours, reason and exception key, so their totals and verdicts are kept.
    const key = passes
      ? `pass|${sample.fg}|${sample.bg}|${sample.large}|${sample.layersVerified}|${groupKey(el)}`
      : `other|${sample.status}|${sample.fg}|${sample.bg}|${sample.large}|${sample.layersVerified}|${sample.reason}|${groupKey(el)}`;
    const g = groups.get(key);
    if (g) {
      g.elementCount++;
      if (g.selectors.length < 5) g.selectors.push(el);
      g.memberHashes.push(selectorHash(selectorFor(el, selCache)));
      if (sample.ratio !== null && g.ratio !== null && sample.ratio < g.ratio) g.ratio = sample.ratio;
    } else {
      sample.memberHashes = [selectorHash(selectorFor(el, selCache))];
      groups.set(key, sample);
    }
  };

  const consider = (el: Element, range: Range) => {
    coverage.textElements++;
    if (coverage.textElements > maxScan) {
      coverage.notChecked++;
      return;
    }
    if (coverage.layerChecked < max) {
      coverage.layerChecked++;
      record(measure(el, range, true));
      return;
    }
    // Beyond the hit-test budget: compare computed colours; hit-test failures while the extra budget lasts.
    const quick = measure(el, range, false);
    const passes = quick.status === "measured" && quick.ratio !== null && quick.ratio >= (quick.large ? 3 : 4.5);
    if (quick.status === "unknown") {
      // Unknown from computed styles alone (gradient, filter, opacity): definitive without hit-testing.
      coverage.layerChecked++;
      record(quick);
    } else if (!passes && extraChecks > 0) {
      extraChecks--;
      coverage.layerChecked++;
      record(measure(el, range, true));
    } else {
      coverage.computedOnly++;
      record(quick);
    }
  };

  try {
    for (const t of textNodes(region, { includeVisuallyHidden: true, includeControls: true, skipSelector: SKIP_CONTENT })) {
      if (!t.data.trim()) continue;
      const el = t.parentElement;
      if (!el || seen.has(el)) continue;
      seen.add(el);
      if (!isRendered(el)) continue;
      if (isVisuallyHidden(el) || isHiddenInTree(el)) {
        hiddenSkipped++;
        continue;
      }
      if (inactive(el)) {
        coverage.inactiveSkipped++;
        continue;
      }
      const range = document.createRange();
      range.selectNodeContents(t);
      consider(el, range);
    }
    for (const el of Array.from(region.querySelectorAll(INPUT_BUTTONS))) {
      if (!(el as HTMLInputElement).value.trim() || !isRendered(el) || isHiddenInTree(el)) continue;
      if (inactive(el)) {
        coverage.inactiveSkipped++;
        continue;
      }
      const range = document.createRange();
      range.selectNode(el);
      consider(el, range);
    }
    for (const el of Array.from(region.querySelectorAll("input:not([type]), input[type='text' i], input[type='search' i], input[type='email' i], input[type='url' i], input[type='tel' i], input[type='number' i], input[type='password' i], select, textarea"))) {
      const f = el as HTMLInputElement;
      if (inactive(el) || !isRendered(el) || isHiddenInTree(el)) continue;
      if ((f.value ?? "").trim() || (f.placeholder ?? "").trim() || el.tagName === "SELECT") coverage.formFieldsNotMeasured++;
    }
  } finally {
    hit.remove();
    for (const [box, [left, top]] of scrolled) box.scrollTo({ left, top, behavior: "instant" as ScrollBehavior });
    scrollTo(sx, sy);
  }
  return { samples: [...singles, ...groups.values()], hiddenSkipped, coverage };
}
