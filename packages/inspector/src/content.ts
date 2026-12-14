import { fnv1a32 } from "@camasuvi/readability-lab-core";
import { composedContains, isHiddenInTree, isRendered, isSelfHidden, NEVER_TAGS, selectorFor, textNodes } from "./dom.js";

/**
 * Visible text identity — method id `visible-text-units@1`.
 *
 * Covers all text a sighted reader can see in the region: prose, headings, list items,
 * links, button labels (including input buttons) and the selected option of a select,
 * independent of line sampling and of any character budget. Screen-reader-only text,
 * hidden subtrees and the content of closed disclosures are excluded. Text drawn by CSS
 * generated content, canvas, SVG, frames and form field values is not included.
 *
 *  - `fingerprint`: FNV-1a of the whitespace-normalized text in document order (identity).
 *  - `multiset`: sum of FNV-1a hashes of each text holder's normalized text, so moving or
 *    reordering text (layout change) keeps it equal while hiding or changing text does not.
 *  - `disclosable`: the same for text that is not visible but sits behind a disclosure
 *    (closed <details>, hidden="until-found", or the target of a collapsed aria-expanded
 *    control), so a responsive accordion is distinguished from lost text.
 *  - `hidden`: top-most hidden elements in the region that contain text, as selectors and
 *    character counts only. No page text leaves the page.
 */
export const VISIBLE_TEXT_METHOD = "visible-text-units@1";

const SKIP = "svg, select, textarea, iframe, object, embed, video, audio, canvas, [data-rl-ignore]";
const norm = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();
const len = (s: string) => Array.from(s).length;

export interface HiddenTextElement {
  selector: string;
  characters: number;
  matchedSelectors: string[];
  disclosure: boolean;
}

export interface VisibleText {
  fingerprint: string;
  characters: number;
  units: number;
  multiset: string;
  disclosable: { multiset: string; characters: number; units: number };
  hidden: HiddenTextElement[];
  hiddenTotal: number;
}

function addUnits(map: Map<Node, string>): { multiset: string; characters: number; units: number } {
  let sum = 0;
  let characters = 0;
  let units = 0;
  for (const raw of map.values()) {
    const u = norm(raw);
    if (!u) continue;
    sum = (sum + parseInt(fnv1a32(u), 16)) >>> 0;
    characters += len(u);
    units++;
  }
  return { multiset: sum.toString(16).padStart(8, "0"), characters, units };
}

const owner = (t: Node): Node => t.parentElement ?? (t.parentNode as ShadowRoot | null)?.host ?? t;

function rendered(t: Text, range: Range): boolean {
  range.selectNodeContents(t);
  return Array.from(range.getClientRects()).some((r) => r.width > 0.01 && r.height > 0);
}

/** Roots whose content is intentionally collapsed behind a disclosure control. */
function disclosureRoots(region: Element): Element[] {
  const roots: Element[] = [];
  const visible = (el: Element) => isRendered(el) && !isHiddenInTree(el);
  for (const d of Array.from(region.querySelectorAll("details:not([open])"))) {
    const summary = d.querySelector(":scope > summary");
    if (!visible(d) || (summary && !visible(summary))) continue;
    for (const child of Array.from(d.children)) if (child !== summary) roots.push(child);
  }
  for (const el of Array.from(region.querySelectorAll("[hidden='until-found']"))) {
    if (isRendered(el) && (!el.parentElement || !isHiddenInTree(el.parentElement))) roots.push(el);
  }
  for (const ctl of Array.from(document.querySelectorAll("[aria-expanded='false'][aria-controls]"))) {
    if (!visible(ctl) || ctl.matches(":disabled, [aria-disabled='true']")) continue;
    for (const id of (ctl.getAttribute("aria-controls") ?? "").split(/\s+/)) {
      const t = id ? document.getElementById(id) : null;
      if (t && region.contains(t)) roots.push(t);
    }
  }
  return roots;
}

export function visibleText(region: Element, opts: { matched?: (el: Element) => string[]; maxHidden?: number } = {}): VisibleText {
  const range = document.createRange();
  const visible = new Map<Node, string>();
  const ordered: string[] = [];
  const seen = new Set<Text>();
  for (const t of textNodes(region, { includeControls: true, skipSelector: SKIP })) {
    if (!rendered(t, range)) continue;
    seen.add(t);
    const o = owner(t);
    visible.set(o, (visible.get(o) ?? "") + t.data);
    ordered.push(t.data);
  }
  // Action labels that are not text nodes.
  const extra = (el: Element, label: string) => {
    if (!label.trim() || el.closest("[data-rl-ignore]")) return;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    for (let cur: Element | null = el; cur && cur !== region.parentElement; cur = cur.parentElement) if (isSelfHidden(cur)) return;
    visible.set(el, label);
    ordered.push(label);
  };
  for (const el of Array.from(region.querySelectorAll("input[type='button' i], input[type='submit' i], input[type='reset' i]"))) extra(el, (el as HTMLInputElement).value);
  for (const el of Array.from(region.querySelectorAll("select"))) extra(el, (el as HTMLSelectElement).selectedOptions[0]?.text ?? "");

  const roots = disclosureRoots(region);
  const disclosable = new Map<Node, string>();
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n as Text;
      if (seen.has(t) || !t.data.trim()) continue;
      const p = t.parentElement;
      if (p && (NEVER_TAGS.has(p.tagName) || p.closest(SKIP))) continue;
      seen.add(t);
      const o = owner(t);
      disclosable.set(o, (disclosable.get(o) ?? "") + t.data);
    }
  }

  // Top-most hidden elements that hold text: selectors and sizes only.
  const hidden: HiddenTextElement[] = [];
  let hiddenTotal = 0;
  const max = opts.maxHidden ?? 50;
  const stack: Element[] = Array.from(region.children).reverse();
  while (stack.length) {
    const el = stack.pop()!;
    if (NEVER_TAGS.has(el.tagName)) continue;
    if (isSelfHidden(el, true)) {
      const chars = len(norm(el.textContent ?? ""));
      if (chars > 0) {
        hiddenTotal++;
        if (hidden.length < max) hidden.push({ selector: selectorFor(el), characters: chars, matchedSelectors: opts.matched?.(el) ?? [], disclosure: roots.some((r) => composedContains(r, el)) });
      }
      continue;
    }
    const kids = Array.from(el.children);
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
  }

  const v = addUnits(visible);
  const text = norm(ordered.join(" "));
  return { fingerprint: `fnv1a32:${fnv1a32(text)}:${len(text)}`, characters: v.characters, units: v.units, multiset: v.multiset, disclosable: addUnits(disclosable), hidden, hiddenTotal };
}
