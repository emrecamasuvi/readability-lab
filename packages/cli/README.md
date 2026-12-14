# @camasuvi/readability-lab-cli

`rlab`: measure how text reads on a page in a real browser, and gate CI on the result. Part of [Readability Lab](https://github.com/emrecamasuvi/readability-lab).

```sh
npm install --save-dev @camasuvi/readability-lab-cli
npx -y playwright@1.65.0 install chromium
npx @camasuvi/readability-lab-cli check https://example.com --out reports/demo
```

The browser build must match the Playwright version the CLI depends on, so the install command names it. If your project already depends on another Playwright version, run that command outside the project. When the browser is missing, the CLI prints the exact install command for its own Playwright.

Installed globally (`npm install -g`), the command is `rlab`. Without installing, run `npx -y @camasuvi/readability-lab-cli`. Add `--selector <css>` to measure one region of the page.

- `rlab inspect <url|file>` measures the reading region and writes `report.json`, `report.md` and `report.html`.
- `rlab check <url|file>` also runs WCAG 1.4.12 text spacing, 1.4.10 reflow at 320 CSS px and a 200% zoom approximation, then applies your policy.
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
