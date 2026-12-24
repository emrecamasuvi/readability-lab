// Client for /read/. The text lives only in the textarea and the rendered article: it is never stored,
// sent, put in the URL or title, or kept in history state, and leaving the page wipes both.
import { plural } from "../../packages/core/src/labels.js";
import { measureLines, scriptTally, type Line } from "../../packages/inspector/src/lines.js";
import {
  detectFormat,
  InputTooLargeError,
  MAX_INPUT_BYTES,
  parseDocument,
  pickClipboardContent,
  utf8ByteLength,
  type FormatChoice,
  type ParsedDocument,
} from "./read-parse.js";
import { renderDocument } from "./read-render.js";
import { SAMPLE_MARKDOWN } from "./read-sample.js";

/* ---------- DOM helper ---------- */

const ALLOWED_ATTRS = new Set([
  "id",
  "class",
  "href",
  "role",
  "tabindex",
  "dir",
  "type",
  "accept",
  "for",
  "hidden",
  "min",
  "max",
  "step",
  "rows",
  "autocomplete",
  "autocapitalize",
  "spellcheck",
  "aria-label",
  "aria-labelledby",
  "aria-describedby",
  "aria-expanded",
  "aria-controls",
  "aria-pressed",
]);

type Child = Node | string | null | undefined | false;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | boolean | null | undefined> | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (!ALLOWED_ATTRS.has(k) || v === undefined || v === null || v === false) continue;
    el.setAttribute(k, v === true ? "" : v);
  }
  for (const child of children) if (child) el.append(typeof child === "string" ? document.createTextNode(child) : child);
  return el;
}

function button(label: string, onClick: () => void, attrs: Record<string, string | boolean> = {}): HTMLButtonElement {
  const el = h("button", { type: "button", class: "pill", ...attrs }, label);
  el.addEventListener("click", onClick);
  return el;
}

interface ToggleGroup<T extends string> {
  el: HTMLElement;
  buttons: Record<T, HTMLButtonElement>;
  set(value: T | null): void;
}

/** A labelled row of buttons where at most one is pressed. */
function toggleGroup<T extends string>(id: string, label: string, options: readonly (readonly [T, string])[], onPick: (value: T) => void): ToggleGroup<T> {
  const buttons = {} as Record<T, HTMLButtonElement>;
  for (const [value, text] of options) buttons[value] = button(text, () => onPick(value), { "aria-pressed": "false" });
  const all = options.map(([value]) => buttons[value]);
  return {
    el: h("div", { class: "field", role: "group", "aria-labelledby": id }, h("span", { class: "field-label", id }, label), h("div", { class: "seg" }, ...all)),
    buttons,
    set(value) {
      for (const [v] of options) buttons[v].setAttribute("aria-pressed", String(v === value));
    },
  };
}

/* ---------- Typography settings ---------- */

// Mirrors PRESETS and FONT_STACKS in packages/core/src/presentation.ts, whose schema library is too heavy for this page.
const PRESETS = {
  balanced: { size: 18, cpl: 65, lineHeight: 1.5, gap: 0.75 },
  "larger-text": { size: 20, cpl: 60, lineHeight: 1.6, gap: 0.75 },
  compact: { size: 16, cpl: 70, lineHeight: 1.4, gap: 0.5 },
} as const;
type PresetId = keyof typeof PRESETS;

const FONTS = {
  atkinson: '"Atkinson Hyperlegible Next Variable", "Atkinson Hyperlegible Next", "Atkinson Fallback", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  literata: '"Literata Variable", Literata, "Literata Fallback", Georgia, Cambria, serif',
  sans: 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Helvetica Neue", Arial, sans-serif',
} as const;
type FontId = keyof typeof FONTS;

interface NumericSettings {
  size: number;
  cpl: number;
  lineHeight: number;
  letter: number;
  word: number;
  gap: number;
}
type NumericKey = keyof NumericSettings;

const NO_SPACING = { letter: 0, word: 0 };
const settings: NumericSettings & { font: FontId } = { ...PRESETS.balanced, ...NO_SPACING, font: "atkinson" };

type Theme = "light dark" | "light" | "dark";

const READING_WPM = 240;
/** Characters of ordinary Latin prose that fit in one CSS `ch` (the width of "0"), before measuring. */
const DEFAULT_CHARS_PER_CH = 1.15;
const SAMPLE_LINES = 60;
const SAMPLE_BLOCKS = 60;

const darkQuery = matchMedia("(prefers-color-scheme: dark)");
const wideQuery = matchMedia("(min-width: 1080px)");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

const root = document.querySelector<HTMLElement>("main#reader-root");
if (root) startReader(root);

function startReader(main: HTMLElement): void {
  /* ---------- Input view ---------- */

  let choice: FormatChoice = "auto";
  /** Formats inferred from a paste, sample or file expire when the input is emptied. */
  let choiceSource: "user" | "paste" | "load" = "user";
  /** Bumped by every wipe so that a file still being read cannot bring old text back. */
  let fileToken = 0;

  const textarea = h("textarea", {
    id: "reader-input",
    rows: "8",
    autocomplete: "off",
    autocapitalize: "off",
    spellcheck: "false",
    "aria-describedby": "reader-detected reader-error",
  });
  const detected = h("p", { class: "hint", id: "reader-detected", role: "status" });
  const errorBox = h("p", { class: "reader-error", id: "reader-error", role: "alert" });
  const fileInput = h("input", { type: "file", accept: ".md,.markdown,.html,.htm,.txt", hidden: true, "aria-label": "Open a file" });
  const formatGroup = toggleGroup<FormatChoice>("reader-format", "Format", [["auto", "Auto"], ["markdown", "Markdown"], ["html", "HTML"]], (value) => {
    choice = value;
    choiceSource = "user";
    syncInput();
  });
  const clearInput = button("Clear", clearAll, { hidden: true });
  const dropzone = h(
    "div",
    { class: "dropzone" },
    h("label", { class: "field-label", for: "reader-input" }, "Paste or drop Markdown or HTML"),
    textarea,
  );
  const editor = h(
    "section",
    { class: "panel reader-editor" },
    h("a", { href: "../", class: "back-link" }, "← Readability Lab"),
    h("div", { class: "index" }, h("span", null, "Ephemeral reader")),
    h("h1", null, "Paste & ", h("span", null, "read.")),
    h("p", { class: "lede" }, "Your text stays in this tab. Reload or close it and it's gone. Load this page, go offline, and it still works."),
    dropzone,
    formatGroup.el,
    detected,
    errorBox,
    h(
      "div",
      { class: "actions" },
      button("Read", () => read(), { class: "pill primary" }),
      button("Try a sample", () => loadText(SAMPLE_MARKDOWN, "markdown")),
      button("Open a file", () => fileInput.click()),
      clearInput,
      fileInput,
    ),
  );

  function setText(el: HTMLElement, text: string): void {
    if (el.textContent !== text) el.textContent = text; // An unchanged live region stays quiet.
  }

  function syncInput(): void {
    const empty = !textarea.value.trim();
    if (empty && choiceSource !== "user") {
      choice = "auto";
      choiceSource = "user";
    }
    formatGroup.set(choice);
    clearInput.hidden = !textarea.value;
    const name = detectFormat(textarea.value) === "html" ? "HTML" : "Markdown";
    setText(
      detected,
      empty ? "" : choiceSource === "paste" ? "Formatted text pasted as HTML to keep its headings and links." : choice === "auto" ? `Detected ${name}.` : "",
    );
    showError("");
  }

  function showError(message: string): void {
    setText(errorBox, message);
    if (main.dataset.state !== "reading") main.dataset.state = message ? "error" : "empty";
  }

  /** Replace the text and open it straight away (sample or file). */
  function loadText(text: string, format: FormatChoice, addHistory = true): void {
    textarea.value = text;
    choice = format;
    choiceSource = "load";
    syncInput();
    read(addHistory);
  }

  async function loadFile(files: FileList | null | undefined): Promise<void> {
    if (!files?.length) return;
    if (files.length > 1) return showError("Open one file at a time.");
    const file = files[0]!;
    if (file.size > MAX_INPUT_BYTES) return showError(new InputTooLargeError(file.size).message);
    const token = ++fileToken;
    let text: string;
    try {
      text = await file.text();
    } catch {
      if (token === fileToken) showError("That file could not be opened.");
      return;
    }
    if (token !== fileToken) return;
    if (text.includes("\0")) return showError("That does not look like a text file. Open a Markdown, HTML or plain text file.");
    loadText(text, /\.html?$/i.test(file.name) ? "html" : /\.(?:md|markdown)$/i.test(file.name) ? "markdown" : "auto");
  }

  textarea.addEventListener("input", syncInput);
  textarea.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) {
      e.preventDefault();
      read();
    }
  });
  textarea.addEventListener("paste", (e) => {
    if (choice !== "auto" || textarea.value.trim() || !e.clipboardData) return;
    const plain = e.clipboardData.getData("text/plain");
    const picked = pickClipboardContent(plain, e.clipboardData.getData("text/html"));
    if (picked.format === "auto") return; // The browser's own paste keeps undo working.
    // Word processors can wrap a short text in megabytes of markup: prefer the plain version then.
    if (plain.trim() && utf8ByteLength(picked.text) > MAX_INPUT_BYTES) return;
    e.preventDefault();
    textarea.value = picked.text;
    choice = picked.format;
    choiceSource = "paste";
    syncInput();
  });
  fileInput.addEventListener("change", () => {
    void loadFile(fileInput.files).finally(() => (fileInput.value = "")); // Allows the same file again.
  });

  // A file dropped anywhere on the input view opens; any other stray drop must not navigate the tab away.
  const isTextDrop = (e: DragEvent) => e.target === textarea && !e.dataTransfer?.types.includes("Files");
  addEventListener("dragover", (e) => {
    if (isTextDrop(e)) return;
    e.preventDefault();
    const accepts = editor.isConnected && !!e.dataTransfer?.types.includes("Files");
    if (e.dataTransfer) e.dataTransfer.dropEffect = accepts ? "copy" : "none";
    dropzone.classList.toggle("over", accepts);
  });
  addEventListener("dragleave", (e) => {
    if (!e.relatedTarget) dropzone.classList.remove("over");
  });
  addEventListener("drop", (e) => {
    dropzone.classList.remove("over");
    if (isTextDrop(e)) return;
    e.preventDefault();
    if (editor.isConnected) void loadFile(e.dataTransfer?.files);
  });

  /* ---------- Reading view ---------- */

  let counts = "";
  let charsPerCh = DEFAULT_CHARS_PER_CH;
  let theme: Theme = "light dark";

  const readout = h("p", { class: "readout-line", id: "reader-readout" });
  const settingsToggle = button("Aa", () => toggleSettings(panel.hidden), {
    class: "pill aa",
    "aria-label": "Aa, reading settings",
    "aria-expanded": "false",
    "aria-controls": "reader-settings",
  });
  const bar = h("div", { class: "reader-bar", role: "group", "aria-label": "Reader" }, button("← Edit", edit), button("Clear", clearAll), readout, settingsToggle);
  const note = h("p", { class: "reader-note", hidden: true });
  const article = h("article", { class: "doc-prose", tabindex: "-1", dir: "auto", "aria-label": "Your text" });

  const presetGroup = toggleGroup<PresetId>("reader-presets", "Preset", [["balanced", "Balanced"], ["larger-text", "Larger Text"], ["compact", "Compact"]], applyPreset);
  const themeGroup = toggleGroup<Theme>("reader-theme", "Theme", [["light dark", "System"], ["light", "Light"], ["dark", "Dark"]], setTheme);
  const fontGroup = toggleGroup<FontId>("reader-font", "Font", [["atkinson", "Atkinson"], ["literata", "Literata"], ["sans", "System UI"]], (font) => {
    settings.font = font;
    applySettings();
    void document.fonts?.ready.then(() => {
      if (article.isConnected) keepPlace(calibrate);
    });
  });

  interface Dial {
    el: HTMLElement;
    sync(): void;
  }

  function dial(key: NumericKey, label: string, [min, max, step]: [number, number, number], show: (v: number) => string, speak: (v: number) => string): Dial {
    const id = `reader-${key}`;
    const input = h("input", { type: "range", id, min: String(min), max: String(max), step: String(step) });
    const output = h("output", { for: id });
    input.addEventListener("input", () => {
      settings[key] = Number(input.value);
      applySettings();
    });
    return {
      el: h("div", { class: "field dial" }, h("label", { class: "field-label", for: id }, label), output, input),
      sync() {
        input.value = String(settings[key]);
        output.textContent = show(settings[key]);
        input.setAttribute("aria-valuetext", speak(settings[key]));
      },
    };
  }

  // Sizes are applied in rem, so the readout includes a larger browser default font size.
  const px = (v: number) => Math.round((v * parseFloat(getComputedStyle(document.documentElement).fontSize)) / 16);
  const em = (v: number) => `${Number(v.toFixed(2))}em`;
  const ems = (v: number) => `${Number(v.toFixed(2))} em`;
  const mainDials = [
    dial("size", "Text size", [14, 28, 1], (v) => `${px(v)}px`, (v) => `${px(v)} pixels`),
    dial("cpl", "Line width", [45, 85, 1], (v) => `${v} ch target`, (v) => `target ${v} characters per line`),
  ];
  const moreDials = [
    dial("lineHeight", "Line height", [1.2, 2, 0.05], (v) => v.toFixed(2), (v) => v.toFixed(2)),
    dial("letter", "Letter spacing", [0, 0.16, 0.02], em, ems),
    dial("word", "Word spacing", [0, 0.24, 0.02], em, ems),
    dial("gap", "Paragraph gap", [0.5, 1.5, 0.05], em, ems),
  ];

  const panel = h(
    "section",
    { class: "reader-settings", id: "reader-settings", "aria-label": "Reading settings", hidden: true },
    presetGroup.el,
    fontGroup.el,
    ...mainDials.map((d) => d.el),
    themeGroup.el,
    h(
      "details",
      null,
      h("summary", null, "More typography"),
      ...moreDials.map((d) => d.el),
      button("Reset typography", () => {
        settings.font = "atkinson";
        applyPreset("balanced");
      }),
    ),
    button("Close settings", () => toggleSettings(false, true)),
  );
  const docArea = h("div", { class: "reader-doc" }, note, article);
  const layout = h("div", { class: "reader-layout" }, panel, docArea);

  function applyPreset(id: PresetId): void {
    Object.assign(settings, PRESETS[id], NO_SPACING);
    applySettings();
  }

  function syncControls(): void {
    for (const d of [...mainDials, ...moreDials]) d.sync();
    fontGroup.set(settings.font);
    const match = (Object.keys(PRESETS) as PresetId[]).find((id) =>
      Object.entries({ ...PRESETS[id], ...NO_SPACING }).every(([k, v]) => settings[k as NumericKey] === v),
    );
    presetGroup.set(match ?? null);
  }

  /* Theme: the page CSS keys off this <meta>, so "light dark" always follows the system. */

  function syncTheme(): void {
    themeGroup.buttons["light dark"].textContent = `System (${darkQuery.matches ? "Dark" : "Light"})`;
    themeGroup.set(theme);
  }

  function setTheme(next: Theme): void {
    theme = next;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (meta) meta.content = next;
    syncTheme();
  }

  darkQuery.addEventListener("change", syncTheme);

  /* Typography: styles go through the CSSOM, which the page's strict style policy allows. */

  function writeStyles(): void {
    const s = docArea.style;
    s.setProperty("--rl-size", `${settings.size / 16}rem`);
    s.setProperty("--rl-lh", String(settings.lineHeight));
    s.setProperty("--rl-ls", `${settings.letter}em`);
    s.setProperty("--rl-ws", `${settings.word}em`);
    s.setProperty("--rl-gap", `${settings.gap}em`);
    s.setProperty("--rl-font", FONTS[settings.font]);
    writeWidth();
  }

  function writeWidth(): void {
    docArea.style.setProperty("--rl-measure", `${(settings.cpl / charsPerCh).toFixed(2)}ch`);
  }

  let measureTimer = 0;

  function applySettings(): void {
    syncControls();
    keepPlace(writeStyles);
    clearTimeout(measureTimer);
    measureTimer = window.setTimeout(() => keepPlace(calibrate), 120);
  }

  /** Bottom edge of whatever is stuck to the top of the viewport. */
  function readingEdge(): number {
    return Math.max(0, (panel.hidden || wideQuery.matches ? bar : panel).getBoundingClientRect().bottom);
  }

  /** Run a layout change without losing the line the reader is on. */
  function keepPlace(change: () => void): void {
    const edge = readingEdge();
    const anchor = scrollY > 0 ? Array.from(article.children).find((c) => c.getBoundingClientRect().bottom > edge) : undefined;
    if (!anchor) return change();
    const before = anchor.getBoundingClientRect();
    const passed = Math.max(0, edge - before.top) / Math.max(1, before.height);
    change();
    const after = anchor.getBoundingClientRect();
    const drift = after.top + passed * after.height - (before.top + passed * before.height);
    if (Math.abs(drift) >= 1) scrollBy({ top: drift, behavior: "instant" });
    lastY = scrollY;
  }

  /** Full rendered lines from the first paragraphs: enough for a stable median, cheap on a 1 MB document. */
  function sampleFullLines(): Line[] {
    let blocks: Element[] = Array.from(article.querySelectorAll(":scope > p"));
    if (!blocks.length) blocks = Array.from(article.querySelectorAll("p, li, dd"));
    if (!blocks.length) blocks = [article];
    const lines: Line[] = [];
    let seen = 0;
    for (const block of blocks) {
      if (seen >= SAMPLE_BLOCKS || lines.length >= SAMPLE_LINES) break;
      if (block !== article && block.querySelector("br")) continue; // Lines ended by hand say nothing about the column.
      seen++;
      lines.push(...measureLines(block, { maxChars: 6000 }).lines.filter((l) => !l.final && !l.mixed));
    }
    return lines;
  }

  function median(values: number[]): number | null {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)]!;
  }

  const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

  /** Column width the reader asked for, in px, and whether the screen or panel leaves less room. */
  function column(): { wanted: number; actual: number; limited: boolean } {
    const wanted = parseFloat(getComputedStyle(article).maxWidth);
    const actual = article.getBoundingClientRect().width;
    return { wanted, actual, limited: actual < wanted - 1 };
  }

  /**
   * `ch` is the width of "0", not of an average character. Set the column from the default ratio, count the
   * characters that really fit, correct the ratio once, then report the median that is on screen.
   */
  function calibrate(): void {
    if (!article.isConnected) return;
    charsPerCh = DEFAULT_CHARS_PER_CH;
    writeWidth();
    const { wanted, actual } = column();
    // The mean, unlike the median, does not jump with where single long words happen to wrap.
    const first = mean(sampleFullLines().map((l) => l.chars));
    // The target describes Latin-like text. CJK characters are about twice as wide, so keep the default column.
    if (first !== null && wanted > 0 && !cjk) {
      const renderedCh = (settings.cpl / DEFAULT_CHARS_PER_CH) * Math.min(1, actual / wanted);
      charsPerCh = Math.min(1.7, Math.max(0.7, first / renderedCh));
      writeWidth();
    }
    const cpl = median(sampleFullLines().map((l) => l.chars));
    const width = cpl === null ? "Too few full lines to measure" : `${cpl} ch/line`;
    setText(readout, `${width}${column().limited ? " (limited by window)" : ""} · ${counts}`);
    syncScrollRegions();
  }

  /** Make wide table/code wrappers keyboard-scrollable regions only when they actually overflow. */
  function syncScrollRegions(scope: HTMLElement = article): void {
    for (const wrap of scope.querySelectorAll<HTMLElement>(".doc-table-wrap, .doc-code-wrap")) {
      const overflows = !wrap.closest("details:not([open])") && wrap.scrollWidth > wrap.clientWidth + 1;
      if (overflows) {
        wrap.setAttribute("role", "region");
        wrap.setAttribute("tabindex", "0");
        const label = wrap.getAttribute("data-region-label");
        if (label) wrap.setAttribute("aria-label", label);
      } else {
        wrap.removeAttribute("role");
        wrap.removeAttribute("tabindex");
        wrap.removeAttribute("aria-label");
      }
    }
  }

  // Disclosure toggles change visibility without changing the column width. They don't bubble.
  article.addEventListener("toggle", (event) => {
    if (event.target instanceof HTMLDetailsElement) syncScrollRegions(event.target);
  }, true);

  // Re-measure when the window, zoom level or docked panel changes the room for text.
  let docWidth = 0;
  new ResizeObserver(([entry]) => {
    const width = entry!.contentRect.width;
    if (!width || Math.abs(width - docWidth) < 1) return;
    docWidth = width;
    clearTimeout(measureTimer);
    measureTimer = window.setTimeout(() => keepPlace(calibrate), 120);
  }).observe(docArea);

  // Keep focused elements and link targets clear of the sticky bar and the inline settings panel.
  const stickyObserver = new ResizeObserver(syncStickyHeights);
  stickyObserver.observe(bar);
  stickyObserver.observe(panel);
  wideQuery.addEventListener("change", syncStickyHeights);

  function syncStickyHeights(): void {
    const barHeight = bar.offsetHeight;
    const style = document.documentElement.style;
    style.setProperty("--reader-bar", `${barHeight}px`);
    style.setProperty("--reader-top", `${barHeight + (wideQuery.matches ? 0 : panel.offsetHeight)}px`);
  }

  let lastY = 0;
  addEventListener(
    "scroll",
    () => {
      if (!bar.isConnected) return;
      // Clamp so rubber-band overscroll does not count as a change of direction.
      const y = Math.max(0, Math.min(scrollY, document.documentElement.scrollHeight - innerHeight));
      if (Math.abs(y - lastY) < 4 && y > 0) return;
      bar.classList.toggle("away", y > lastY && y > bar.offsetHeight && panel.hidden);
      lastY = y;
    },
    { passive: true },
  );

  function toggleSettings(open: boolean, restoreFocus = false): void {
    const change = () => {
      panel.hidden = !open;
      bar.classList.remove("away");
      settingsToggle.setAttribute("aria-expanded", String(open));
      syncStickyHeights();
    };
    // Docked: the column may reflow, so hold the line. Inline: the panel pushes the text down below itself.
    if (wideQuery.matches) keepPlace(change);
    else change();
    if (restoreFocus) settingsToggle.focus({ preventScroll: true });
  }

  /* ---------- Moving between the views ---------- */

  let cjk = false;
  let viewingSampleHash = false;

  const inReadingEntry = () => (history.state as { rlRead?: string } | null)?.rlRead === "reading";
  const clearSampleHash = () => {
    viewingSampleHash = false;
    if (location.hash === "#sample") history.replaceState(history.state, "", location.pathname + location.search);
  };

  function describe(doc: ParsedDocument): string {
    if (cjk) return plural(doc.stats.characters, "character"); // Words are not separated by spaces.
    const minutes = Math.max(1, Math.round(doc.stats.words / READING_WPM));
    return `${plural(doc.stats.words, "word")} · about ${minutes} min at ${READING_WPM} words a minute`;
  }

  function describeChanges(doc: ParsedDocument): string {
    const media = Array.from(article.querySelectorAll(".doc-media"));
    const linked = media.filter((m) => m.querySelector("a") || m.closest("a")).length;
    const unlinked = media.length - linked;
    return [
      linked && `${plural(linked, "remote media item")} shown as ${linked === 1 ? "a link" : "links"} — no network requests made.`,
      unlinked && `${plural(unlinked, "media item")} without a full web address shown as text.`,
      doc.stats.strippedDangerous && `${plural(doc.stats.strippedDangerous, "active element")} removed (scripts, styles, forms or embeds).`,
      doc.stats.fallbackPlainText && "This Markdown is nested too deeply to format, so it is shown as plain text.",
      doc.stats.truncated && "This document has too many elements to show in full. The end is missing.",
    ]
      .filter(Boolean)
      .join(" ");
  }

  function read(addHistory = true): void {
    if (!textarea.value.trim()) {
      showError("Paste some text first, or try the sample.");
      textarea.focus();
      return;
    }
    let doc: ParsedDocument;
    let content: DocumentFragment;
    try {
      doc = parseDocument(textarea.value, choice);
      content = renderDocument(doc);
    } catch (err) {
      showError(err instanceof InputTooLargeError ? err.message : "This text could not be read. Try the other format.");
      return;
    }
    if (!content.textContent?.trim() && !content.querySelector("img")) {
      showError("Nothing readable is left after scripts, forms and other active content are removed.");
      return;
    }

    article.replaceChildren(content);
    const tally = scriptTally((article.textContent ?? "").slice(0, 4000));
    const letters = Object.values(tally).reduce((a, b) => a + b, 0);
    cjk = (tally.Han ?? 0) + (tally["Hiragana/Katakana"] ?? 0) > letters / 2;
    counts = describe(doc);
    const changes = describeChanges(doc);
    note.replaceChildren(h("span", null, changes));
    note.hidden = !changes;

    if (addHistory && !inReadingEntry()) {
      clearSampleHash();
      history.pushState({ rlRead: "reading" }, "");
    }
    main.dataset.state = "reading";
    bar.classList.remove("away");
    main.replaceChildren(bar, layout);
    syncControls();
    syncTheme();
    writeStyles();
    syncStickyHeights();
    calibrate();
    scrollTo({ top: 0, behavior: "instant" });
    lastY = 0;
    article.focus({ preventScroll: true });
  }

  function showEditor(focusInput: boolean): void {
    clearTimeout(measureTimer);
    article.replaceChildren();
    note.textContent = "";
    readout.textContent = "";
    counts = "";
    panel.hidden = true;
    settingsToggle.setAttribute("aria-expanded", "false");
    document.documentElement.style.removeProperty("--reader-top");
    main.dataset.state = "empty";
    main.replaceChildren(editor);
    syncInput();
    if (!focusInput) return;
    textarea.focus({ preventScroll: true });
    scrollTo({ top: 0, behavior: "instant" });
  }

  /** Back to the input with the text intact. */
  function edit(): void {
    clearSampleHash();
    if (inReadingEntry()) history.back(); // popstate shows the input.
    else showEditor(true);
  }

  function wipe(): void {
    fileToken++;
    textarea.value = "";
    fileInput.value = "";
    choice = "auto";
    choiceSource = "user";
  }

  function clearAll(): void {
    clearSampleHash();
    wipe();
    showEditor(true);
    if (inReadingEntry()) history.back();
  }

  addEventListener("popstate", () => {
    if (inReadingEntry() && textarea.value.trim()) return read(false); // Forward, with the text still here.
    if (inReadingEntry()) history.replaceState(null, "");
    if (location.hash === "#sample") {
      if (viewingSampleHash) return;
      if (!textarea.value.trim()) {
        viewingSampleHash = true;
        loadText(SAMPLE_MARKDOWN, "markdown", false);
        return;
      }
    }
    viewingSampleHash = false;
    if (!editor.isConnected) showEditor(true);
  });

  addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || main.dataset.state !== "reading") return;
    e.preventDefault();
    if (panel.hidden) edit();
    else toggleSettings(false, true);
  });

  // Links inside the document move the view and focus but never touch the address bar.
  article.addEventListener("click", (e) => {
    const link = e.target instanceof Element ? e.target.closest("a[data-hash-target]") : null;
    if (!link) return;
    e.preventDefault();
    const target = document.getElementById(link.getAttribute("data-hash-target") ?? "");
    if (!target || !article.contains(target)) return;
    for (let d = target.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
    if (target.tabIndex < 0 && !target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start", behavior: reducedMotion.matches ? "instant" : "smooth" });
  });
  // A middle click would open a new, empty reader.
  article.addEventListener("auxclick", (e) => {
    if (e.target instanceof Element && e.target.closest("a[data-hash-target]")) e.preventDefault();
  });

  /** First load, and again when the browser restores the (already wiped) page from its back/forward cache. */
  function boot(): void {
    if (inReadingEntry()) history.replaceState(null, ""); // The entry outlived its text.
    if (location.hash === "#sample") {
      viewingSampleHash = true;
      main.replaceChildren(editor);
      loadText(SAMPLE_MARKDOWN, "markdown", false);
    } else {
      viewingSampleHash = false;
      showEditor(false);
    }
  }

  addEventListener("pagehide", () => {
    wipe();
    showEditor(false);
  });
  addEventListener("pageshow", (e) => {
    if (e.persisted) boot();
  });
  // Activate all self-hosted subsets upfront so pasting italic or extended-Latin text never triggers a post-load fetch.
  if (document.fonts?.load) {
    const sampleChars = "Aağüş";
    void Promise.allSettled([
      document.fonts.load('400 1em "Atkinson Hyperlegible Next Variable"', sampleChars),
      document.fonts.load('italic 400 1em "Atkinson Hyperlegible Next Variable"', sampleChars),
      document.fonts.load('400 1em "Literata Variable"', sampleChars),
      document.fonts.load('italic 400 1em "Literata Variable"', sampleChars),
    ]).then(() => {
      if (article.isConnected) keepPlace(calibrate);
    });
  }
  boot();
}
