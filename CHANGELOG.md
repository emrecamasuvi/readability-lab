# Changelog

## cli 0.5.1 · mcp 0.5.1 · controls 0.4.2 — 2026-12-14

**Evidence registry 2026.12.1** (bundled in `cli` and `mcp`; details in `evidence/CHANGELOG.md`)
- One written conflict policy. Conflicts are recorded only for different results under a comparable manipulation, outcome and population; differences explained by population, dose, task or outcome are related instead. Line length now records three conflicts, spacing one (Zorzi et al. 2012 and Łuniewska et al. 2022); the polarity pairs become related.
- Every conflict is weighed by a claim that cites both sides, and every place that shows a conflict names it: `rlab claim` prints "Conflicts with: X (weighed in Y)", MCP `rl_claim` returns a `conflicts` field with `resolvedBy`, and the workbench atlas and evidence site link the resolver. New hypothesis C-SPACE-004 weighs the spacing conflict.
- Corrected extractions and wording across 29 claims, including study designs, sample sizes, participant ages and the WCAG 2.1.1 and 2.2.2 summaries. GAP-004 narrows to the Krenca figures.
- Rules and presets: `cpl-range` cites C-CPL-003; presets cite the paragraph and alignment claims behind the values they set. `controls` carries the updated preset citations.

**Library**
- New exports: `conflictResolvers` and `conflictsOf`.

**Checks**
- `pnpm evidence:check` fails when a conflict has no resolving claim, when a rule, preset or atlas question cites one side without a resolver, when a conflict joins non-empirical claims or claims with no common outcome, or when links or titles are ambiguous.

**Verified:** build, typecheck, 99 unit tests, 113 Chromium tests, evidence and package checks, Firefox extension lint, on macOS arm64 with Node 24.13.1. The evidence changes were checked by two independent reviewers (GPT Astra, Gemini Neon); facts were recorded only when at least two of three reviewers read them in primary materials. **Untested:** Firefox and WebKit rendering, screen readers.

## cli 0.5.0 · mcp 0.5.0 — 2026-12-14

**Report page** (`report.html`)
- `report.html` is rendered straight from the report data instead of being converted from `report.md`. `report.json` is unchanged; `report.md` changes only in the exception wording below.
- The page opens with the inspected page's title and URL and a verdict card: badge, one-line outcome, counts and the policy gate, with a link to the findings. Run details sit below it.
- The outcome line follows the policy gate, so it never contradicts the badge: a custom `failOn` or an accepted exception changes the wording, and findings the policy fails or warns on are listed to act on whatever their kind. A report in which no scenario completed reads INCONCLUSIVE instead of PASS.
- Checks that could not be run (`unsupported-check`) have their own "Not tested" section, described as coverage gaps rather than optional improvements.
- Exceptions read "Accepted exception" only while the gate still applies them; expired ones read "Expired exception (no longer applied)", and without a gate just "Exception". This applies to `report.md` too.
- A contents bar links to every section; each section links back.
- Each finding has a severity label (for example "AA failure", "Manual AA check", "Advisory"), the text sample as a quote, the suggested action in its own box, and evidence IDs that jump to the evidence list.
- Colour pairs show swatches and a preview drawn in the pair's own colours.
- Passed checks, the full measurement table and the baseline contrast samples are collapsed by default. Measurements use plain names ("Characters per line") with the metric key underneath, key values appear as tiles (estimates are marked), and the page states how each key value is aggregated.
- Tables become stacked label/value cards up to 960 px wide, so they no longer scroll sideways on phones or tablets.
- Coverage shows performed and not-performed checks side by side on wide screens.
- The page is still one file with no requests and no script, and keeps light, dark, increased-contrast and forced-colors support. `markdownToHtml` and `htmlDocument` remain exported.

**Library**
- New exports: `reportToHtml`, `findingSeverity` and `contrastSampleView` (the baseline contrast verdict shared by both report formats).

**Verified:** build, typecheck, 96 unit tests, 113 Chromium tests, evidence and package checks, Firefox extension lint (0 errors, 4 known warnings), all on macOS arm64 with Node 24.13.1. The esasway.com `report.html` passes its own `rlab check --scenarios all` in light and dark, with no horizontal overflow from 320 to 1280 px, and was reviewed in Chromium with forced colors and increased contrast. **Untested:** Firefox and WebKit rendering of the report, Safari, screen readers.

## cli 0.4.2 · mcp 0.4.2 — 2026-12-14

**Report wording and accuracy** (`report.md` and `report.html`)
- The contrast pass line counts what it covers: "167 text elements in 13 colour pairs meet 1.4.3 AA" instead of "18 measured text colour pair(s)".
- Manual contrast checks (gradient or transparent text fill, unresolved background) state the AA minimum that applies, for example "it needs at least 3:1 (WCAG 1.4.3 AA for large-scale text)".
- The mixed-layout line-length finding suggests a concrete `--selector` example.
- Baseline contrast samples show "gradient fill" instead of `rgba(0, 0, 0, 0) on ?`, and a Result column ("AA pass", "AA pass (large text)", "below 4.5:1 AA", "check manually") replaces the bare measurement status.
- x-height is listed under measurements, and the report no longer says it is unmeasured when it was measured. Coverage no longer repeats "approximation".
- Collapsed experiment ideas list their titles instead of asking for another run.
- Text samples longer than 80 characters are cut at a word and end with "…", so a cut is visible.
- A contrast sample whose painted layers were not verified reads "check manually" rather than "AA pass".

**Report design** (`report.html`)
- Every section uses the same `§ NN` folio; blue stays reserved for citations. The advisory section is labelled "Optional", and the WARN badge uses a dotted red-pencil underline.

**Verified:** build, typecheck, 82 unit tests, 113 Chromium tests, evidence and package checks, all on macOS arm64 with Node 24.13.1; the regenerated esasway.com `report.html` passes `rlab check --scenarios all` in light and dark. **Untested:** Firefox and WebKit runtime, Safari, screen readers.

## cli 0.4.1 · mcp 0.4.1 · controls 0.4.1 — 2026-12-14

**Packaging**
- Publish only `@camasuvi/readability-lab-cli`, `@camasuvi/readability-lab-mcp` and `@camasuvi/readability-lab-controls`, versioned independently. `@camasuvi/readability-lab-core` and `@camasuvi/readability-lab-inspector` remain internal workspace packages bundled into these three; their standalone npm packages stopped at `0.4.0` and are deprecated.
- Published packages no longer declare workspace runtime dependencies. `cli` and `controls` ship self-contained type declarations under `dist/_internal/` and re-export the public core/inspector types they reference; `controls` declares `zod` directly for its shipped declarations.
- Each package injects its own version at build time (`__RL_VERSION__`, plus `__RL_MCP_VERSION__` for the MCP server handshake while bundled reports carry the CLI version). Generated CSS headers from `toCss` omit the version string.

**Verified:** build, typecheck, 81 unit tests, 113 Chromium tests, evidence and package checks, strict consumer TypeScript checks on packed `cli` and `controls` tarballs, Firefox extension lint (0 errors, 4 warnings), all on macOS arm64 with Node 24.13.1. **Approximate:** 200% zoom, font availability. **Untested:** Firefox and WebKit runtime, Safari, screen readers.

## 0.4.0 — 2026-12-14

**Breaking: share links removed from the CLI**
- `rlab share`, `--share-link`, `--include-text` and `--base-url` are gone. The links carried the whole summary in the URL and grew past 2,000 characters, too long for people to paste or read. Share the `report.html` file instead. The `nodeZlibCodec` and `validateShareBaseUrl` exports of the CLI package are removed with them.
- The quick start and READMEs no longer mention share links.

**Report**
- `report.html` now uses the Readability Lab design: site palette and surfaces, serif headings, UI sans labels, system figures for prose, monospace tabular figures in tables, a verdict strip with a text badge, findings as separated blocks, and tables that scroll inside a keyboard-focusable region at 320 CSS px. Light and dark follow the system; `forced-colors` and `prefers-contrast: more` are supported. Still one self-contained file with no external requests; it passes `rlab check` in both schemes.
- Evidence claim IDs no longer break at their hyphens, and table numbers sit on the same baseline as their row labels.

**Report viewer (`/view/`)**
- A dropped `report.json` renders in place with its text samples, without writing a summary into the address bar. The "Copy share link" button and its privacy option are gone. Existing `#v1.…` links still open.

**Verified:** build, typecheck, 81 unit tests, 113 Chromium tests, evidence and package checks, Firefox extension lint (0 errors, 4 warnings), all on macOS arm64 with Node 24.13.1. **Untested:** Firefox and WebKit runtime, Safari, screen readers.

## 0.3.1 — 2026-12-14

**CLI**
- After `inspect` and `check`, print the path of `report.html` first, the web page version of the report, then `report.md`.

**Website and docs**
- Quick start: drop the separate browser install step (the CLI downloads Chromium on first run since 0.3.0), point to `report.html`, and add `--share-link` so each route prints a `/view/` link.
- README: the npm quick start drops the manual Playwright step and points to `report.html` and `--share-link`; `pnpm start` no longer suggests installing Chromium by hand.

**Verified:** build, typecheck, 81 unit tests, 113 Chromium tests, evidence and package checks, Firefox extension lint (0 errors, 4 warnings), all on macOS arm64 with Node 24.13.1. **Untested:** Firefox and WebKit runtime, Safari, screen readers.

## 0.3.0 — 2026-12-14

**CLI**
- Fix `--json` stdout truncation when output exceeds the pipe buffer (64 KB) by setting `process.exitCode` instead of calling `process.exit()`.
- Automatically download the matching Playwright browser (`--only-shell chromium` for Chromium, ~110 MB) on first CLI run when missing, streaming progress to `stderr`. Opt out with `RLAB_SKIP_BROWSER_DOWNLOAD=1` or `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`; library and MCP callers never auto-download.
- Add `rlab install-browser [--browser chromium|firefox|webkit] [--with-deps]` for CI and offline setup.
- Stop running follow-up scenarios when the baseline region selector fails; record skipped scenarios as `needs-review` ("Not run: the baseline inspection failed") and report `ERROR` with an `Inspection incomplete` section instead of `WARN`.
- Support `--help` / `-h` on every subcommand, document `--color-scheme`, and expose `colorScheme` in the MCP server.

**Reports and inspection**
- Reorder `report.md` / `report.html` to lead with Verdict, Summary, actionable findings, advisory/AAA targets, and passed checks before baseline measurements.
- Include element `textSample` excerpts in Markdown findings and contrast tables (omitted on region-level findings and in `--privacy` mode), preserving spaces across `<br>`, inline elements, and block boundaries while excluding hidden subtrees.
- Group advisory AAA `contrast-target` findings into one compact Markdown table with element counts while keeping granular `report.json` findings intact.
- Relabel `heuristic-deviation` as advisory (not an A/AA failure), collapse boilerplate experiment ideas on `rlab check` (unless included in policy `failOn`/`warnOn`), deduplicate uncertainty counts across scenarios, and move `controls.readingSettings` to Coverage → Not performed.
- Detect gradient- and image-filled text (`background-clip: text`) and transparent text fills conservatively without false AA passes on layered `background-clip` lists.
- Detect mixed multi-column layouts on auto-detected regions (`cpl-range`) instead of advising wider columns on card layouts, and keep transitions to `needs-review` as unverified in `compareReports`.

- Add `rlab share <report.json> [--gate] [--policy <file>] [--include-text] [--base-url <url>] [--json]` and `--share-link` on `inspect`/`check` to encode zero-server `#v1.…` summary links for `/view/`.
- Add a static, zero-server `#hash` report summary viewer (`/view/`) matching the website editorial design, enforcing `connect-src 'none'` + Trusted Types, supporting local `report.json` upload/drag-drop, and passing Readability Lab's own accessibility and typography checks.

**Typography**
- Render measured numbers in two voices across the site, `/view/`, `report.html`, workbench, extension popup and page controls. Large display stats use system UI figures (SF Pro, Segoe UI, Roboto) at weight 600 (500 in dark mode) with near-zero tracking, muted arrows and units, and proportional lining figures. Live slider readouts and numeric table cells use system monospace with tabular figures. Prose numbers stay in the body font, and no web fonts are loaded.
- Comparison arrows are hidden from screen readers, which hear "to" instead; copied text keeps `3,613 → 5,065px`.
- `report.html` tags numeric cells (including `N of M`) and shows contrast colour pairs as code.

**Verified:** build, typecheck, 81 unit tests, 113 Chromium tests, evidence and package checks, Firefox extension lint (0 errors, 4 warnings), all on macOS arm64 with Node 24.13.1. **Approximate:** 200% zoom, font availability. **Untested:** Firefox and WebKit runtime, Safari, screen readers, reading performance with participants.

## 0.2.0 — 2026-12-14

A credibility release. Verdicts now depend on what was actually measured, and every scientific statement is easier to check. Reports, recipes, profiles and sessions from 0.1.x still load: the only format changes are new optional fields. Findings can change on the same page, because checks that used to pass silently now report needs-review.

**Measurement**
- Buttons, labels and form text are sampled for contrast. Contrast and content loss are judged in every scenario, not only at baseline.
- Sampling limits (elements, failing samples, spacing checks) are reported instead of ending the scan silently. A failure past element 400 is no longer dropped.
- Text that disappears at 320 CSS px or under 200% zoom becomes needs-review and is named; the scenario is not reported as a pass.
- The content fingerprint covers headings and action labels, so pages that offer different choices are not comparable.

**Comparison**
- A finding is resolved only when its check ran again under the same conditions and passed. Disabling a rule, changing the policy, or making a sample unmeasurable (for example with a gradient) no longer counts as a fix.

**Evidence registry 2026.12.0** (43 sources, 72 claims, 9 gaps)
- `C-SPACE-001` now states that letter and word spacing changed together. `C-FONT-002` no longer claims that matched x-height removed a difference.
- Added counterevidence on letter spacing for children, and closed GAP-002 and GAP-003.
- Claims that rest only on the unpublished synthesis are labelled as project decisions.
- `pnpm evidence:check` rejects retracted sources, broken gap links and changed statements without a revision bump.

**Workbench and extension**
- Extension presets respect "this site only".
- A pasted draft survives a trip to the evidence atlas. A 100% preview is available, and votes record the preview scale (`previewScale`).
- A vote that could not be saved says so. Japanese and Arabic samples no longer export Latin line-length guidance.

**API**
- `analyzePerformance` and related experiment helpers are marked experimental. A simulation of identical conditions showed that the decision rule often reports differences that come from timing noise.

**Website**
- New homepage, plus a static evidence index with stable claim links generated from the registry.

**Verified:** build, typecheck, 66 unit tests, 104 Chromium tests, evidence and package checks, Firefox extension lint (0 errors, 4 warnings), all on macOS arm64 with Node 24.13.1. **Approximate:** 200% zoom, font availability. **Untested:** Firefox and WebKit runtime, Safari, screen readers, reading performance with participants.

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
