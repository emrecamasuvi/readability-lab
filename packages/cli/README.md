# @camasuvi/readability-lab-cli

`rlab`: measure how text reads on a page in a real browser, and gate CI on the result. Part of [Readability Lab](https://github.com/emrecamasuvi/readability-lab).

```sh
npm install --save-dev @camasuvi/readability-lab-cli
npx @camasuvi/readability-lab-cli check https://example.com --out reports/demo
```

On first CLI run, `rlab` automatically downloads the matching Playwright Chromium headless shell (~110 MB) if it is not cached yet, streaming progress to `stderr`. Set `RLAB_SKIP_BROWSER_DOWNLOAD=1` (or `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`) to disable automatic downloads. For CI, Docker, or Linux system libraries, run `rlab install-browser --with-deps`. The programmatic library never auto-downloads.

Installed globally (`npm install -g`), the command is `rlab`. Without installing, run `npx -y @camasuvi/readability-lab-cli`. Add `--selector <css>` to measure one region of the page.

- `rlab inspect <url|file>` measures the reading region and writes `report.json`, `report.md` and `report.html`.
- `rlab check <url|file>` also runs WCAG 1.4.12 text spacing, 1.4.10 reflow at 320 CSS px and a 200% zoom approximation, then applies your policy. Add `--share-link` to print a client-side `#hash` summary URL.
- `rlab share <report.json>` encodes a saved report into a zero-server `#hash` summary link (`https://camasuvi.net/readability/view/#v1.…`). Text samples and URL query strings are stripped by default; pass `--include-text` to include them.
- `rlab install-browser [--browser chromium|firefox|webkit] [--with-deps]` downloads the matching Playwright browser explicitly.
- `rlab compare <before.json> <after.json>` says what changed and whether the two runs are comparable.
- `rlab recipe css|tokens|spec|validate <recipe.json>`, `rlab claims`, `rlab claim <ID>`.

Run `rlab --help` for every option.

Exit codes: 0 ok · 1 policy failure · 2 usage error · 3 the page could not be inspected as requested (browser, navigation, HTTP error, missing region). Heuristic deviations never fail a build by default; only performed accessibility checks do.

As a library, with Playwright:

```ts
import { inspectUrl, inspectPage } from "@camasuvi/readability-lab-cli";
const { report } = await inspectUrl({ target: "http://localhost:3000/docs", selector: "main", scenarios: ["text-spacing", "reflow-320"] });
```

CI setup: [docs/ci.md](https://github.com/emrecamasuvi/readability-lab/blob/main/docs/ci.md). Automated checks cover only what the report lists as performed; they are not a WCAG certification.

Node 20 or later. Apache-2.0.
