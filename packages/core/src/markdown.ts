/**
 * Minimal Markdown → HTML for the reports this project generates (headings, lists, nested
 * lists, tables, blockquotes, bold, inline code, links). Input is escaped first, so it is
 * safe for untrusted text inside reports. Not a general Markdown implementation.
 */
export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function inline(s: string): string {
  // Code spans are taken out first and put back last, so bold and link syntax inside them
  // stays literal and markup can never interleave with the <code> element.
  const code: string[] = [];
  const held = escapeHtml(s.replace(/\u0000/g, "")).replace(/`([^`]+)`/g, (_m, c: string) => `\u0000${code.push(c) - 1}\u0000`);
  return held
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\\\|/g, "|")
    .replace(/\u0000(\d+)\u0000/g, (_m, i: string) => {
      const c = code[Number(i)]!.replace(/\\\|/g, "|");
      // Evidence claim IDs (C-CPL-005) must not break at their hyphens.
      return /^C-[A-Z0-9]+-\d{3}$/.test(c) ? `<code class="id">${c}</code>` : `<code>${c}</code>`;
    });
}

// A measured value, optionally with a unit and a "(p10 …, p90 …, n=…)" distribution, or an
// "N of M" count. Anything else (prose, "unknown", code spans) stays in the body font.
const NUMERIC_CELL_RE = /^(?:[+-]?\d[\d.,]*(?::1|%|×|\s*(?:px|em|rem|ch|lines|cpl|characters)\b)?(?:\s+\([^()]*\))?|\d+\s+of\s+\d+)$/i;

function isNumericCell(cell: string): boolean {
  return !cell.includes("`") && NUMERIC_CELL_RE.test(cell.trim());
}

// "fg on bg" colour pairs from the contrast tables. Only hex and rgb()/rgba() tokens (or "?"
// for an unresolved side) match, and each token is still escaped before it is emitted.
const COLOR_TOKEN = String.raw`#[0-9a-f]{3,8}|rgba?\([\d.,\s%/]+\)`;
const COLOR_PAIR_RE = new RegExp(`^(${COLOR_TOKEN}|\\?) on (${COLOR_TOKEN}|\\?)$`, "i");

function colorPairCell(cell: string): string | null {
  const m = COLOR_PAIR_RE.exec(cell.trim());
  if (!m || (m[1] === "?" && m[2] === "?")) return null;
  const tok = (t: string) => (t === "?" ? "?" : `<code>${escapeHtml(t)}</code>`);
  return `<td class="colors">${tok(m[1]!)} on ${tok(m[2]!)}</td>`;
}

function bodyCell(cell: string): string {
  return colorPairCell(cell) ?? `<td${isNumericCell(cell) ? ' class="num"' : ""}>${inline(cell)}</td>`;
}

type SectionMeta = { tone: "tone-measure" | "tone-review" | "tone-cite" | "tone-plain"; label: string | null };

function classifySection(heading: string): SectionMeta {
  const h = heading.trim();
  if (/^inspection incomplete\b/i.test(h)) return { tone: "tone-review", label: "Incomplete" };
  if (/^findings to act on\b/i.test(h)) return { tone: "tone-review", label: "Checks" };
  if (/^findings introduced\b/i.test(h)) return { tone: "tone-review", label: "Checks" };
  if (/^not re-tested\b/i.test(h)) return { tone: "tone-review", label: "Untested" };
  if (/^gone but not confirmed\b/i.test(h)) return { tone: "tone-review", label: "Unverified" };
  if (/^coverage\b/i.test(h)) return { tone: "tone-review", label: "Scope" };
  if (/^uncertainty\b/i.test(h)) return { tone: "tone-review", label: "Limits" };
  if (/^advisory\b/i.test(h)) return { tone: "tone-plain", label: "Optional" };
  if (/^evidence consulted\b/i.test(h)) return { tone: "tone-cite", label: "Citations" };
  if (/^artifacts\b/i.test(h)) return { tone: "tone-plain", label: "Outputs" };
  if (/^summary\b/i.test(h)) return { tone: "tone-measure", label: "Overview" };
  if (/^passed checks\b/i.test(h)) return { tone: "tone-measure", label: "Verified" };
  if (/^findings resolved\b/i.test(h)) return { tone: "tone-measure", label: "Resolved" };
  if (/^measurements\b|^measured changes\b/i.test(h)) return { tone: "tone-measure", label: "Measured" };
  return { tone: "tone-measure", label: null };
}

function renderTitle(heading: string): string {
  const m = /^(Readability Lab)\s+(report|comparison)$/i.exec(heading.trim());
  if (m) return `<h1>${escapeHtml(m[1]!)} <span>${escapeHtml(m[2]!)}</span></h1>`;
  return `<h1>${inline(heading)}</h1>`;
}

function titleEyebrow(heading: string): string | null {
  if (/^Readability Lab comparison$/i.test(heading.trim())) return "Local comparison";
  if (/^Readability Lab report$/i.test(heading.trim())) return "Local inspection";
  return null;
}

const META_ITEM_RE = /^\*\*([^:*]+):\*\*\s*(.*)$/;
const VERDICT_BADGE_RE = /^\*\*(PASS|FAIL|WARN|ERROR)\*\*\s*(.*)$/;
const DETAIL_PREFIX_RE = /^(Text|Region|Why|Suggested action|Evidence|Accepted exception|Expired exception \(no longer applied\)|Exception):\s+(.*)$/;

interface ListItem {
  text: string;
  children: string[];
}

function renderMetaList(items: ListItem[]): string {
  const rows: string[] = ['<ul class="meta-list">'];
  for (const item of items) {
    const m = META_ITEM_RE.exec(item.text);
    if (!m) {
      rows.push(`<li class="meta-row"><span class="meta-v">${inline(item.text)}</span></li>`);
      continue;
    }
    const key = m[1]!.trim();
    const val = m[2]!.trim();
    if (/^verdict$/i.test(key)) {
      const bm = VERDICT_BADGE_RE.exec(val);
      if (bm) {
        const status = bm[1]!.toLowerCase();
        const detail = bm[2]!.replace(/^—\s*/, "").trim();
        rows.push(
          `<li class="verdict-item verdict-${status}"><span class="meta-k">Verdict</span><span class="verdict-body"><span class="badge ${status}">${bm[1]!}</span>${detail ? `<span class="verdict-detail">${inline(detail)}</span>` : ""}</span></li>`,
        );
      } else {
        rows.push(
          `<li class="verdict-item verdict-info"><span class="meta-k">Verdict</span><span class="verdict-body"><span class="badge info">INSPECT</span><span class="verdict-detail">${inline(val)}</span></span></li>`,
        );
      }
      continue;
    }
    const nested = item.children.length
      ? `<ul class="meta-sub">${item.children.map((c) => `<li>${inline(c)}</li>`).join("")}</ul>`
      : "";
    rows.push(`<li class="meta-row"><span class="meta-k">${escapeHtml(key)}</span><span class="meta-v">${inline(val)}${nested}</span></li>`);
  }
  rows.push("</ul>");
  return rows.join("\n");
}

function renderDetailItem(text: string): string {
  const m = DETAIL_PREFIX_RE.exec(text);
  if (!m) return `<li>${inline(text)}</li>`;
  return `<li><span class="detail-k">${m[1]!}:</span> ${inline(m[2]!)}</li>`;
}

function renderList(items: ListItem[], inHeader: boolean): string {
  if (inHeader && items.length > 0 && items.every((it) => META_ITEM_RE.test(it.text))) {
    return renderMetaList(items);
  }
  const isFindings = items.some((it) => it.children.length > 0);
  const lines: string[] = [isFindings ? '<ul class="findings">' : "<ul>"];
  for (const item of items) {
    if (item.children.length) {
      const sub = `<ul class="finding-details">\n${item.children.map(renderDetailItem).join("\n")}\n</ul>`;
      lines.push(`<li class="finding"><div class="finding-head">${inline(item.text)}</div>\n${sub}</li>`);
    } else {
      lines.push(`<li>${inline(item.text)}</li>`);
    }
  }
  lines.push("</ul>");
  return lines.join("\n");
}

export function markdownToHtml(md: string): string {
  const out: string[] = [];
  const lines = md.split("\n");
  let i = 0;
  let lastHeading = "Table";
  let openPanel: "header" | "section" | null = null;

  const closePanel = () => {
    if (openPanel === "header") out.push("</header>");
    else if (openPanel === "section") out.push("</section>");
    openPanel = null;
  };

  while (i < lines.length) {
    const line = lines[i]!;
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      const level = h[1]!.length;
      const text = h[2]!;
      lastHeading = text.replace(/[`*]/g, "");
      if (level === 1) {
        closePanel();
        openPanel = "header";
        out.push('<header class="panel report-head">');
        const eye = titleEyebrow(text);
        if (eye) out.push(`<div class="index" aria-hidden="true"><span>${eye}</span></div>`);
        out.push(renderTitle(text));
      } else if (level === 2) {
        closePanel();
        openPanel = "section";
        const { tone, label } = classifySection(text);
        out.push(`<section class="panel ${tone}">`);
        if (label) out.push(`<div class="index" aria-hidden="true"><span>${label}</span></div>`);
        out.push(`<h2>${inline(text)}</h2>`);
      } else {
        out.push(`<h${level}>${inline(text)}</h${level}>`);
      }
      i++;
      continue;
    }
    if (line.startsWith("|")) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.startsWith("|")) {
        const cells = lines[i]!.replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim());
        if (!cells.every((c) => /^-+$/.test(c))) rows.push(cells);
        i++;
      }
      const [head, ...body] = rows;
      const compact = (head?.length ?? 0) <= 2 ? ' class="compact"' : "";
      // Keyboard-scrollable, named region so wide tables stay usable on small screens.
      out.push(`<div class="table-wrap" role="region" tabindex="0" aria-label="${escapeHtml(lastHeading)}"><table${compact}><thead><tr>${(head ?? []).map((c) => `<th scope="col">${inline(c)}</th>`).join("")}</tr></thead><tbody>${body.map((r) => `<tr>${r.map(bodyCell).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    if (/^\s*- /.test(line)) {
      const items: ListItem[] = [];
      while (i < lines.length && /^\s*- /.test(lines[i]!)) {
        const l = lines[i]!;
        const deep = /^\s{2,}- /.test(l);
        const text = l.replace(/^\s*- /, "");
        if (deep && items.length > 0) items[items.length - 1]!.children.push(text);
        else items.push({ text, children: [] });
        i++;
      }
      out.push(renderList(items, openPanel === "header"));
      continue;
    }
    if (line.startsWith("> ")) {
      out.push(`<blockquote>${inline(line.slice(2))}</blockquote>`);
      i++;
      continue;
    }
    if (line.trim()) out.push(`<p>${inline(line)}</p>`);
    i++;
  }
  closePanel();
  return out.join("\n");
}

export const REPORT_CSS = `:root{
  color-scheme:light dark;
  --page:#fdfcf8;
  --panel:#f4f0e6;
  --stage:#e9e3d5;
  --ink:#17150f;
  --body:#47413a;
  --mark:#6a6357;
  --soft:rgb(23 21 15 / .61);
  --highlight:#d6f26b;
  --cite:#3550c8;
  --pencil:#b83a14;
  --line:rgb(23 21 15 / .16);
  --pad:clamp(18px,3vw,40px);
  --sign:"Atkinson Hyperlegible Next","Atkinson Hyperlegible",system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Helvetica,Arial,sans-serif;
  --figure:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  --book:Literata,"Iowan Old Style",Charter,"Bitstream Charter",Georgia,Cambria,serif;
  --mono:ui-monospace,"SF Mono","SFMono-Regular",Menlo,Consolas,"Liberation Mono",monospace;
}
@media (prefers-color-scheme:dark){
  :root{
    --page:#0d0c0a;
    --panel:#171512;
    --stage:#211e19;
    --ink:#f1ebdf;
    --body:#c5bdae;
    --mark:#9d9586;
    --soft:rgb(241 235 223 / .52);
    --cite:#93a8f4;
    --pencil:#ff8a6b;
    --line:rgb(241 235 223 / .18);
  }
}
*{box-sizing:border-box}
html{background:var(--page);scroll-padding-block:12px}
body{margin:0;background:var(--page);color:var(--ink);font:400 clamp(1rem,1.15vw,1.0625rem)/1.55 var(--sign);overflow-wrap:break-word}
.shell{max-width:72rem;margin:0 auto;padding:0 6px 24px}
:where(header,main,section,footer,div,ul,li){min-width:0}
.top,.foot{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px 20px;padding:14px var(--pad)}
.brand{display:inline-flex;align-items:center;gap:9px;font:600 18px/1.1 var(--sign);letter-spacing:-.028em;color:var(--ink)}
.brand svg{display:block;flex:none}
.top-tag,.foot{font:500 14px/1.4 var(--sign);color:var(--body)}
main.report{display:grid;grid-template-columns:minmax(0,1fr);gap:6px;counter-reset:folio}
.panel{padding:var(--pad);background:var(--panel);color:var(--ink);border-radius:14px}
main.report>section.panel{counter-increment:folio}
.index{display:flex;align-items:center;gap:10px;font:500 14px/1.4 var(--sign);letter-spacing:-.01em;margin:0 0 16px;color:var(--ink)}
.report-head .index::before{content:"§";font:500 14px/1 var(--sign);color:var(--mark);flex:none}
section.panel .index::before{content:"§\u2009" counter(folio,decimal-leading-zero);font:500 14px/1 var(--sign);color:var(--mark);font-variant-numeric:lining-nums tabular-nums;flex:none}
.index span{padding:1px 5px;margin-inline:-5px;border-radius:2px;background:var(--highlight);color:#17150f}
section.panel.tone-cite .index span{background:none;color:var(--ink);padding:0;margin:0;text-decoration:underline 1.5px var(--cite);text-underline-offset:.28em}
section.panel.tone-plain .index span{background:none;color:var(--ink);padding:0;margin:0}
section.panel.tone-review .index span{background:none;color:var(--ink);padding:0;margin:0;text-decoration:underline wavy 1.5px var(--pencil);text-underline-offset:.3em;text-decoration-skip-ink:none}
h1,h2{font-family:var(--book);font-weight:400;letter-spacing:-.018em;margin:0;color:var(--ink)}
h1{font-size:clamp(2.05rem,4.5vw,3.35rem);line-height:1.05;text-wrap:balance}
h1 span,h2 span{color:var(--soft);font-style:italic;letter-spacing:-.01em}
h2{font-size:clamp(1.5rem,2.6vw,2.15rem);line-height:1.15;margin:0 0 16px;text-wrap:pretty}
h3{font:600 1.125rem/1.35 var(--sign);letter-spacing:-.012em;margin:26px 0 12px;color:var(--ink)}
h2+h3{margin-top:6px}
h4{font:600 1rem/1.4 var(--sign);margin:20px 0 8px;color:var(--ink)}
p{margin:12px 0 0;max-width:52ch;color:var(--body);text-wrap:pretty}
p:first-child{margin-top:0}
p>strong:only-child{display:inline-block;margin-top:10px;font:600 1rem/1.4 var(--sign);color:var(--ink)}
a{color:var(--ink);text-decoration:underline 1.5px var(--cite);text-underline-offset:.18em}
a:hover{text-decoration-thickness:2px}
:focus-visible{outline:3px solid var(--ink);outline-offset:3px}
code{font-family:var(--mono);font-size:.88em;line-height:1.45;background:var(--stage);color:var(--ink);padding:.08em .36em;border-radius:4px;overflow-wrap:break-word}
code.id{white-space:nowrap}
.meta-list{list-style:none;padding:0;margin:20px 0 0;max-width:48rem;border-top:1px solid var(--line)}
.meta-row{display:grid;grid-template-columns:10.5rem minmax(0,1fr);gap:4px 18px;padding:8px 0;border-bottom:1px solid var(--line);align-items:baseline;max-width:none;margin:0}
.meta-k{font:500 .9375rem/1.4 var(--sign);color:var(--ink)}
.meta-v{color:var(--body);overflow-wrap:anywhere}
.meta-sub{margin:8px 0 0;padding-left:1.25em;color:var(--body)}
.meta-sub li{margin:4px 0;max-width:52ch}
.verdict-item{display:grid;grid-template-columns:calc(10.5rem - 16px) minmax(0,1fr);gap:6px 18px;align-items:baseline;max-width:none;margin:14px 0 0;padding:12px 16px;border-radius:10px;background:var(--stage);border:1px solid var(--line)}
.verdict-body{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px 12px;min-width:0}
.verdict-detail{color:var(--ink)}
.badge{display:inline-block;font:600 .9375rem/1.25 var(--sign);letter-spacing:.05em;padding:5px 12px 6px;border-radius:6px;color:var(--ink);background:var(--panel);border:1px solid var(--line)}
.badge.pass{background:var(--highlight);color:#17150f;border-color:transparent;padding-block:5px}
.badge.fail,.badge.error{text-decoration:underline wavy 2px var(--pencil);text-underline-offset:.2em;text-decoration-skip-ink:none}
.badge.warn{text-decoration:underline dotted 2px var(--pencil);text-underline-offset:.2em;text-decoration-skip-ink:none}
.verdict-item code{background:var(--panel)}
blockquote{margin:16px 0 0;padding:8px 0 8px 16px;border-inline-start:3px solid var(--line);color:var(--body);max-width:52ch}
ul{margin:12px 0 0;padding-left:1.35em;color:var(--body)}
ul>li{margin:8px 0;max-width:52ch}
ul>li>strong:first-child{color:var(--ink);font-weight:600}
ul.findings{list-style:none;padding:0;margin:8px 0 0}
ul.findings>li.finding{margin:0;padding:16px 0;border-top:1px solid var(--line);max-width:none}
ul.findings>li.finding:first-child{border-top:0;padding-top:4px}
.finding-head{color:var(--body);max-width:54ch}
.finding-head>strong:first-child{color:var(--ink);font:600 1.0625rem/1.35 var(--sign);letter-spacing:-.01em}
.finding-details{list-style:none;margin:10px 0 0;padding:2px 0 2px 14px;border-inline-start:2px solid var(--line)}
.finding-details>li{margin:6px 0;max-width:52ch;color:var(--body)}
.finding-details>li:first-child{margin-top:0}
.finding-details>li:last-child{margin-bottom:0}
.detail-k{font:600 .9375rem/1.4 var(--sign);color:var(--ink)}
.table-wrap{overflow-x:auto;max-inline-size:100%;margin-top:14px;border:1px solid var(--line);border-radius:10px;background:var(--panel)}
.table-wrap:focus-visible{outline:3px solid var(--ink);outline-offset:2px}
table{border-collapse:separate;border-spacing:0;width:100%;font-size:.9375rem;line-height:1.48;color:var(--ink);overflow-wrap:normal}
table:not(.compact){min-width:40rem}
thead th{text-align:start;font:600 .9375rem/1.35 var(--sign);padding:10px 14px;background:var(--stage);color:var(--ink);border-bottom:1px solid var(--line);white-space:nowrap}
tbody td{text-align:start;padding:10px 14px;border-bottom:1px solid var(--line);vertical-align:baseline;color:var(--ink)}
table:not(.compact) tbody td:first-child{min-width:12rem;max-width:26rem}
table:not(.compact) tbody td:nth-child(2){max-width:22rem}
tbody tr:last-child td{border-bottom:0}
td.num{font-family:var(--mono);font-size:.9em;white-space:nowrap;font-variant-numeric:lining-nums tabular-nums}
table.compact td.num,table.compact thead th:last-child{text-align:end}
td.colors{white-space:nowrap}
td.colors code{font-size:.92em;font-variant-numeric:lining-nums tabular-nums}
@media (max-width:600px){
  .meta-row{grid-template-columns:minmax(0,1fr);gap:2px}
  .verdict-item{grid-template-columns:minmax(0,1fr);padding:12px 14px}
  .top,.foot{padding:12px 14px}
}
@media (prefers-contrast:more){
  :root{--soft:var(--ink);--body:var(--ink);--mark:var(--ink);--line:var(--ink)}
}
@media (forced-colors:active){
  .panel,.table-wrap,.verdict-item,.badge,code{border:1px solid CanvasText}
  blockquote,.finding-details{border-inline-start-color:CanvasText}
}
@media print{
  html,body{background:#fff;color:#000}
  .panel{background:#fff;border:1px solid #ccc;break-inside:avoid}
  .table-wrap{overflow:visible}
}`;

/** Wraps report body HTML in the self-contained page shell; `extraCss` is appended to the base styles. */
export function htmlDocument(title: string, bodyHtml: string, extraCss = ""): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)}</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'%3E%3Crect width='40' height='40' rx='8' fill='%23111113'/%3E%3Cpath d='M5 9h5v22H5zm8 0h5v22h-5zm7 1 5-2 9 21-5 2z' fill='white'/%3E%3C/svg%3E">
<style>${REPORT_CSS}${extraCss}</style>
</head>
<body>
<div class="shell">
<header class="top">
  <span class="brand"><svg width="26" height="24" viewBox="0 0 34 32" aria-hidden="true" fill="currentColor"><path d="M0 4h6v24H0zm9 0h6v24H9zm8 1 5.6-2 9 23-5.6 2z"/></svg>Readability Lab</span>
  <span class="top-tag">Local report</span>
</header>
<main class="report">
${bodyHtml}
</main>
<footer class="foot">
  <span>Readability Lab</span>
  <span>Self-contained report · No external requests</span>
</footer>
</div>
</body>
</html>`;
}
