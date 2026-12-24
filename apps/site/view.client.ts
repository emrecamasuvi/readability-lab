import {
  decodeReportShare,
  encodeReportShare,
  ShareDecodeError,
  type ShareAaaRow,
  type ShareFinding,
  type ShareSummaryV1,
} from "../../packages/core/src/share.js";
import { plural } from "../../packages/core/src/labels.js";
import type { Report } from "../../packages/core/src/schemas/report.js";

const ALLOWED_ATTRS = new Set([
  "id",
  "class",
  "href",
  "rel",
  "role",
  "tabindex",
  "aria-label",
  "aria-labelledby",
  "aria-hidden",
  "aria-busy",
  "aria-live",
  "data-label",
  "data-state",
  "data-rl-ignore",
  "scope",
  "type",
  "accept",
  "for",
  "checked",
  "title",
]);
const CLAIM_RE = /^C-[A-Z0-9]+-\d{3}$/;
const COLOR_RE = /^#[0-9a-f]{3,8}$|^rgba?\([\d.,\s%/]+\)$/i;
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

type Child = Node | string | number | null | undefined | false;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | boolean | null | undefined> | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (!ALLOWED_ATTRS.has(k) || v === undefined || v === null || v === false) continue;
      el.setAttribute(k, v === true ? "" : String(v));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.append(typeof child === "string" || typeof child === "number" ? document.createTextNode(String(child)) : child);
  }
  return el;
}

function safeHttpUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function swatch(color: string): HTMLElement | null {
  if (!COLOR_RE.test(color)) return null;
  const sp = h("span", { class: "swatch", "aria-hidden": "true" });
  sp.style.setProperty("--c", color);
  return sp;
}

function verdictText(s: ShareSummaryV1): { label: string; cls: string; detail: string } {
  const { st, f, r, exc, exp } = s.vd;
  if (st === "error") return { label: "ERROR", cls: "badge error", detail: "The page could not be inspected as requested; policy gate not evaluated." };
  if (st === "fail") return { label: "FAIL", cls: "badge fail", detail: `${f} failing, ${plural(r, "warning")}${exc ? `, ${exc} excepted` : ""}${exp ? `, ${plural(exp, "expired exception")}` : ""}.` };
  if (st === "warn") return { label: "WARN", cls: "badge warn", detail: `${f} failing, ${plural(r, "warning")}${exc ? `, ${exc} excepted` : ""}${exp ? `, ${plural(exp, "expired exception")}` : ""}.` };
  if (st === "pass") return { label: "PASS", cls: "badge pass", detail: `0 failing, ${plural(r, "warning")}${exc ? `, ${exc} excepted` : ""}.` };
  return { label: "INSPECT", cls: "badge ungated", detail: `${plural(f, "accessibility failure")}, ${r} ${r === 1 ? "needs" : "need"} review — policy gate not evaluated.` };
}

function renderClaimLinks(ids?: string[]): HTMLElement | null {
  const valid = (ids ?? []).filter((id) => CLAIM_RE.test(id));
  if (!valid.length) return null;
  const wrap = h("p", { class: "claims" }, "Evidence: ");
  valid.forEach((id, idx) => {
    if (idx > 0) wrap.append(document.createTextNode(", "));
    wrap.append(h("a", { href: `../evidence/#${id}` }, id));
  });
  return wrap;
}

function renderFindingCard(f: ShareFinding, headingTag: "h3" | "h4" = "h4"): HTMLElement {
  const metaParts = [`rule ${f.r}`];
  if (f.g) metaParts.push(`WCAG ${f.g}`);
  if (f.c) metaParts.push(`scenario ${f.c}`);
  const art = h(
    "article",
    { class: "finding" },
    h("p", { class: "meta" }, metaParts.join(" · ")),
    h(headingTag, null, f.t),
  );
  if (f.x) art.append(h("p", { class: "excerpt" }, "Text: ", h("code", null, f.x)));
  if (f.e) art.append(h("p", { class: "selector" }, "Region: ", h("code", null, f.e)));
  if (f.w) art.append(h("p", null, f.w));
  if (f.s) art.append(h("p", null, h("strong", null, "Suggested action: "), f.s));
  if (f.ex) art.append(h("p", null, h("strong", null, "Accepted exception: "), f.ex));
  const cl = renderClaimLinks(f.i);
  if (cl) art.append(cl);
  return art;
}

function renderAaaTable(rows: ShareAaaRow[]): HTMLElement {
  const totalEl = rows.reduce((sum, r) => sum + r.n, 0);
  const capId = "aaa-caption";
  const hasText = rows.some((r) => !!r.x);
  const tbody = h("tbody");
  for (const row of rows) {
    const colorCell = h(hasText ? "td" : "th", hasText ? { "data-label": "Colours" } : { scope: "row", "data-label": "Colours" });
    const s1 = swatch(row.fg);
    const s2 = swatch(row.bg);
    if (s1) colorCell.append(s1);
    colorCell.append(h("code", null, row.fg), document.createTextNode(" on "));
    if (s2) colorCell.append(s2);
    colorCell.append(h("code", null, row.bg));

    tbody.append(
      h(
        "tr",
        null,
        hasText ? h("th", { scope: "row", "data-label": "Text" }, row.x ? h("code", null, row.x) : "—") : null,
        colorCell,
        h("td", { class: "num", "data-label": "Ratio" }, row.r),
        h("td", { class: "num", "data-label": "Target" }, row.tgt),
        h("td", { class: "num", "data-label": "Elements" }, String(row.n)),
        h("td", { "data-label": "Selector" }, row.e ? h("code", null, row.e) : "—"),
      ),
    );
  }
  const table = h(
    "table",
    null,
    h("caption", { id: capId }, `Enhanced contrast targets (${plural(rows.length, "colour pair")}, ${plural(totalEl, "element")})`),
    h(
      "thead",
      null,
      h(
        "tr",
        null,
        hasText ? h("th", { scope: "col" }, "Text") : null,
        h("th", { scope: "col" }, "Colours"),
        h("th", { scope: "col" }, "Ratio"),
        h("th", { scope: "col" }, "Target"),
        h("th", { scope: "col" }, "Elements"),
        h("th", { scope: "col" }, "Selector"),
      ),
    ),
    tbody,
  );
  return h("div", { class: "table-wrap", role: "region", tabindex: "0", "aria-labelledby": capId }, table);
}

function isReportJson(raw: unknown): raw is Report {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const r = raw as Record<string, unknown>;
  return (
    r.format === "readability-lab/report" &&
    r.formatVersion === 1 &&
    !!r.target &&
    !!r.environment &&
    Array.isArray(r.scenarios) &&
    Array.isArray(r.observations) &&
    Array.isArray(r.findings)
  );
}

function renderEmptyPanel(main: HTMLElement, heading = "Open a report.json locally"): HTMLElement {
  const panel = h("section", { class: "panel", "aria-labelledby": "empty-title" });
  panel.append(
    h("div", { class: "index" }, h("span", null, "Local viewer")),
    h("h2", { id: "empty-title" }, heading),
    h(
      "p",
      null,
      "Drop a report.json saved by rlab below, or choose one from disk, to view its summary. The file is read locally in your browser and never uploaded.",
    ),
  );

  const errBox = h("p", { class: "upload-error", role: "alert" });

  const fileId = "report-file-input";
  const fileInput = h("input", { id: fileId, type: "file", accept: ".json,application/json", class: "file-input" }) as HTMLInputElement;
  const dropZone = h(
    "div",
    { class: "dropzone" },
    h("label", { for: fileId, class: "pill primary" }, "Choose report.json"),
    fileInput,
    h("p", { class: "drop-hint" }, "Or drag and drop a report.json file here (up to 5 MB)."),
  );

  async function handleFile(file: File | null | undefined) {
    errBox.textContent = "";
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      errBox.textContent = "This file is larger than 5 MB and was not read.";
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      errBox.textContent = "Could not parse that file as JSON.";
      return;
    }
    if (!isReportJson(parsed)) {
      errBox.textContent = "That file is not a Readability Lab v1 report.json.";
      return;
    }
    try {
      // Round-trip through the share codec in memory so a local file gets the same validation and
      // size limits as a link, but never write it to the address bar: no long URL to copy by mistake.
      const summary = await decodeReportShare(await encodeReportShare(parsed, { privacy: false }));
      renderSeq++;
      if (location.hash) history.replaceState(null, "", location.pathname + location.search);
      renderSummary(main, summary, true, "file");
    } catch (e) {
      if (e instanceof ShareDecodeError) errBox.textContent = e.message;
      else if (e instanceof TypeError) errBox.textContent = "That report.json has invalid or incomplete fields.";
      else errBox.textContent = "Could not read that report in this browser.";
    }
  }

  fileInput.addEventListener("change", () => void handleFile(fileInput.files?.[0]));
  dropZone.addEventListener("dragover", (ev) => {
    ev.preventDefault();
    dropZone.classList.add("over");
  });
  dropZone.addEventListener("dragleave", () => dropZone.classList.remove("over"));
  dropZone.addEventListener("drop", (ev) => {
    ev.preventDefault();
    dropZone.classList.remove("over");
    void handleFile(ev.dataTransfer?.files?.[0]);
  });

  panel.append(dropZone, errBox);
  return panel;
}

function errorMessageFor(err: unknown): string {
  if (err instanceof ShareDecodeError) {
    switch (err.code) {
      case "prefix":
        return "This link does not contain a Readability Lab v1 share summary.";
      case "version":
        return "This link was created by a newer version of Readability Lab that this viewer does not support yet.";
      case "base64":
      case "inflate":
        return "This link looks cut off or damaged and could not be decoded.";
      case "too-large":
        return "This link exceeds the viewer's size limit and was rejected for safety.";
      case "unsupported":
        return "Your browser does not support deflate-raw decompression. Update your browser or open the local report.html instead.";
      default:
        return "The summary inside this link has an invalid structure and could not be displayed.";
    }
  }
  return "Could not decode this share link.";
}

interface SheetRow {
  code: string;
  name: string;
  note: string;
  mark: string;
  cls: string;
  markLabel: string;
}

function buildExamSheet(s: ShareSummaryV1): SheetRow[] {
  const passTrunc = !!s.fl.trunc?.includes("p");
  const hasPass = (rule: string) => !!s.p?.some(([r]) => r === rule);
  const hasFail = (rule: string) => s.a.some((f) => f.r === rule && f.k === "F");
  const hasReview = (rule: string) => s.a.some((f) => f.r === rule && f.k === "R");
  const hasAdv = (rule: string) => !!s.h?.some((f) => f.r === rule);
  const unrun = (fallback = "Not run"): Pick<SheetRow, "mark" | "cls" | "markLabel" | "note"> =>
    passTrunc
      ? { mark: "·", cls: "mark mute", markLabel: "Omitted", note: "Summary shortened" }
      : { mark: "—", cls: "mark mute", markLabel: "Not run", note: fallback };

  const rows: SheetRow[] = [];

  // 1.4.3 Contrast
  if (s.vd.st === "error") {
    rows.push({ code: "1.4.3", name: "Text contrast (AA)", ...unrun("Inspection incomplete") });
  } else if (hasFail("contrast-aa")) {
    rows.push({ code: "1.4.3", name: "Text contrast (AA)", note: "Below AA minimum on measured text", mark: "F", cls: "mark fail", markLabel: "Failed" });
  } else if (hasReview("contrast-aa")) {
    const note = hasPass("contrast-aa") ? "Measured pairs pass AA · manual check needed" : "Manual contrast check needed";
    rows.push({ code: "1.4.3", name: "Text contrast (AA)", note, mark: "R", cls: "mark rev", markLabel: "Needs review" });
  } else if (hasPass("contrast-aa")) {
    rows.push({ code: "1.4.3", name: "Text contrast (AA)", note: s.m.minC !== null ? `Min ${s.m.minC.toFixed(2)}:1 across measured pairs` : "Measured pairs meet AA", mark: "P", cls: "mark pass", markLabel: "Passed" });
  } else {
    rows.push({ code: "1.4.3", name: "Text contrast (AA)", ...unrun("Not measured") });
  }

  // 1.4.12 Text spacing
  if (hasFail("text-spacing")) {
    rows.push({ code: "1.4.12", name: "Text spacing", note: "Text clipped under spacing overrides", mark: "F", cls: "mark fail", markLabel: "Failed" });
  } else if (hasReview("text-spacing")) {
    rows.push({ code: "1.4.12", name: "Text spacing", note: "Needs review under spacing overrides", mark: "R", cls: "mark rev", markLabel: "Needs review" });
  } else if (hasPass("text-spacing")) {
    rows.push({ code: "1.4.12", name: "Text spacing", note: "No content loss detected", mark: "P", cls: "mark pass", markLabel: "Passed" });
  } else {
    rows.push({ code: "1.4.12", name: "Text spacing", ...unrun() });
  }

  // 1.4.10 Reflow 320px
  if (hasFail("reflow")) {
    rows.push({ code: "1.4.10", name: "Reflow at 320 px", note: "Forces horizontal scrolling", mark: "F", cls: "mark fail", markLabel: "Failed" });
  } else if (hasReview("reflow")) {
    rows.push({ code: "1.4.10", name: "Reflow at 320 px", note: "Needs review at 320 px", mark: "R", cls: "mark rev", markLabel: "Needs review" });
  } else if (hasPass("reflow")) {
    rows.push({ code: "1.4.10", name: "Reflow at 320 px", note: "No content loss or horizontal scroll", mark: "P", cls: "mark pass", markLabel: "Passed" });
  } else {
    rows.push({ code: "1.4.10", name: "Reflow at 320 px", ...unrun() });
  }

  // 1.4.4 200% zoom
  if (hasFail("zoom-200")) {
    rows.push({ code: "1.4.4", name: "200% page zoom", note: "Content loss detected (approx)", mark: "F", cls: "mark fail", markLabel: "Failed" });
  } else if (hasReview("zoom-200")) {
    rows.push({ code: "1.4.4", name: "200% page zoom", note: "Needs manual zoom check", mark: "R", cls: "mark rev", markLabel: "Needs review" });
  } else if (hasPass("zoom-200")) {
    rows.push({ code: "1.4.4", name: "200% page zoom", note: "No loss detected (approx)", mark: "P*", cls: "mark approx", markLabel: "Passed (approximation)" });
  } else {
    rows.push({ code: "1.4.4", name: "200% page zoom", ...unrun() });
  }

  // Line length
  if (s.m.cpl === null) {
    rows.push({ code: "CPL", name: "Line length", ...unrun("Not measured") });
  } else if (hasReview("cpl-range")) {
    rows.push({ code: "CPL", name: "Line length", note: `${s.m.cpl} ch median · mixed layout`, mark: "R", cls: "mark rev", markLabel: "Needs review" });
  } else if (hasAdv("cpl-range")) {
    rows.push({ code: "CPL", name: "Line length", note: `${s.m.cpl} ch median · outside 50–75 starting range`, mark: "~", cls: "mark adv", markLabel: "Advisory" });
  } else {
    rows.push({ code: "CPL", name: "Line length", note: `${s.m.cpl} ch median · within starting range`, mark: "P", cls: "mark pass", markLabel: "Within starting range" });
  }

  // Body typography
  if (s.m.fpx === null && s.m.lh === null) {
    rows.push({ code: "TYPE", name: "Body size & leading", ...unrun("Not measured") });
  } else if (hasAdv("font-size-range") || hasAdv("line-height-range")) {
    rows.push({ code: "TYPE", name: "Body size & leading", note: `${s.m.fpx ?? "?"} px · ${s.m.lh ?? "?"} leading · optional polish`, mark: "~", cls: "mark adv", markLabel: "Advisory" });
  } else {
    rows.push({ code: "TYPE", name: "Body size & leading", note: `${s.m.fpx ?? "?"} px · ${s.m.lh ?? "?"} leading`, mark: "P", cls: "mark pass", markLabel: "Within starting range" });
  }

  // Optional 1.4.6 AAA contrast
  if (s.aaa?.length) {
    rows.push({ code: "1.4.6", name: "Enhanced contrast (AAA)", note: `${plural(s.aaa.length, "pair")} below AAA · all pass AA`, mark: "~", cls: "mark adv", markLabel: "Advisory" });
  } else if (s.m.minC !== null && s.m.minC >= 7 && !hasFail("contrast-aa")) {
    rows.push({ code: "1.4.6", name: "Enhanced contrast (AAA)", note: `Min ${s.m.minC.toFixed(2)}:1 meets 7:1`, mark: "P", cls: "mark pass", markLabel: "Meets AAA" });
  }

  return rows;
}

function renderExamSheet(s: ShareSummaryV1): HTMLElement {
  const rows = buildExamSheet(s);
  const capId = "sheet-caption";
  const tbody = h("tbody");
  for (const row of rows) {
    tbody.append(
      h(
        "tr",
        null,
        h("td", { class: "num code-col" }, h("code", null, row.code)),
        h("th", { scope: "row" }, row.name),
        h("td", null, row.note),
        h("td", { class: "num mark-col" }, h("span", { class: row.cls, title: row.markLabel }, row.mark)),
      ),
    );
  }
  const table = h(
    "table",
    { class: "sheet-table" },
    h("caption", { id: capId }, "Examination sheet — check-by-check marks (not a composite score)"),
    h(
      "thead",
      null,
      h(
        "tr",
        null,
        h("th", { scope: "col" }, "Code"),
        h("th", { scope: "col" }, "Check"),
        h("th", { scope: "col" }, "Notes"),
        h("th", { scope: "col" }, "Mark"),
      ),
    ),
    tbody,
  );
  return h(
    "div",
    { class: "sheet" },
    h("div", { class: "table-wrap", role: "region", tabindex: "0", "aria-labelledby": capId }, table),
    h("p", { class: "sheet-legend" }, "Marks: P passed · P* passed (approx) · R human review · ~ optional advisory · F failed · — not run"),
  );
}

function renderSummary(main: HTMLElement, s: ShareSummaryV1, focusHeading: boolean, source: "link" | "file" = "link"): void {
  main.replaceChildren();
  const kind = source === "file" ? "Report" : "Shared report";
  const titleText = s.tg.ti ? `${s.tg.ti} · ${kind} · Readability Lab` : `${kind} · Readability Lab`;
  document.title = titleText;

  // 1. Header panel
  const v = verdictText(s);
  const h1 = h("h1", { tabindex: "-1" }, `${kind} `, h("span", null, "summary."));
  const targetLine = h("p", { class: "target-line" }, h("strong", null, "Target: "));
  const httpHref = safeHttpUrl(s.tg.u);
  if (httpHref) {
    targetLine.append(h("a", { href: httpHref, rel: "noopener noreferrer nofollow" }, httpHref));
  } else {
    targetLine.append(h("code", null, s.tg.u));
  }
  if (s.tg.ti) targetLine.append(document.createTextNode(` — ${s.tg.ti}`));

  const browserStr = [s.en.b ?? "browser", s.en.bv].filter(Boolean).join(" ");
  const regionLine = h(
    "p",
    { class: "meta" },
    "Reading region: ",
    h("code", null, s.tg.rs ?? "(whole document)"),
    ` (${s.tg.rm}) · ${browserStr} · ${s.en.vw}×${s.en.vh} @${s.en.dpr}x · ${s.en.cs} mode · registry ${s.rv}`,
  );

  const header = h(
    "header",
    { class: "panel" },
    h("a", { href: "../", class: "back-link" }, "← Readability Lab"),
    h1,
    h("div", { class: "verdict-row" }, h("span", { class: v.cls }, v.label), h("p", null, v.detail)),
    targetLine,
    regionLine,
    h(
      "p",
      { class: "note" },
      source === "file"
        ? "Read from your local report.json; nothing was uploaded. Automated checks describe only what was tested, not complete accessibility conformance."
        : "Unsigned summary: this page displays whatever the link's creator encoded in the URL; it is not verified by Readability Lab. Automated checks describe only what was tested, not complete accessibility conformance.",
    ),
  );
  main.append(header);

  // Operational errors panel (if any)
  if (s.err?.length) {
    const errPanel = h(
      "section",
      { class: "panel review", "aria-labelledby": "incomplete-h" },
      h("div", { class: "index" }, h("span", null, "Inspection incomplete")),
      h("h2", { id: "incomplete-h" }, "Errors recorded"),
      h("ul", null, ...s.err.map((e) => h("li", null, e))),
    );
    main.append(errPanel);
  }

  // 2. Measurements panel
  // Units sit in a muted, smaller span (as on the home page); ratios keep their ":1" inline.
  const withUnit = (n: number | null, unit: string): Child[] => (n !== null ? [`${n} `, h("span", { class: "unit" }, unit)] : ["unknown"]);
  const cplSub = s.m.cp10 !== undefined && s.m.cp90 !== undefined ? `p10–p90: ${s.m.cp10}–${s.m.cp90}${s.m.lines ? ` (${s.m.lines} lines)` : ""}` : "";
  const stats = h(
    "dl",
    { class: "stats", "data-rl-ignore": "true" },
    h("div", { class: "stat" }, h("dt", null, "Median line length"), h("dd", null, ...withUnit(s.m.cpl, "ch"), cplSub ? h("span", { class: "sub" }, cplSub) : null)),
    h("div", { class: "stat" }, h("dt", null, "Body text size"), h("dd", null, ...withUnit(s.m.fpx, "px"))),
    h("div", { class: "stat" }, h("dt", null, "Line height"), h("dd", null, s.m.lh !== null ? String(s.m.lh) : "unknown")),
    h("div", { class: "stat" }, h("dt", null, "Min verified contrast"), h("dd", null, s.m.minC !== null ? `${s.m.minC.toFixed(2)}:1` : "unknown")),
    h("div", { class: "stat" }, h("dt", null, "Scenarios completed"), h("dd", null, `${s.sc[0]} of ${s.sc[1]}`)),
    h("div", { class: "stat" }, h("dt", null, "Created"), h("dd", null, s.d.slice(0, 10))),
  );
  main.append(
    h(
      "section",
      { class: "panel", "aria-labelledby": "measured-h" },
      h("div", { class: "index" }, h("span", null, "Measured")),
      h("h2", { id: "measured-h" }, "Examination ", h("span", null, "sheet.")),
      renderExamSheet(s),
      stats,
    ),
  );

  // 3. Actionable findings panel (F and R)
  const fails = s.a.filter((f) => f.k === "F");
  const reviews = s.a.filter((f) => f.k === "R");
  const totalAction = (s.n.F ?? 0) + (s.n.R ?? 0);
  if (s.a.length || totalAction > 0) {
    const sec = h(
      "section",
      { class: "panel research", "aria-labelledby": "action-h" },
      h("div", { class: "index" }, h("span", null, "Findings to act on")),
      h("h2", { id: "action-h" }, "Items needing ", h("span", null, "attention.")),
    );
    if (s.a.length < totalAction) {
      sec.append(h("p", { class: "meta" }, `Showing ${s.a.length} of ${totalAction} actionable findings (link was shortened to fit URL limits).`));
    }
    if (fails.length) {
      sec.append(h("h3", { class: "group-h" }, `Accessibility failures (${s.n.F ?? fails.length})`));
      for (const f of fails) sec.append(renderFindingCard(f));
    }
    if (reviews.length) {
      sec.append(h("h3", { class: "group-h" }, `Needs review (${s.n.R ?? reviews.length})`));
      for (const f of reviews) sec.append(renderFindingCard(f));
    }
    main.append(sec);
  }

  // 4. Advisory and AAA targets panel
  if (s.aaa?.length || s.h?.length) {
    const advPanel = h(
      "section",
      { class: "panel review", "aria-labelledby": "adv-h" },
      h("div", { class: "index" }, h("span", null, "Advisory and AAA targets")),
      h("h2", { id: "adv-h" }, "Optional ", h("span", null, "improvements.")),
    );
    if (s.aaa?.length) {
      advPanel.append(
        h("p", null, "All listed colour pairs pass WCAG 1.4.3 AA. They fall below WCAG 1.4.6 AAA or the configured contrast target (not an AA failure)."),
        renderAaaTable(s.aaa),
      );
    }
    if (s.h?.length) {
      const det = h(
        "details",
        null,
        h("summary", null, `Other advisory items (${s.h.length})`),
        ...s.h.map((f) => renderFindingCard(f, "h3")),
      );
      advPanel.append(det);
    }
    main.append(advPanel);
  }

  // 5. Passed checks, coverage limits, uncertainty
  if (s.p?.length || s.np?.length || s.u?.length) {
    const covPanel = h(
      "section",
      { class: "panel", "aria-labelledby": "cov-h" },
      h("div", { class: "index" }, h("span", null, "Coverage and limits")),
      h("h2", { id: "cov-h" }, "Passed checks ", h("span", null, "and scope.")),
    );
    if (s.p?.length) {
      covPanel.append(
        h("h3", { class: "group-h" }, `Passed checks (${s.n.P0 ?? s.p.length})`),
        h("ul", null, ...s.p.map(([rule, title, sc]) => h("li", null, h("strong", null, title), ` — rule ${rule}${sc ? `, scenario ${sc}` : ""}`))),
      );
    }
    if (s.u?.length) {
      covPanel.append(
        h("h3", { class: "group-h" }, "Uncertainty"),
        h("ul", null, ...s.u.map((u) => h("li", null, u))),
      );
    }
    if (s.np?.length) {
      covPanel.append(
        h(
          "details",
          null,
          h("summary", null, `Not performed (${s.np.length})`),
          h("ul", null, ...s.np.map((item) => h("li", null, item))),
        ),
      );
    }
    main.append(covPanel);
  }

  // 6. Privacy and local-decoding footer
  const flags: string[] = [];
  if (s.fl.priv) flags.push("Text samples and page title removed");
  if (s.fl.red?.includes("file")) flags.push("Local path reduced to file name");
  if (s.fl.red?.includes("query")) flags.push("URL query string removed");
  if (s.fl.red?.includes("auth")) flags.push("URL credentials removed");
  if (s.fl.trunc?.length) flags.push("Summary shortened to fit URL limits");

  const footPanel = h(
    "footer",
    { class: "panel" },
    flags.length ? h("p", { class: "meta" }, `Privacy & scope: ${flags.join(" · ")}.`) : null,
    h(
      "p",
      null,
      "This summary was decoded locally in your browser. The # fragment of this link is never sent to a server.",
    ),
    h(
      "p",
      { class: "meta" },
      `Generated with ${s.en.tool} ${s.en.tv} · `,
      h("a", { href: "../evidence/" }, `Evidence registry ${s.rv}`),
      " · ",
      h("a", { href: "../" }, "Readability Lab"),
    ),
  );
  main.append(footPanel);

  main.setAttribute("data-state", "rendered");
  if (focusHeading) h1.focus();
}

let renderSeq = 0;

async function renderFromHash(main: HTMLElement, focusHeading = false): Promise<void> {
  const token = ++renderSeq;
  const hash = location.hash;
  if (!hash || hash === "#") {
    document.title = "Report viewer · Readability Lab";
    main.replaceChildren(
      h(
        "header",
        { class: "panel" },
        h("a", { href: "../", class: "back-link" }, "← Readability Lab"),
        h("h1", null, "Report ", h("span", null, "viewer.")),
        h(
          "p",
          null,
          "Open a report.json from rlab to read its summary here. Everything runs in your browser; nothing is uploaded. For the full report, open the report.html that rlab wrote next to it.",
        ),
      ),
      renderEmptyPanel(main),
    );
    main.setAttribute("data-state", "empty");
    return;
  }

  main.replaceChildren(
    h(
      "section",
      { class: "panel", "aria-busy": "true" },
      h("h1", null, "Decoding summary…"),
      h("p", null, "Reading the compressed report summary from the URL fragment locally in your browser."),
    ),
  );
  main.setAttribute("data-state", "decoding");

  try {
    const summary = await decodeReportShare(hash);
    if (token !== renderSeq) return;
    renderSummary(main, summary, focusHeading);
  } catch (err) {
    if (token !== renderSeq) return;
    document.title = "Invalid share link · Readability Lab";
    main.replaceChildren(
      h(
        "header",
        { class: "panel review" },
        h("a", { href: "../", class: "back-link" }, "← Readability Lab"),
        h("h1", null, "Could not open ", h("span", null, "summary.")),
        h("p", { role: "alert" }, errorMessageFor(err)),
      ),
      renderEmptyPanel(main, "Open a local report.json instead"),
    );
    main.setAttribute("data-state", "error");
  }
}

const root = document.querySelector<HTMLElement>("main.report");
if (root) {
  // Activate all self-hosted subsets upfront so opening a local extended-Latin report never triggers a post-load fetch.
  if (document.fonts?.load) {
    const sampleChars = "Aağüş";
    void Promise.allSettled([
      document.fonts.load('400 1em "Atkinson Hyperlegible Next Variable"', sampleChars),
      document.fonts.load('italic 400 1em "Atkinson Hyperlegible Next Variable"', sampleChars),
      document.fonts.load('400 1em "Literata Variable"', sampleChars),
      document.fonts.load('italic 400 1em "Literata Variable"', sampleChars),
    ]);
  }
  void renderFromHash(root, false);
  addEventListener("hashchange", () => void renderFromHash(root, true));
}
