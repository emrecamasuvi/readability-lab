// DOM-free Markdown and HTML parser + strict allowlist AST builder for /read/.
// Zero HTML sinks (no DOMParser, innerHTML, or Sanitizer API): safe under Trusted Types 'none'
// across Chromium, Firefox, and Safari, and directly unit-testable in Node.
import { decodeHTMLStrict } from "entities";
import { Parser as HtmlParser } from "htmlparser2";
import { Lexer, type Token, type Tokens } from "marked";

export const MAX_INPUT_BYTES = 1024 * 1024; // 1 MB
export const MAX_TREE_DEPTH = 40;
export const MAX_NODES = 25_000;
const MAX_STACK_FRAMES = 256;
const MAX_DATA_IMAGE_BYTES = 512 * 1024;
const MAX_BLOCK_DELIMITERS = 500;

export type InputFormat = "markdown" | "html";
export type FormatChoice = "auto" | InputFormat;

export const ALLOWED_TAGS = new Set([
  "h1", "h2", "h3", "h4", "h5", "h6",
  "p", "br", "hr",
  "blockquote", "pre", "code",
  "ul", "ol", "li", "dl", "dt", "dd",
  "table", "caption", "thead", "tbody", "tfoot", "tr", "th", "td",
  "details", "summary",
  "figure", "figcaption",
  "a", "strong", "b", "em", "i", "u", "s", "del", "ins", "mark",
  "small", "sub", "sup", "abbr", "cite", "q", "kbd", "samp", "var", "time", "dfn", "span",
  "img",
] as const);

export type AllowedTag = typeof ALLOWED_TAGS extends Set<infer T> ? T : never;

const DROP_WITH_CONTENT = new Set([
  "script", "style", "noscript", "template",
  "iframe", "frame", "frameset", "object", "embed", "applet", "portal",
  "svg", "math", "canvas", "head", "title", "meta", "link", "base",
  "form", "input", "button", "select", "optgroup", "option", "textarea", "fieldset", "legend", "datalist", "output", "meter", "progress",
  "dialog", "slot", "param", "map", "area", "track", "source", "keygen",
]);

const VOID_DROP_TAGS = new Set([
  "input", "link", "meta", "base", "embed", "param", "area", "track", "source", "keygen",
]);

const DANGEROUS_TAGS = new Set([
  "script", "style", "iframe", "frame", "frameset", "object", "embed", "applet", "form", "svg", "math", "base",
]);

const VOID_TAGS = new Set(["br", "hr", "img", "wbr", "col"]);
const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const BLOCK_TAGS = new Set([
  "h1", "h2", "h3", "h4", "h5", "h6",
  "p", "hr", "blockquote", "pre",
  "ul", "ol", "li", "dl", "dt", "dd",
  "table", "caption", "thead", "tbody", "tfoot", "tr", "th", "td",
  "details", "summary", "figure", "figcaption",
]);
const BLOCK_UNWRAP_TAGS = new Set([
  "div", "section", "article", "main", "header", "footer", "aside", "nav", "address", "hgroup", "search", "center",
]);
const PHRASING_CONTAINER_TAGS = new Set([
  "p", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "summary", "dt", "caption",
  "a", "strong", "b", "em", "i", "u", "s", "del", "ins", "mark",
  "small", "sub", "sup", "abbr", "cite", "q", "kbd", "samp", "var", "time", "dfn", "span",
]);
const TABLE_TAGS = new Set(["table", "thead", "tbody", "tfoot", "tr"]);
const VALID_SCOPES = new Set(["col", "row", "colgroup", "rowgroup"]);
const VALID_DIRS = new Set(["ltr", "rtl", "auto"]);
const VALID_ALIGN = new Set(["left", "center", "right"]);
const LANG_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/;
const RASTER_DATA_IMG_RE = /^data:image\/(png|jpeg|jpg|webp|gif|avif);base64,[A-Za-z0-9+/=\s]+$/i;
const RAW_SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,80}$/;

export interface DocText {
  type: "text";
  value: string;
}

export interface DocElement {
  type: "element";
  tag: AllowedTag;
  attrs: Record<string, string>;
  children: DocNode[];
}

export interface DocMediaPlaceholder {
  type: "media";
  kind: "image" | "audio" | "video";
  alt: string;
  href: string | null;
  host: string | null;
}

export type DocNode = DocText | DocElement | DocMediaPlaceholder;

export interface ParseStats {
  words: number;
  characters: number;
  removedMedia: number;
  strippedDangerous: number;
  truncated: boolean;
  fallbackPlainText: boolean;
}

export interface ParsedDocument {
  format: InputFormat;
  detectedFormat: InputFormat;
  title: string | null;
  nodes: DocNode[];
  stats: ParseStats;
}

export class InputTooLargeError extends Error {
  readonly bytes: number;
  constructor(bytes: number) {
    super(`Input is ${(bytes / (1024 * 1024)).toFixed(2)} MB, above the 1 MB limit.`);
    this.name = "InputTooLargeError";
    this.bytes = bytes;
  }
}

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

function slugify(text: string): string {
  const s = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return s || "section";
}

function decodeText(raw: string): string {
  return raw.includes("&") ? decodeHTMLStrict(raw) : raw;
}

function parseSafeHttpUrl(raw: string | undefined): { href: string; host: string } | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return { href: u.href, host: u.hostname };
  } catch {
    return null;
  }
}

function parseSafeLinkHref(raw: string | undefined): { kind: "external"; href: string } | { kind: "mailto"; href: string } | { kind: "hash"; rawHash: string } | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  if (trimmed.startsWith("#") && trimmed.length > 1) {
    return { kind: "hash", rawHash: trimmed.slice(1) };
  }
  try {
    const u = new URL(trimmed);
    if (u.protocol === "http:" || u.protocol === "https:") return { kind: "external", href: u.href };
    if (u.protocol === "mailto:") return { kind: "mailto", href: u.href };
    return null;
  } catch {
    return null;
  }
}

function isSafeDataImage(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length > MAX_DATA_IMAGE_BYTES * 1.4) return null;
  if (!RASTER_DATA_IMG_RE.test(trimmed)) return null;
  const comma = trimmed.indexOf(",");
  if (comma < 0) return null;
  const b64 = trimmed.slice(comma + 1).replace(/\s+/g, "");
  const approxBytes = Math.floor((b64.length * 3) / 4);
  if (approxBytes > MAX_DATA_IMAGE_BYTES) return null;
  return `${trimmed.slice(0, comma + 1)}${b64}`;
}

/** Linear check for Markdown link syntax `[text](url)` without backtracking on repeated `[`. */
function hasMarkdownLink(sample: string): boolean {
  let pos = 0;
  while (pos < sample.length) {
    const close = sample.indexOf("](", pos);
    if (close < 0) return false;
    const lineStart = sample.lastIndexOf("\n", close) + 1;
    const open = sample.lastIndexOf("[", close - 1);
    const endParen = sample.indexOf(")", close + 2);
    const nextNl = sample.indexOf("\n", close + 2);
    if (open >= lineStart && close - open > 1 && endParen > close + 2 && (nextNl < 0 || endParen < nextNl)) {
      return true;
    }
    pos = close + 2;
  }
  return false;
}

/** Blank out fenced blocks and inline code spans, so HTML quoted as code is not taken for markup. */
function maskMarkdownCode(sample: string): string {
  let fence = "";
  const lines = sample.split("\n").map((line) => {
    if (fence) {
      const close = /^[ \t>]*(`{3,}|~{3,})[ \t]*\r?$/.exec(line)?.[1];
      if (close && close[0] === fence[0] && close.length >= fence.length) fence = "";
      return "";
    }
    const open = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?(`{3,}(?=[^`]*$)|~{3,})/.exec(line)?.[1];
    if (!open) return line;
    fence = open;
    return "";
  });
  // A code span closes on a run of equal length and never crosses a blank line.
  // No lookbehind here: Safari before 16.4 rejects it. The other branches skip escaped and unpaired runs.
  return lines
    .join("\n")
    .replace(/\\`|(`+)(?!`)(?:(?!\n[ \t\r]*\n)[\s\S])*?[^`]\1(?!`)|`+/g, (m, run?: string) => (run ? " " : m));
}

/**
 * Heuristic format detection. Defaults to Markdown unless clear HTML document markers
 * or HTML-only block markup are present, because READMEs often begin with HTML tags
 * like `<div align="center">`.
 */
export function detectFormat(input: string): InputFormat {
  const sample = input.trimStart().slice(0, 8192);
  if (!sample) return "markdown";
  const outsideCode = maskMarkdownCode(sample);
  if (/^<!doctype\s+html\b/i.test(sample) || /<(?:html|head|body)\b[^>]*>/i.test(outsideCode)) {
    return "html";
  }
  const hasMarkdownSignals =
    /^#{1,6}\s+\S/m.test(sample) ||
    /^```|^~~~/m.test(sample) ||
    hasMarkdownLink(sample) ||
    /^\s*[-*+]\s+\S/m.test(sample) ||
    /^\s*\d+\.\s+\S/m.test(sample) ||
    /^>\s+\S/m.test(sample);
  if (hasMarkdownSignals) return "markdown";

  const closingBlocks = outsideCode.match(/<\/(?:p|h[1-6]|div|article|section|ul|ol|li|table|blockquote|pre|main|header|footer|figure)\s*>/gi);
  if (closingBlocks && closingBlocks.length >= 2) return "html";
  if (/^<(?:article|section|main|div|p|h[1-6]|table|blockquote|ul|ol|figure)\b[^>]*>[\s\S]*<\/(?:article|section|main|div|p|h[1-6]|table|blockquote|ul|ol|figure)\s*>$/i.test(sample.trim())) {
    return "html";
  }
  return "markdown";
}

/**
 * Pick clipboard payload when a user pastes into an empty input.
 * Avoids using `text/html` when plain text already looks like Markdown/HTML source
 * (e.g. copied from VS Code or a code block as styled `<span>`s).
 */
export function pickClipboardContent(plain: string, html: string): { text: string; format: FormatChoice } {
  const p = plain ?? "";
  const h = html ?? "";
  if (!h.trim()) return { text: p, format: "auto" };
  if (!p.trim()) return { text: h, format: "html" };

  // Inspect only a bounded prefix so adversarial clipboards stay O(1).
  const ps = p.slice(0, 8192);
  const hs = h.slice(0, 8192);

  // Plain text looks like raw source (HTML tags or Markdown syntax) -> keep plain text.
  const plainLooksLikeSource =
    /^<!doctype\s+html/i.test(ps.trimStart()) ||
    /<\/?(?:html|body|div|p|h[1-6]|span|article|section|table|ul|ol|li|script|style)\b/i.test(ps) ||
    /^#{1,6}\s+\S/m.test(ps) ||
    /^```|^~~~/m.test(ps) ||
    hasMarkdownLink(ps);
  if (plainLooksLikeSource) return { text: p, format: "auto" };

  // Rich HTML from a webpage or document editor (not a syntax-highlighted code editor wrapper).
  const isCodeEditorPaste = /meta\s+charset=[^>]*>?\s*<div[^>]*font-family\s*:[^"]*monospace/i.test(hs);
  const hasSemanticRichHtml = /<(?:h[1-6]|p|ul|ol|li|table|blockquote|article|section|a\s+href|strong|em)\b/i.test(hs);
  if (!isCodeEditorPaste && hasSemanticRichHtml) {
    return { text: h, format: "html" };
  }
  return { text: p, format: "auto" };
}

/**
 * Guard against pathological Markdown inputs that trigger quadratic backtracking or deep
 * recursion inside `marked` (e.g. thousands of unmatched `*`, `_`, `[` or nested `>` in one block).
 */
function isPathologicalMarkdown(input: string): boolean {
  let blockDelims = 0;
  let lineQuotes = 0;
  let atLineStart = true;
  let nlRun = 0;
  let inFence = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    if (ch === 10) {
      nlRun++;
      atLineStart = true;
      lineQuotes = 0;
      if (nlRun >= 2) blockDelims = 0;
      continue;
    }
    if (ch === 13) continue;
    if (atLineStart) {
      if (ch === 32 || ch === 9) continue;
      if (ch === 62) {
        lineQuotes++;
        if (lineQuotes > MAX_TREE_DEPTH) return true;
        continue;
      }
      if ((ch === 96 || ch === 126) && input.charCodeAt(i + 1) === ch && input.charCodeAt(i + 2) === ch) {
        inFence = !inFence;
        blockDelims = 0;
      }
      atLineStart = false;
      nlRun = 0;
    }
    if (inFence) continue;
    // Count emphasis / link / strike delimiters within a single paragraph block.
    if (ch === 42 || ch === 95 || ch === 91 || ch === 93 || ch === 126 || ch === 96) {
      blockDelims++;
      if (blockDelims > MAX_BLOCK_DELIMITERS) return true;
    }
  }
  return false;
}

interface OpenFrame {
  kind: "allowed" | "unwrap" | "unwrap-block" | "drop";
  rawTag: string;
  el?: DocElement;
  buffer?: DocNode[];
  sourceId?: string;
  prevTarget: DocNode[];
  prevAllowedTag: AllowedTag | null;
}

function endsWithWhitespace(nodes: DocNode[]): boolean {
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i]!;
    if (n.type === "text") return /\s$/.test(n.value);
    if (n.type === "element") {
      if (n.tag === "br") return true;
      if (n.children.length) return endsWithWhitespace(n.children);
    }
    return false;
  }
  return true;
}

function startsWithWhitespace(nodes: DocNode[]): boolean {
  for (const n of nodes) {
    if (n.type === "text") return /^\s/.test(n.value);
    if (n.type === "element") {
      if (n.tag === "br") return true;
      if (n.children.length) return startsWithWhitespace(n.children);
    }
    return false;
  }
  return true;
}

function hasVisibleContent(nodes: DocNode[]): boolean {
  for (const n of nodes) {
    if (n.type === "text" && n.value.trim().length > 0) return true;
    if (n.type === "media") return true;
    if (n.type === "element") {
      if (n.tag === "img" || n.tag === "hr") return true;
      if (hasVisibleContent(n.children)) return true;
    }
  }
  return false;
}

class DocSink {
  readonly root: DocNode[] = [];
  private stack: OpenFrame[] = [];
  private target: DocNode[] = this.root;
  private topAllowedTag: AllowedTag | null = null;
  private allowedDepthCount = 0;
  private dropDepth = 0;
  private nodeCount = 0;
  private capturingTitle = false;
  private titleBuf = "";
  private nextTargetId = 1;
  private sourceIdToDocId = new Map<string, string>();
  private hashLinks: Array<{ el: DocElement; rawHash: string }> = [];

  title: string | null = null;
  removedMedia = 0;
  strippedDangerous = 0;
  truncated = false;

  private pushFrame(frame: Omit<OpenFrame, "prevTarget" | "prevAllowedTag">): void {
    const full: OpenFrame = {
      ...frame,
      prevTarget: this.target,
      prevAllowedTag: this.topAllowedTag,
    };
    this.stack.push(full);
    if (full.kind === "allowed" && full.el) {
      this.target = full.el.children;
      this.topAllowedTag = full.el.tag;
      this.allowedDepthCount++;
    } else if (full.kind === "unwrap-block" && full.buffer) {
      this.target = full.buffer;
    }
  }

  private popFrame(): OpenFrame | undefined {
    const popped = this.stack.pop();
    if (!popped) return undefined;
    this.target = popped.prevTarget;
    this.topAllowedTag = popped.prevAllowedTag;
    if (popped.kind === "allowed") {
      this.allowedDepthCount = Math.max(0, this.allowedDepthCount - 1);
      if (popped.el) this.finalizeElement(popped.el, popped.sourceId);
    } else if (popped.kind === "drop") {
      this.dropDepth = Math.max(0, this.dropDepth - 1);
    } else if (popped.kind === "unwrap-block" && popped.buffer) {
      this.flushUnwrapBlock(popped.buffer);
    }
    return popped;
  }

  private bumpCount(): boolean {
    if (this.nodeCount >= MAX_NODES) {
      this.truncated = true;
      return false;
    }
    this.nodeCount++;
    return true;
  }

  private appendSeparator(parent: DocNode[], sep: string): void {
    const prev = parent.at(-1);
    if (prev && prev.type === "text") prev.value += sep;
    else parent.push({ type: "text", value: sep });
  }

  private flushUnwrapBlock(nodes: DocNode[]): void {
    if (!nodes.length) return;
    const parent = this.target;
    const enclosing = this.topAllowedTag;
    const allowParagraphWrap = !enclosing || !PHRASING_CONTAINER_TAGS.has(enclosing);
    if (!allowParagraphWrap) {
      const sep = enclosing === "pre" ? "\n" : " ";
      if (parent.length > 0 && !endsWithWhitespace(parent) && !startsWithWhitespace(nodes)) {
        this.appendSeparator(parent, sep);
      }
      for (const n of nodes) parent.push(n);
      return;
    }
    let phrasingRun: DocNode[] = [];
    const flushRun = () => {
      if (!phrasingRun.length) return;
      if (hasVisibleContent(phrasingRun)) {
        // Nodes inside phrasingRun were already accepted under the node budget, so always emit the wrapper.
        this.nodeCount++;
        parent.push({ type: "element", tag: "p", attrs: {}, children: phrasingRun });
      }
      phrasingRun = [];
    };
    for (const n of nodes) {
      if (n.type === "element" && BLOCK_TAGS.has(n.tag)) {
        flushRun();
        parent.push(n);
      } else {
        phrasingRun.push(n);
      }
    }
    flushRun();
  }

  text(value: string): void {
    if (!value) return;
    if (this.capturingTitle) {
      if (this.titleBuf.length < 300) this.titleBuf += value;
      return;
    }
    if (this.dropDepth > 0 || this.truncated) return;
    const list = this.target;
    const prev = list.at(-1);
    if (prev && prev.type === "text") {
      prev.value += value;
      return;
    }
    if (!this.bumpCount()) return;
    list.push({ type: "text", value });
  }

  media(kind: "image" | "audio" | "video", alt: string, rawSrc: string | undefined): void {
    if (this.dropDepth > 0 || this.truncated) return;
    if (kind === "image") {
      const safeData = isSafeDataImage(rawSrc);
      if (safeData) {
        if (!this.bumpCount()) return;
        this.target.push({
          type: "element",
          tag: "img",
          attrs: { src: safeData, alt: alt.trim().slice(0, 300) },
          children: [],
        });
        return;
      }
    }
    this.removedMedia++;
    if (!this.bumpCount()) return;
    const safe = parseSafeHttpUrl(rawSrc);
    this.target.push({
      type: "media",
      kind,
      alt: alt.trim().slice(0, 200),
      href: safe?.href ?? null,
      host: safe?.host ?? null,
    });
  }

  openTag(rawTag: string, rawAttrs: Record<string, string | undefined> = {}): void {
    const tag = rawTag.toLowerCase();
    if (tag === "title" && this.dropDepth <= 1) {
      this.capturingTitle = true;
    }
    if (this.dropDepth > 0) {
      if (DANGEROUS_TAGS.has(tag)) this.strippedDangerous++;
      if (VOID_DROP_TAGS.has(tag) || VOID_TAGS.has(tag)) return;
      if (this.stack.length >= MAX_STACK_FRAMES) return;
      this.dropDepth++;
      this.pushFrame({ kind: "drop", rawTag: tag });
      return;
    }
    if (DROP_WITH_CONTENT.has(tag)) {
      if (DANGEROUS_TAGS.has(tag)) this.strippedDangerous++;
      // Void drop tags (<input>, <source>, <link>, <meta>, <embed>, ...) have no closing tag.
      if (VOID_DROP_TAGS.has(tag)) return;
      this.dropDepth = 1;
      this.pushFrame({ kind: "drop", rawTag: tag });
      return;
    }
    if (tag === "img") {
      const src = rawAttrs.src || rawAttrs["data-src"] || rawAttrs["data-lazy-src"] || rawAttrs["data-original"];
      this.media("image", rawAttrs.alt ?? "", src);
      return;
    }
    if (tag === "audio" || tag === "video") {
      this.media(tag, rawAttrs.title || rawAttrs["aria-label"] || "", rawAttrs.src);
      this.dropDepth = 1;
      this.pushFrame({ kind: "drop", rawTag: tag });
      return;
    }

    // HTML5 rule: opening a block element implicitly closes an open <p>.
    if ((BLOCK_TAGS.has(tag) || BLOCK_UNWRAP_TAGS.has(tag)) && this.topAllowedTag === "p") {
      this.closeTag("p");
    }

    if (!ALLOWED_TAGS.has(tag as AllowedTag)) {
      if (VOID_TAGS.has(tag)) return;
      if (this.stack.length >= MAX_STACK_FRAMES) return;
      if (BLOCK_UNWRAP_TAGS.has(tag)) {
        this.pushFrame({ kind: "unwrap-block", rawTag: tag, buffer: [] });
      } else {
        this.pushFrame({ kind: "unwrap", rawTag: tag });
      }
      return;
    }
    if (this.allowedDepthCount >= MAX_TREE_DEPTH || this.stack.length >= MAX_STACK_FRAMES) {
      if (!VOID_TAGS.has(tag) && this.stack.length < MAX_STACK_FRAMES) {
        this.pushFrame({ kind: "unwrap", rawTag: tag });
      }
      return;
    }

    const attrs: Record<string, string> = {};
    if (rawAttrs.title) attrs.title = rawAttrs.title.trim().slice(0, 200);
    if (rawAttrs.lang && LANG_RE.test(rawAttrs.lang.trim())) attrs.lang = rawAttrs.lang.trim();
    if (rawAttrs.dir && VALID_DIRS.has(rawAttrs.dir.trim().toLowerCase())) attrs.dir = rawAttrs.dir.trim().toLowerCase();

    if (tag === "a") {
      const link = parseSafeLinkHref(rawAttrs.href);
      if (!link) {
        // Unsafe or relative link: unwrap to keep readable link text without a broken/hostile href.
        this.pushFrame({ kind: "unwrap", rawTag: tag });
        return;
      }
      if (link.kind === "external") {
        attrs.href = link.href;
        attrs["data-link-kind"] = "external";
      } else if (link.kind === "mailto") {
        attrs.href = link.href;
        attrs["data-link-kind"] = "mailto";
      } else {
        attrs.href = `#${link.rawHash}`;
        attrs["data-link-kind"] = "hash";
      }
    } else if (tag === "td" || tag === "th") {
      const cs = parseInt(rawAttrs.colspan ?? "", 10);
      if (Number.isFinite(cs) && cs > 1 && cs <= 100) attrs.colspan = String(cs);
      const rs = parseInt(rawAttrs.rowspan ?? "", 10);
      if (Number.isFinite(rs) && rs > 1 && rs <= 100) attrs.rowspan = String(rs);
      if (tag === "th" && rawAttrs.scope && VALID_SCOPES.has(rawAttrs.scope.toLowerCase())) {
        attrs.scope = rawAttrs.scope.toLowerCase();
      }
      const align = rawAttrs.align?.toLowerCase();
      if (align && VALID_ALIGN.has(align)) attrs["data-align"] = align;
    } else if (tag === "ol") {
      const start = parseInt(rawAttrs.start ?? "", 10);
      if (Number.isFinite(start) && start >= 0 && start <= 10_000) attrs.start = String(start);
    } else if (tag === "details" && rawAttrs.open !== undefined) {
      attrs.open = "";
    }

    if (!this.bumpCount()) {
      if (!VOID_TAGS.has(tag)) this.pushFrame({ kind: "unwrap", rawTag: tag });
      return;
    }

    const el: DocElement = { type: "element", tag: tag as AllowedTag, attrs, children: [] };
    this.target.push(el);
    if (tag === "a" && attrs["data-link-kind"] === "hash") {
      this.hashLinks.push({ el, rawHash: attrs.href!.slice(1) });
    }
    if (!VOID_TAGS.has(tag)) {
      const sourceId = rawAttrs.id && RAW_SLUG_RE.test(rawAttrs.id.trim()) ? rawAttrs.id.trim() : undefined;
      this.pushFrame({ kind: "allowed", rawTag: tag, el, sourceId });
    }
  }

  closeTag(rawTag: string): void {
    const tag = rawTag.toLowerCase();
    if (VOID_TAGS.has(tag) || VOID_DROP_TAGS.has(tag)) return;
    if (tag === "title" && this.capturingTitle) {
      this.capturingTitle = false;
      const t = this.titleBuf.replace(/\s+/g, " ").trim().slice(0, 200);
      if (t && !this.title) this.title = t;
      this.titleBuf = "";
    }
    let idx = -1;
    for (let i = this.stack.length - 1; i >= 0; i--) {
      if (this.stack[i]!.rawTag === tag) {
        idx = i;
        break;
      }
    }
    if (idx === -1) return;
    while (this.stack.length > idx) {
      this.popFrame();
    }
  }

  closeAll(baseDepth = 0): void {
    while (this.stack.length > baseDepth) {
      this.popFrame();
    }
    this.capturingTitle = false;
  }

  depth(): number {
    return this.stack.length;
  }

  /** Open a tag and return its frame, so the caller can later close exactly that frame. */
  openScope(tag: string, attrs?: Record<string, string | undefined>): OpenFrame | undefined {
    const before = this.stack.at(-1);
    this.openTag(tag, attrs);
    const frame = this.stack.at(-1);
    return frame !== before && frame?.rawTag === tag ? frame : undefined;
  }

  /** Close a frame from `openScope`; a no-op if raw HTML inside it already closed it. */
  closeScope(frame: OpenFrame | undefined): void {
    const idx = frame ? this.stack.lastIndexOf(frame) : -1;
    if (idx >= 0) this.closeAll(idx);
  }

  /** Apply an end tag whose start tag came from an earlier HTML block. */
  closeEarlierTag(tag: string): void {
    for (let i = this.stack.length - 1; i >= 0; i--) {
      const open = this.stack[i]!.rawTag;
      if (open === tag) {
        this.closeTag(tag);
        return;
      }
      // As in HTML, a table cell shields the elements around the table.
      if ((open === "td" || open === "th") && !TABLE_TAGS.has(tag)) return;
    }
  }

  private finalizeElement(el: DocElement, sourceId?: string): void {
    if (el.tag === "p" && !hasVisibleContent(el.children)) {
      // Remove empty <p> left behind when an unclosed HTML <p> was auto-closed by a following block.
      const idx = this.target.lastIndexOf(el);
      if (idx >= 0) this.target.splice(idx, 1);
      return;
    }
    if (HEADING_TAGS.has(el.tag)) {
      const headingText = extractText(el.children).replace(/\s+/g, " ").trim();
      if (headingText) {
        if (!this.title && el.tag === "h1") this.title = headingText.slice(0, 200);
        // Browser context-menu actions can copy or open the href without a click event.
        // Only expose a document-local number, never a slug derived from pasted text.
        const id = `doc-${this.nextTargetId++}`;
        el.attrs.id = id;
        const plainSlug = slugify(headingText);
        if (!this.sourceIdToDocId.has(plainSlug)) this.sourceIdToDocId.set(plainSlug, id);
        if (sourceId && !this.sourceIdToDocId.has(sourceId.toLowerCase())) {
          this.sourceIdToDocId.set(sourceId.toLowerCase(), id);
        }
      }
    } else if (sourceId && !this.sourceIdToDocId.has(sourceId.toLowerCase())) {
      const id = `doc-${this.nextTargetId++}`;
      el.attrs.id = id;
      this.sourceIdToDocId.set(sourceId.toLowerCase(), id);
    }
  }

  /** Wrap any loose top-level phrasing nodes (e.g. text directly inside <body>) in paragraphs. */
  normalizeRoot(): void {
    if (!this.root.length) return;
    const raw = this.root.splice(0, this.root.length);
    this.flushUnwrapBlock(raw);
  }

  finalizeLinks(): void {
    for (const { el, rawHash } of this.hashLinks) {
      const target =
        this.sourceIdToDocId.get(rawHash.toLowerCase()) ??
        this.sourceIdToDocId.get(slugify(rawHash));
      if (target) {
        el.attrs.href = `#${target}`;
        el.attrs["data-hash-target"] = target;
      } else {
        delete el.attrs.href;
        delete el.attrs["data-link-kind"];
      }
    }
  }
}

function extractText(nodes: DocNode[]): string {
  let out = "";
  for (const n of nodes) {
    if (n.type === "text") out += n.value;
    else if (n.type === "element") out += extractText(n.children);
    else if (n.type === "media" && n.alt) out += n.alt;
  }
  return out;
}

/**
 * Each HTML block gets a fresh tokenizer, so an unfinished tag or comment cannot leak into the
 * next block. Open elements live in the sink instead: end tags that match nothing in this
 * fragment are reported through `onUnmatchedClose`.
 */
class FragmentParser extends HtmlParser {
  onUnmatchedClose: ((tag: string) => void) | null = null;
  sawClose = false;
  private chunk = "";
  private chunkStart = 0;

  override write(chunk: string): void {
    this.chunkStart += this.chunk.length;
    this.chunk = chunk;
    super.write(chunk);
  }

  override onclosetag(start: number, endIndex: number): void {
    this.sawClose = false;
    super.onclosetag(start, endIndex);
    if (this.sawClose || start < this.chunkStart) return;
    this.onUnmatchedClose?.(this.chunk.slice(start - this.chunkStart, endIndex - this.chunkStart).toLowerCase());
  }
}

function createHtmlBridge(sink: DocSink, ignoreImpliedClose = false): FragmentParser {
  const parser: FragmentParser = new FragmentParser(
    {
      onopentag(name, attribs) {
        sink.openTag(name, attribs);
      },
      ontext(text) {
        sink.text(text);
      },
      onclosetag(name, isImplied) {
        parser.sawClose = true;
        if (ignoreImpliedClose && isImplied) return;
        sink.closeTag(name);
      },
    },
    { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true },
  );
  return parser;
}

function feedHtml(sink: DocSink, html: string, closeAtEnd = true): void {
  const base = sink.depth();
  const parser = createHtmlBridge(sink, !closeAtEnd);
  if (!closeAtEnd) parser.onUnmatchedClose = (tag) => sink.closeEarlierTag(tag);
  parser.write(html);
  parser.end();
  if (closeAtEnd) sink.closeAll(base);
}

function walkInlineTokens(sink: DocSink, tokens: Token[] | undefined): void {
  if (!tokens?.length) return;
  const base = sink.depth();
  let inlineHtml: FragmentParser | null = null;
  const flushInlineHtml = () => {
    if (inlineHtml) {
      inlineHtml.end();
      inlineHtml = null;
    }
  };

  for (const tok of tokens) {
    if (sink.truncated) break;
    switch (tok.type) {
      case "html": {
        if (!inlineHtml) {
          inlineHtml = createHtmlBridge(sink);
          // `text</details>` can end an earlier HTML block; phrasing tags stay local to the paragraph.
          inlineHtml.onUnmatchedClose = (tag) => {
            if (BLOCK_TAGS.has(tag) || BLOCK_UNWRAP_TAGS.has(tag) || DROP_WITH_CONTENT.has(tag) || tag === "audio" || tag === "video") {
              sink.closeEarlierTag(tag);
            }
          };
        }
        inlineHtml.write(tok.raw);
        break;
      }
      case "text": {
        const t = tok as Tokens.Text;
        if (t.tokens?.length) walkInlineTokens(sink, t.tokens);
        else sink.text(decodeText(t.text));
        break;
      }
      case "escape": {
        sink.text(decodeText((tok as Tokens.Escape).text));
        break;
      }
      case "br": {
        sink.openTag("br");
        break;
      }
      case "codespan": {
        sink.openTag("code");
        sink.text((tok as Tokens.Codespan).text);
        sink.closeTag("code");
        break;
      }
      case "strong": {
        sink.openTag("strong");
        walkInlineTokens(sink, (tok as Tokens.Strong).tokens);
        sink.closeTag("strong");
        break;
      }
      case "em": {
        sink.openTag("em");
        walkInlineTokens(sink, (tok as Tokens.Em).tokens);
        sink.closeTag("em");
        break;
      }
      case "del": {
        sink.openTag("del");
        walkInlineTokens(sink, (tok as Tokens.Del).tokens);
        sink.closeTag("del");
        break;
      }
      case "link": {
        const l = tok as Tokens.Link;
        sink.openTag("a", {
          href: decodeText(l.href),
          title: l.title ? decodeText(l.title) : undefined,
        });
        if (l.tokens?.length) walkInlineTokens(sink, l.tokens);
        else sink.text(decodeText(l.text));
        sink.closeTag("a");
        break;
      }
      case "image": {
        const im = tok as Tokens.Image;
        sink.media("image", decodeText(im.text || im.title || ""), decodeText(im.href));
        break;
      }
      default: {
        if ("tokens" in tok && Array.isArray((tok as { tokens?: Token[] }).tokens)) {
          walkInlineTokens(sink, (tok as { tokens: Token[] }).tokens);
        } else if ("text" in tok && typeof (tok as { text?: string }).text === "string") {
          sink.text(decodeText((tok as { text: string }).text));
        }
      }
    }
  }
  flushInlineHtml();
  sink.closeAll(base);
}

function walkBlockTokens(sink: DocSink, tokens: Token[], depth = 0): void {
  if (depth > MAX_TREE_DEPTH) {
    for (const tok of tokens) {
      if ("raw" in tok && typeof tok.raw === "string") sink.text(tok.raw);
    }
    return;
  }
  for (const tok of tokens) {
    if (sink.truncated) break;
    switch (tok.type) {
      case "space":
        break;
      case "heading": {
        const h = tok as Tokens.Heading;
        const level = Math.min(6, Math.max(1, h.depth));
        const tag = `h${level}`;
        sink.openTag(tag);
        walkInlineTokens(sink, h.tokens);
        sink.closeTag(tag);
        break;
      }
      case "paragraph": {
        const p = tok as Tokens.Paragraph;
        sink.openTag("p");
        walkInlineTokens(sink, p.tokens);
        sink.closeTag("p");
        break;
      }
      case "text": {
        const t = tok as Tokens.Text;
        if (t.tokens?.length) walkInlineTokens(sink, t.tokens);
        else sink.text(decodeText(t.text));
        break;
      }
      case "blockquote": {
        const bq = tok as Tokens.Blockquote;
        const scope = sink.openScope("blockquote");
        walkBlockTokens(sink, bq.tokens, depth + 1);
        sink.closeScope(scope);
        break;
      }
      case "code": {
        const c = tok as Tokens.Code;
        sink.openTag("pre");
        sink.openTag("code");
        sink.text(c.text);
        sink.closeTag("code");
        sink.closeTag("pre");
        break;
      }
      case "hr": {
        sink.openTag("hr");
        break;
      }
      case "list": {
        const list = tok as Tokens.List;
        const tag = list.ordered ? "ol" : "ul";
        const attrs: Record<string, string> = {};
        if (list.ordered && typeof list.start === "number" && list.start !== 1) {
          attrs.start = String(list.start);
        }
        const listScope = sink.openScope(tag, attrs);
        for (const item of list.items) {
          const itemScope = sink.openScope("li");
          if (item.task) {
            sink.openTag("span", { title: item.checked ? "Completed task" : "Open task" });
            sink.text(item.checked ? "[x] " : "[ ] ");
            sink.closeTag("span");
          }
          walkBlockTokens(sink, item.tokens, depth + 1);
          sink.closeScope(itemScope);
        }
        sink.closeScope(listScope);
        break;
      }
      case "table": {
        const tbl = tok as Tokens.Table;
        sink.openTag("table");
        if (tbl.header.length) {
          sink.openTag("thead");
          sink.openTag("tr");
          tbl.header.forEach((cell, i) => {
            const align = tbl.align[i] ?? undefined;
            sink.openTag("th", { scope: "col", align: align ?? undefined });
            walkInlineTokens(sink, cell.tokens);
            sink.closeTag("th");
          });
          sink.closeTag("tr");
          sink.closeTag("thead");
        }
        if (tbl.rows.length) {
          sink.openTag("tbody");
          for (const row of tbl.rows) {
            sink.openTag("tr");
            row.forEach((cell, i) => {
              const align = tbl.align[i] ?? undefined;
              sink.openTag("td", { align: align ?? undefined });
              walkInlineTokens(sink, cell.tokens);
              sink.closeTag("td");
            });
            sink.closeTag("tr");
          }
          sink.closeTag("tbody");
        }
        sink.closeTag("table");
        break;
      }
      case "html": {
        feedHtml(sink, (tok as Tokens.HTML).raw, false);
        break;
      }
      default: {
        if ("tokens" in tok && Array.isArray((tok as { tokens?: Token[] }).tokens)) {
          walkBlockTokens(sink, (tok as { tokens: Token[] }).tokens, depth + 1);
        } else if ("text" in tok && typeof (tok as { text?: string }).text === "string") {
          sink.openTag("p");
          sink.text(decodeText((tok as { text: string }).text));
          sink.closeTag("p");
        }
      }
    }
  }
}

function parsePlainTextFallback(sink: DocSink, input: string): void {
  const blocks = input.replace(/\r\n?/g, "\n").split(/\n{2,}/);
  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    sink.openTag("p");
    const lines = trimmed.split("\n");
    lines.forEach((line, idx) => {
      if (idx > 0) sink.openTag("br");
      sink.text(line);
    });
    sink.closeTag("p");
  }
}

function countProseStats(nodes: DocNode[]): { words: number; characters: number } {
  const raw = collectReadableText(nodes);
  const normalized = raw.replace(/\s+/g, " ").trim();
  if (!normalized) return { words: 0, characters: 0 };
  const words = normalized.split(" ").filter(Boolean).length;
  return { words, characters: normalized.length };
}

function collectReadableText(nodes: DocNode[]): string {
  let out = "";
  for (const n of nodes) {
    if (n.type === "text") {
      out += n.value;
    } else if (n.type === "element") {
      if (n.tag === "br" || n.tag === "hr") {
        out += " ";
      } else if (BLOCK_TAGS.has(n.tag)) {
        out += ` ${collectReadableText(n.children)} `;
      } else {
        out += collectReadableText(n.children);
      }
    }
  }
  return out;
}

export function parseDocument(input: string, choice: FormatChoice = "auto"): ParsedDocument {
  const bytes = utf8ByteLength(input);
  if (bytes > MAX_INPUT_BYTES) {
    throw new InputTooLargeError(bytes);
  }
  const detectedFormat = detectFormat(input);
  const format: InputFormat = choice === "auto" ? detectedFormat : choice;
  const sink = new DocSink();
  let fallbackPlainText = false;

  if (format === "html") {
    feedHtml(sink, input);
  } else if (isPathologicalMarkdown(input)) {
    fallbackPlainText = true;
    parsePlainTextFallback(sink, input);
  } else {
    try {
      const lexer = new Lexer({ gfm: true, breaks: false });
      const tokens = lexer.lex(input);
      walkBlockTokens(sink, tokens, 0);
    } catch {
      sink.closeAll(0);
      sink.root.length = 0;
      fallbackPlainText = true;
      parsePlainTextFallback(sink, input);
    }
  }

  sink.closeAll(0);
  sink.normalizeRoot();
  sink.finalizeLinks();
  const { words, characters } = countProseStats(sink.root);

  return {
    format,
    detectedFormat,
    title: sink.title,
    nodes: sink.root,
    stats: {
      words,
      characters,
      removedMedia: sink.removedMedia,
      strippedDangerous: sink.strippedDangerous,
      truncated: sink.truncated,
      fallbackPlainText,
    },
  };
}
