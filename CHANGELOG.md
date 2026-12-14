# Changelog

## Unreleased

- Check contrast across scenarios and active controls. Report incomplete coverage, possible text loss and fixes that could not be confirmed.
- Respect site-only presets. Keep comparison drafts during navigation and record preview scale with preferences.
- Update the evidence registry to 2026.12.0 and generate a linked evidence index for the website.

## 0.1.1 — 2026-11-30

Fixes from an independent review of 0.1.0. No format changes; reports, recipes and profiles from 0.1.0 still load.

**Security**
- MCP server: tool calls can read and write only inside the folder the server was started in (`--root` adds folders). Pages being inspected cannot reach private-network or link-local addresses, and a public page cannot reach services on your machine, including through redirects (`--allow-private-network` lifts this). `rl_inspect`, `rl_check` and `rl_compare` no longer claim to be read-only.
- CLI and MCP: a page can no longer supply its own fake inspector and so dictate its results.
- Reader view: legacy `background`, `poster`, `dynsrc` and `lowsrc` attributes are removed, so the view makes no requests through them.
- Reports: a page title can no longer add lines to `report.md`; Markdown inside code spans stays literal in `report.html`.

**Measurement**
- Contrast is measured inside open shadow roots, for `display: contents` text and for text below the fold of a scroll container. Before, these were reported as unknown.
- Text of a custom element that is not slotted, and so never rendered, is no longer sampled.
- Reflow at 320 CSS px: overflow on right-to-left pages is attributed to its element and fails as on left-to-right pages. Vertical pages are reported as not assessed.
- Line counting: a footnote marker no longer splits its line in three. An invalid `lang` attribute (`en_US`) no longer stops measurement.
- Clipping inside `transform: scale()` reports the same hidden text as the unscaled box.
- Text spacing: a paragraph that holds its text in inline children is checked for paragraph spacing.

**Policy and reports**
- `contrastTarget` in a policy is now applied (it was ignored). A renewed exception is no longer shadowed by the expired one it replaces. Reports with different colour schemes are not comparable.
- Page-level horizontal scrolling with no identified cause is reported as needs-review, never silently dropped.
- A pixel measure may exceed 400. A recipe with no measure limit exports a valid token.

**CLI**
- Bad arguments (`--viewport 0x0`, `--wait-ms Infinity`, unknown `--kind` or option) exit 2 with one line. `compare --out` creates missing folders. A screenshot that could not be written is not listed. When the page cannot be opened, the remaining scenarios are skipped.
- New library option `requestGuard` for `inspectUrl` (Chromium).

**Controls, workbench, extension**
- Controls: importable without a DOM; "Use my reading settings" is remembered; sliders return to their default on reset; the focus ring meets 3:1 on dark pages; new `./iife` export.
- Workbench: leaving the region empty for a local HTML file now detects it, where it always picked `<body>`.
- Extension: "Wipe all data" also returns granted site access; two Firefox fixes for automatic mode and sharing with page controls (not yet exercised in Firefox).

**Packages**
- Every package ships `LICENSE`. `cli` and `controls` declare the packages their type definitions import. `engines.node` is `>=20`. Package READMEs use the published names.

## 0.1.0 — 2026-11-13 (first public release)

- Evidence registry 2026.11.0: 40 sources and 69 claims, with verification records and 11 documented gaps. See `evidence/CHANGELOG.md`.
- `@camasuvi/readability-lab-core`:
  - open formats: Profile, Recipe, Report, Policy, experiments;
  - WCAG contrast, presets, publisher/reader resolution;
  - scoped CSS, DTCG tokens and design specs;
  - rules, report comparison, policy gate;
  - JSON Schemas.
- `@camasuvi/readability-lab-inspector`:
  - rendered line-length measurement, computed typography, x-height;
  - contrast with unresolved-background handling, clipping, reflow culprits;
  - unsupported-content reporting, closed-loop CPL calibration.
- `@camasuvi/readability-lab-cli` (`rlab`):
  - inspect, check, compare, recipe and claims commands;
  - real-browser WCAG 1.4.12 and 1.4.10 scenarios and a 200% zoom approximation;
  - axe-core cross-check, CI exit codes, Playwright library.
- `@camasuvi/readability-lab-controls`: `<rl-reading-controls>` and a headless preferences API.
- `@camasuvi/readability-lab-mcp`: MCP server with 7 tools. The `readability-lab` agent skill and adapters.
- Workbench:
  - layout comparison across devices with measured line-length distributions;
  - exports, share links, evidence atlas, preference exploration.
- Browser extension (Chromium and Firefox MV3):
  - page adjustment, reader view, region picker, per-site settings;
  - shortcuts, compare and reset, profiles, Inspect view.
