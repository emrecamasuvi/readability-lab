// Turns the allowlisted tree from read-parse.ts into DOM nodes for /read/.
// Only createElement, createTextNode and the attribute allowlists below touch the document. URLs and ids
// are checked again here, so a parser regression alone cannot put an unsafe value into the page.
import { ALLOWED_TAGS, type DocElement, type DocMediaPlaceholder, type DocNode, type ParsedDocument } from "./read-parse.js";

const GLOBAL_ATTRS = ["title", "lang", "dir"] as const;
const TAG_ATTRS: Partial<Record<string, readonly string[]>> = {
  td: ["colspan", "rowspan", "data-align"],
  th: ["colspan", "rowspan", "data-align", "scope"],
  ol: ["start"],
  details: ["open"],
};
const HEADING_RE = /^h[1-6]$/;
// The parser prefixes every id, so pasted content can never collide with the reader's own controls.
const DOC_ID_RE = /^doc-\d+$/;
const RASTER_SRC_RE = /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,[a-z0-9+/=]+$/i;
const MEDIA_LABEL = { image: "Image", audio: "Audio", video: "Video" } as const;

interface Context {
  /** Links cannot nest: inside one, inner links and media links become plain text. */
  inLink: boolean;
  tables: number;
  codeBlocks: number;
}

function hasProtocol(href: string | null | undefined, protocols: readonly string[]): href is string {
  if (!href) return false;
  try {
    return protocols.includes(new URL(href).protocol);
  } catch {
    return false;
  }
}

function openInNewTab(a: HTMLAnchorElement): void {
  a.setAttribute("target", "_blank");
  a.setAttribute("rel", "noopener noreferrer");
}

/** Set the link target for one of the three kinds the parser emits. Returns false when nothing is linkable. */
function linkTo(a: HTMLAnchorElement, attrs: Record<string, string>): boolean {
  const kind = attrs["data-link-kind"];
  const target = attrs["data-hash-target"];
  if (target && DOC_ID_RE.test(target)) {
    a.setAttribute("href", `#${target}`);
    a.setAttribute("data-hash-target", target);
  } else if (kind === "external" && hasProtocol(attrs.href, ["http:", "https:"])) {
    a.setAttribute("href", attrs.href);
    openInNewTab(a);
  } else if (kind === "mailto" && hasProtocol(attrs.href, ["mailto:"])) {
    a.setAttribute("href", attrs.href);
  } else {
    return false;
  }
  return true;
}

function renderMedia(node: DocMediaPlaceholder, ctx: Context): HTMLElement {
  const wrap = document.createElement("span");
  wrap.setAttribute("class", "doc-media");
  const label = [node.alt ? `${MEDIA_LABEL[node.kind]}: ${node.alt}` : MEDIA_LABEL[node.kind], node.host].filter(Boolean).join(" · ");
  wrap.append(document.createTextNode(label));
  if (!ctx.inLink && hasProtocol(node.href, ["http:", "https:"])) {
    const a = document.createElement("a");
    a.setAttribute("href", node.href);
    openInNewTab(a);
    a.append(document.createTextNode(`Open ${node.kind} ↗`));
    wrap.append(document.createTextNode(" "), a);
  }
  return wrap;
}

function scrollRegion(className: string, label: string, child: HTMLElement): HTMLElement {
  const wrap = document.createElement("div");
  wrap.setAttribute("class", className);
  // Keyboard focusability (tabindex/role/aria-label) is enabled by read.client.ts only when this container actually overflows.
  wrap.setAttribute("data-region-label", label);
  wrap.append(child);
  return wrap;
}

function renderElement(node: DocElement, ctx: Context): Node {
  const { tag, attrs } = node;
  if (!ALLOWED_TAGS.has(tag)) return renderNodes(node.children, ctx);

  if (tag === "img") {
    if (!RASTER_SRC_RE.test(attrs.src ?? "")) return document.createDocumentFragment();
    const img = document.createElement("img");
    img.setAttribute("alt", attrs.alt ?? "");
    img.setAttribute("decoding", "async");
    img.setAttribute("class", "doc-img");
    img.setAttribute("src", attrs.src!);
    return img;
  }

  let el: HTMLElement;
  let inner = ctx;
  if (tag === "a") {
    const a = document.createElement("a");
    const linked = !ctx.inLink && linkTo(a, attrs);
    el = linked ? a : document.createElement("span");
    if (linked) inner = { ...ctx, inLink: true };
  } else {
    el = document.createElement(tag);
  }

  for (const name of [...GLOBAL_ATTRS, ...(TAG_ATTRS[tag] ?? [])]) {
    const value = attrs[name];
    if (value !== undefined) el.setAttribute(name, value);
  }
  if (attrs.id && DOC_ID_RE.test(attrs.id)) {
    el.setAttribute("id", attrs.id);
    if (HEADING_RE.test(tag)) el.setAttribute("tabindex", "-1");
  }
  el.append(renderNodes(node.children, inner));

  if (tag === "table") {
    ctx.tables++;
    const caption = el.querySelector("caption")?.textContent?.trim();
    return scrollRegion("doc-table-wrap", caption ? `Scrollable table: ${caption}` : `Scrollable table ${ctx.tables}`, el);
  }
  if (tag === "pre") {
    ctx.codeBlocks++;
    return scrollRegion("doc-code-wrap", `Scrollable code block ${ctx.codeBlocks}`, el);
  }
  return el;
}

function renderNodes(nodes: DocNode[], ctx: Context): DocumentFragment {
  const out = document.createDocumentFragment();
  for (const node of nodes) {
    if (node.type === "text") out.append(document.createTextNode(node.value));
    else if (node.type === "media") out.append(renderMedia(node, ctx));
    else out.append(renderElement(node, ctx));
  }
  return out;
}

export function renderDocument(doc: ParsedDocument): DocumentFragment {
  return renderNodes(doc.nodes, { inLink: false, tables: 0, codeBlocks: 0 });
}
