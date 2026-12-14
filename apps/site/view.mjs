// Static, zero-server #hash summary viewer for Readability Lab reports.

const VIEW_CSS = `
.report { max-width: 72rem; margin: 0 auto; padding-block: 6px; font-size: clamp(1rem, 1.25vw, 1.125rem); line-height: 1.55 }
.report h1 { font-size: clamp(2.4rem, 5.4vw, 4.4rem); margin-block: 24px 16px; line-height: 1.04 }
.report h2 { font-size: clamp(1.65rem, 2.8vw, 2.5rem); margin: 0 0 20px; line-height: 1.14; text-wrap: pretty }
.report h3 { font: 500 1.2rem/1.3 var(--sign); letter-spacing: -.015em; margin: 0 0 10px }
.report h4 { font: 600 1.125rem/1.35 var(--sign); letter-spacing: -.01em; margin: 0 0 10px; color: var(--ink) }
.report .group-h { margin-top: 28px; margin-bottom: 14px; font-size: 1.125rem }
.report p, .report li { max-width: 50ch; font-size: 1.0625rem; line-height: 1.55; color: var(--body) }
.report p + p { margin-top: 12px }
.report ul { padding-left: 1.35em; margin: 12px 0 }
.report li + li { margin-top: 10px }
.report .back-link { display: inline-block; font: 500 1rem/1.4 var(--sign); color: var(--ink) }
.report .verdict-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 14px; margin: 18px 0 }
.report .badge { display: inline-block; font: 600 1rem/1.3 var(--sign); letter-spacing: .04em; padding: 6px 14px; border-radius: 6px; color: var(--ink); background: var(--stage); border: 1px solid var(--line) }
.report .badge.pass { background: var(--highlight); color: #17150f; border-color: transparent }
.report .badge.fail, .report .badge.error { text-decoration: underline wavy 2px var(--pencil); text-underline-offset: .25em; text-decoration-skip-ink: none }
.report .target-line { color: var(--ink); margin-top: 14px }
.report .meta { font: 500 1rem/1.5 var(--sign); color: var(--body); margin-top: 10px }
.report .note { margin-top: 16px; padding-left: 14px; border-left: 3px solid var(--line) }
.report .copy-row { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-top: 22px }
.report .copy-status { font: 500 1rem/1.4 var(--sign); color: var(--ink) }
.report .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: 12px; margin-top: 8px }
.report .stat { background: var(--stage); border-radius: 10px; padding: 14px 16px; border: 1px solid var(--line) }
.report .stat dt { font: 500 1rem/1.35 var(--sign); color: var(--body) }
.report .stat dd { margin-top: 6px; font: 600 1.35rem/1.25 var(--figure); letter-spacing: -.008em; color: var(--ink); font-variant-numeric: lining-nums proportional-nums; max-width: none }
@media (prefers-color-scheme: dark) {
  .report .stat dd { font-weight: 500; letter-spacing: 0 }
}
.report .stat .unit { font-size: .7em; font-weight: 500; letter-spacing: 0; color: var(--body) }
.report .stat .sub { display: block; margin-top: 4px; font: 400 1rem/1.4 var(--figure); letter-spacing: 0; font-variant-numeric: lining-nums tabular-nums; color: var(--body) }
.report .finding { padding: 18px 0; border-top: 1px solid var(--line) }
.report .finding:first-of-type { border-top: 0; padding-top: 6px }
.report .finding .meta { margin-top: 0; margin-bottom: 6px }
.report .excerpt, .report .selector, .report .claims { margin-top: 8px }
.report .table-wrap { overflow: auto; max-inline-size: 100%; max-block-size: 520px; margin-top: 16px; border: 1px solid var(--line); border-radius: 10px; background: var(--panel) }
.report .sheet { margin: 4px 0 24px }
.report .sheet .table-wrap { margin-top: 0; border-radius: 4px; border-inline: 0; border-block: 3px double var(--line); background: var(--panel) }
.report .sheet-table { min-width: 28rem }
.report .sheet-table .code-col { color: var(--body); width: 5.5rem }
.report .sheet-table .mark-col { text-align: right; width: 4.5rem }
.report .mark { display: inline-block; min-width: 2.4em; text-align: center; font: 600 1rem/1.3 var(--mono); padding: 2px 8px; border-radius: 4px; color: var(--ink); background: var(--stage); border: 1px solid var(--line) }
.report .mark.pass { background: var(--highlight); color: #17150f; border-color: transparent }
.report .mark.approx { background: var(--stage); color: var(--ink); border: 1.5px dashed var(--line) }
.report .mark.rev { background: var(--stage); color: var(--ink); text-decoration: underline 2px var(--cite); text-underline-offset: .2em }
.report .mark.adv { background: transparent; color: var(--body); border: 1px solid var(--line) }
.report .mark.fail { background: var(--stage); color: var(--ink); text-decoration: underline wavy 2px var(--pencil); text-underline-offset: .2em; text-decoration-skip-ink: none }
.report .mark.mute { background: transparent; color: var(--body); border-color: transparent }
.report .sheet-legend { margin-top: 10px; font: 500 1rem/1.5 var(--sign); color: var(--body); max-width: 50ch }
.report table { width: 100%; min-width: 34rem; border-collapse: separate; border-spacing: 0; font-size: 1rem; line-height: 1.5; color: var(--ink) }
.report caption { text-align: left; font: 500 1rem/1.4 var(--sign); padding: 12px 14px; color: var(--ink); border-bottom: 1px solid var(--line) }
.report thead { position: sticky; inset-block-start: 0; z-index: 2 }
.report thead th { text-align: left; font: 600 1rem/1.4 var(--sign); padding: 10px 14px; background: var(--stage); border-bottom: 1px solid var(--line); color: var(--ink); white-space: nowrap }
.report tbody th, .report tbody td { text-align: left; font-weight: 400; padding: 10px 14px; border-bottom: 1px solid var(--line); vertical-align: top; color: var(--ink) }
.report tbody td.num { white-space: nowrap; font-family: var(--mono); font-size: .92em; font-variant-numeric: lining-nums tabular-nums }
.report tbody td.num code { font-size: inherit; line-height: inherit }
.report tbody th { position: sticky; inset-inline-start: 0; z-index: 1; background: var(--panel) }
.report tbody tr:last-child th, .report tbody tr:last-child td { border-bottom: 0 }
.report .swatch { display: inline-block; width: .85em; height: .85em; border-radius: 3px; background: var(--c); border: 1px solid var(--line); vertical-align: -.1em; margin-right: 6px }
.report details { border-block: 1px solid var(--line); margin-top: 20px; padding-block: 10px }
.report summary { font: 500 1.0625rem/1.4 var(--sign); color: var(--ink); padding-block: 4px }
.report .check-row { display: flex; align-items: center; gap: 10px; margin-top: 18px; font: 500 1rem/1.45 var(--sign); color: var(--ink); max-width: 50ch }
.report .check-row input { width: 20px; height: 20px; flex: none }
.report .dropzone { margin-top: 16px; padding: 24px; border: 2px dashed var(--line); border-radius: 12px; background: var(--stage); display: flex; flex-direction: column; align-items: flex-start; gap: 12px }
.report .dropzone.over { border-color: var(--ink) }
.report .dropzone:has(.file-input:focus-visible) label.pill { outline: 3px solid var(--ink); outline-offset: 4px }
.report .file-input { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%) }
.report .drop-hint { margin: 0 }
.report .upload-error { color: var(--ink); font-weight: 600; margin-top: 12px; text-decoration: underline wavy 1.5px var(--pencil); text-underline-offset: .25em }
.report .upload-error:empty { display: none }
`;

export function viewPage({ siteStyle, script }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex">
<title>Shared report · Readability Lab</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'%3E%3Crect width='40' height='40' rx='8' fill='%23111113'/%3E%3Cpath d='M5 9h5v22H5zm8 0h5v22h-5zm7 1 5-2 9 21-5 2z' fill='white'/%3E%3C/svg%3E">
${siteStyle}
<style>${VIEW_CSS}</style>
</head>
<body>
<main class="report" id="report-root" data-state="boot">
  <noscript>
    <section class="panel">
      <a href="../" class="back-link">← Readability Lab</a>
      <h1>Shared report <span>viewer.</span></h1>
      <p>This viewer decodes the report summary locally in your browser and requires JavaScript. Run <code>rlab inspect &lt;url&gt; --out reports/demo</code> and open <code>report.html</code> instead.</p>
    </section>
  </noscript>
</main>
<script>${script}</script>
</body>
</html>`;
}
