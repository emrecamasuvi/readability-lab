// Ephemeral Markdown and HTML reader (/read/). build.mjs supplies the site stylesheet, the theme overrides
// and the bundled client; everything runs locally under connect-src 'none'.

// Colours come only from the site tokens, never from prefers-color-scheme, so the Light and Dark overrides reach everything.
const READ_CSS = `
html { scroll-padding-block: calc(var(--reader-top, 0px) + 12px) 12px }
.reader { display: block; overflow-anchor: none }
/* No colour transition: switching theme would leave labels unreadable against the new background while it runs. */
.reader .pill { min-height: 44px; padding: 10px 18px; transition: none }
.reader .field-label { font: 600 1rem/1.4 var(--sign); color: var(--ink) }
.reader .seg { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px }

/* Input view */
.reader-editor { max-width: 60rem; margin: 6px auto 0 }
.reader-editor .back-link { display: inline-block; font: 500 1rem/1.4 var(--sign); padding-block: 8px }
.reader-editor .index { margin-block: 24px 16px }
.reader-editor h1 { font-size: clamp(2.4rem, 5.4vw, 4rem); line-height: 1.04 }
.reader-editor .lede { font-size: 1.125rem; line-height: 1.5; max-width: 50ch; margin-top: 16px }
.reader .dropzone { margin-block: 28px 20px }
.reader .dropzone textarea { display: block; width: 100%; min-height: clamp(10rem, 28vh, 22rem); unicode-bidi: plaintext; margin: 8px 0 0; padding: 14px 16px; resize: vertical; font: 1rem/1.5 var(--mono); color: var(--ink); background: var(--page); border: 1px solid var(--mark); border-radius: 10px }
.reader .dropzone.over textarea { outline: 3px dashed var(--ink); outline-offset: 3px }
.reader .dropzone textarea:focus-visible { outline: 3px solid var(--ink); outline-offset: 2px }
.reader .hint { margin-top: 12px; font: 500 1rem/1.4 var(--sign) }
.reader .hint:empty, .reader-error:empty { display: none }
.reader-error { margin-top: 12px; color: var(--ink); font-weight: 600; text-decoration: underline wavy 1.5px var(--pencil); text-underline-offset: .25em; text-decoration-skip-ink: none }

/* Reader bar: sticky, out of the way while scrolling down, back on scroll up or keyboard focus */
.reader-bar { position: sticky; inset-block-start: 0; z-index: 3; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; margin-inline: -6px; padding: 6px 12px; background: var(--page); border-block-end: 1px solid var(--line); transition: transform .22s var(--ease) }
.reader-bar.away:not(:focus-within) { transform: translateY(-101%) }
.reader-bar .pill { padding: 8px 14px }
.reader-bar .aa { font-weight: 600 }
.readout-line { flex: 1 1 18rem; max-width: none; text-align: center; font: 500 1rem/1.4 var(--sign); font-variant-numeric: lining-nums tabular-nums }

@media (max-width: 680px) {
  .reader-bar .aa { margin-inline-start: auto }
  .readout-line { order: 1; flex-basis: 100%; font-size: .9375rem }
}

/* Settings: inline under the bar on small screens, docked beside the text from 1080px */
.reader-settings { position: sticky; inset-block-start: var(--reader-bar, 0px); z-index: 2; max-height: 45vh; max-height: 45dvh; overflow-y: auto; overscroll-behavior: contain; padding: 16px; background: var(--panel); border: 1px solid var(--line); border-block-start: 0; border-radius: 0 0 14px 14px; scroll-padding-block: 12px }
.reader-settings > * + *, .reader-settings details > * + * { margin-top: 18px }
.reader .dial { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 12px; align-items: baseline }
.reader .dial output { font: 1rem/1.4 var(--mono); font-variant-numeric: lining-nums tabular-nums }
.reader .dial input { grid-column: 1 / -1; height: 44px }
.reader-settings details { padding: 0; border-block: 1px solid var(--line) }
.reader-settings details[open] { padding-bottom: 18px }
.reader-settings summary, .reader-settings details[open] summary { padding-block: 12px; font: 600 1rem/1.4 var(--sign); letter-spacing: 0 }
@media (min-width: 1080px) {
  .reader-layout:has(> .reader-settings:not([hidden])) { display: grid; grid-template-columns: minmax(0, 1fr) 21rem; gap: 6px }
  .reader-settings { grid-area: 1 / 2; align-self: start; inset-block-start: calc(var(--reader-bar, 0px) + 6px); max-height: calc(100vh - var(--reader-bar, 0px) - 12px); margin-top: 6px; border-block-start: 1px solid var(--line); border-radius: 14px }
  .reader-doc { grid-area: 1 / 1 }
}
/* Very short windows, such as 400% zoom: sticky layers would leave no room for the text. */
@media (max-height: 20rem) {
  .reader-bar, .reader-settings { position: static; max-height: none }
  html { scroll-padding-block: 12px }
}

/* Reading surface */
.reader-doc { padding: clamp(24px, 5vw, 64px) clamp(10px, 4vw, 56px) 96px }
/* The note repeats the article's font size so that its em-based width, and therefore its edge, matches the column. */
.reader-note, .doc-prose { width: 100%; max-width: var(--rl-measure, 36em); margin-inline: auto; font-size: var(--rl-size, 1.125rem) }
.reader-note { margin-block-end: 28px; padding-inline-start: 14px; border-inline-start: 3px solid var(--mark) }
.reader-note span { display: block; font: 500 1rem/1.5 var(--sign) }
.doc-prose { font-family: var(--rl-font, var(--sign)); line-height: var(--rl-lh, 1.5); letter-spacing: var(--rl-ls, 0); word-spacing: var(--rl-ws, 0); color: var(--body) }
.doc-prose:focus { outline: none }
.doc-prose > * + *, .doc-prose :is(li, dd, blockquote, details, figure, td, th) > :is(p, ul, ol, dl, blockquote, figure, details, .doc-table-wrap, .doc-code-wrap):not(:first-child) { margin-top: var(--rl-gap, .75em) }
.doc-prose :is(p, dd, li) { max-width: none; color: var(--body); text-wrap: wrap }
.doc-prose :is(h1, h2, h3, h4, h5, h6) { font-family: inherit; font-weight: 600; line-height: 1.25; letter-spacing: var(--rl-ls, 0); color: var(--ink); text-wrap: balance }
.doc-prose :is(h1, h2, h3) { font-family: var(--book) }
.doc-prose :is(h1, h2, h3, h4, h5, h6) span { color: inherit; font-style: inherit; letter-spacing: inherit }
.doc-prose h1 { font-size: min(2em, 1.1em + 3.4vw); line-height: 1.15 }
.doc-prose h2 { font-size: min(1.5em, 1.05em + 2vw) }
.doc-prose h3 { font-size: 1.25em }
.doc-prose h4 { font-size: 1.1em }
.doc-prose :is(h5, h6) { font-size: 1em }
.doc-prose * + :is(h1, h2, h3, h4, h5, h6) { margin-top: 1.4em }
.doc-prose a { color: var(--ink); text-decoration: underline 1.5px var(--cite); text-underline-offset: .18em }
.doc-prose a:hover { text-decoration-thickness: 3px }
.doc-prose :focus-visible { outline: 3px solid var(--ink); outline-offset: 3px }
.doc-prose :is(strong, b, dt, summary) { color: var(--ink); font-weight: var(--bold-w, 650) }
.doc-prose :is(ul, ol) { padding-inline-start: 1.5em }
.doc-prose li + li { margin-top: .35em }
.doc-prose dd { margin-inline-start: 1.5em }
.doc-prose blockquote { margin-inline: 0; margin-block-end: 0; padding-inline-start: 1em; border-inline-start: 3px solid var(--mark) }
.doc-prose hr { height: 0; margin-block: 2em 0; border: 0; border-block-start: 1px solid var(--mark) }
.doc-prose figure { margin-inline: 0 }
.doc-prose figcaption { display: block; margin-top: .5em; font-size: .9em }
.doc-prose .doc-img { max-width: 100%; height: auto; vertical-align: middle }
.doc-prose .doc-media { display: inline-block; max-width: 100%; padding: .3em .7em; border: 1px dashed var(--mark); border-radius: 6px; font-size: .9em }
.doc-prose mark { --ink: #17150f; --body: var(--ink); --cite: var(--ink); background: var(--highlight); color: var(--ink); padding-inline: .1em }
.doc-prose small { font-size: .9em }
.doc-prose :is(sub, sup) { font-size: .75em; line-height: 0 }
.doc-prose :is(code, samp) { font-family: var(--mono); font-size: .9em; line-height: inherit; letter-spacing: 0; color: var(--ink) }
.doc-prose kbd { padding: .1em .4em; border: 1px solid var(--mark); border-radius: 4px; font: .85em var(--mono); color: var(--ink) }

/* Undo the site's accordion look: summaries hold arbitrary inline content here. */
.doc-prose details { padding: .6em 0; border-block: 1px solid var(--line) }
.doc-prose details p { animation: none }
.doc-prose summary, .doc-prose details[open] summary { display: block; padding: .2em 0; font: inherit; font-weight: var(--bold-w, 650); letter-spacing: inherit }
.doc-prose summary::before { content: "+"; display: inline-block; width: 1.1em; font-family: var(--mono) }
.doc-prose details[open] > summary::before { content: "−" }
.doc-prose summary::after { content: none }

/* Wide tables and code scroll in their own focusable region, never the page. */
.doc-table-wrap, .doc-code-wrap { max-width: 100%; overflow-x: auto; border: 1px solid var(--line); border-radius: 8px }
.doc-prose :is(.doc-table-wrap, .doc-code-wrap):focus-visible { outline: 3px solid var(--ink); outline-offset: 2px }
.doc-table-wrap table { width: 100%; border-collapse: collapse; overflow-wrap: normal; font-size: .95em; font-variant-numeric: lining-nums tabular-nums }
.doc-table-wrap :is(p, code, a) { overflow-wrap: normal }
.doc-table-wrap caption { padding: .6em .8em; text-align: start; color: var(--ink) }
.doc-table-wrap :is(th, td) { min-width: 5em; padding: .5em .8em; text-align: start; vertical-align: top; border-block-end: 1px solid var(--line) }
.doc-table-wrap th { font-weight: var(--bold-w, 650); color: var(--ink) }
.doc-table-wrap thead th { background: var(--panel) }
.doc-table-wrap tbody > tr:last-child > :is(th, td) { border-block-end: 0 }
.doc-table-wrap [data-align=center] { text-align: center }
.doc-table-wrap [data-align=right] { text-align: right }
.doc-code-wrap { direction: ltr; background: var(--panel) }
.doc-code-wrap pre { width: max-content; min-width: 100%; margin: 0; padding: .8em 1em; font: .9em/1.55 var(--mono); letter-spacing: 0; word-spacing: 0; white-space: pre; overflow-wrap: normal; tab-size: 2; color: var(--ink) }
.doc-code-wrap pre code { font: inherit; overflow-wrap: normal }

@media (prefers-contrast: more) {
  .reader-bar, .reader-settings, .doc-table-wrap, .doc-code-wrap { border-color: var(--ink) }
  .doc-prose a { text-decoration-color: var(--ink) }
}
@media (forced-colors: active) {
  .reader .pill[aria-pressed=true] { forced-color-adjust: none; color: HighlightText; background: Highlight; border-color: Highlight }
  .reader .pill:focus-visible { outline-color: CanvasText }
}
@media print {
  .reader-bar, .reader-settings, .reader-note { display: none }
  .reader-doc { padding: 0 }
  .doc-table-wrap, .doc-code-wrap { overflow: visible }
  .doc-code-wrap pre { width: auto; white-space: pre-wrap; overflow-wrap: anywhere }
}
`;

export function readPage({ fontHead = "", siteStyle, themeCss, script }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="referrer" content="no-referrer">
<meta http-equiv="x-dns-prefetch-control" content="off">
<meta name="robots" content="noindex">
<title>Paste &amp; read · Readability Lab</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'%3E%3Crect width='40' height='40' rx='8' fill='%23111113'/%3E%3Cpath d='M5 9h5v22H5zm8 0h5v22h-5zm7 1 5-2 9 21-5 2z' fill='white'/%3E%3C/svg%3E">
${fontHead}
${siteStyle}
<style>${themeCss}\n${READ_CSS}</style>
</head>
<body>
<main class="reader" id="reader-root" data-state="boot">
  <noscript>
    <section class="panel">
      <a href="../" class="back-link">← Readability Lab</a>
      <h1>Paste &amp; <span>read.</span></h1>
      <p>This reader formats your text inside the browser, so it needs JavaScript. Nothing you paste is sent anywhere.</p>
    </section>
  </noscript>
</main>
<script>${script}</script>
</body>
</html>`;
}
