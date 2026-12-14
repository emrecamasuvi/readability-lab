# CI and pull-request integration

`rlab check` inspects a page in a real browser, applies a project policy, and exits with:

- `0` when the policy passes or only warns;
- `1` when the policy fails;
- `3` when the page could not be inspected as requested, for example a wrong selector or a navigation error. This is kept separate so a broken check can't look like a pass.

```sh
rlab check http://localhost:4173/docs/getting-started --selector "main .prose" \
  --policy readability-lab.policy.json --scenarios all --screenshots --out reports/getting-started
```

A completed scenario means the browser ran the check. Inspect the findings and coverage to see which rules ran, what they measured and what remains uncertain. Exit 0 can include `needs-review` for missing text, unsupported backgrounds or partial coverage. Include `needs-review` and `unsupported-check` in `failOn` if your project requires manual review before merging.

## Policy

See [`readability-lab.policy.json`](../readability-lab.policy.json) and the [policy schema](../schemas/policy-1.schema.json).

- `failOn` defaults to `["accessibility-failure"]`. Heuristic deviations, such as line length or font size outside the starting ranges, never fail a build unless you add `heuristic-deviation` to `failOn` on purpose.
- `conformanceTarget: "AAA"` makes 7:1 contrast a failure instead of a heuristic.
- `exceptions` need a `reason` and a `reviewBy` date.
  - An exception with a `selector` applies only to elements that selector matches in the browser during the run.
  - After `reviewBy` the exception stops excusing the finding, and the gate reports it as expired.

## GitHub Actions

[`docs/examples/reading-check.workflow.yml`](examples/reading-check.workflow.yml) is a template to copy into your own site's `.github/workflows/` and adapt (it does not run in this repository). It builds a site, serves it, runs `rlab check` on a list of pages, and uploads `reports/` (JSON, Markdown, HTML and screenshots) as an artifact. It also writes the Markdown summary to the job summary for reviewers.

To compare a branch with its base, run the same command on both builds with the same selector and viewport, then run `rlab compare base/report.json head/report.json`. Read `conditionDifferences` even when individual fixes have evidence. The overall `comparable` flag and a rule's result answer different questions. A changed policy can affect one rule while leaving another unchanged.

- `findingsUntested` identifies earlier findings whose scenario was missing or ran under different conditions.
- `findingsUnverified` gives the reason an earlier finding could not be confirmed as fixed, for example a disabled rule or an unresolved background.
- `findingsResolved` requires supporting follow-up measurements. Changing a solid background to a gradient can make contrast unknown. That alone cannot confirm a fix. An overflow fix also needs a measured follow-up. A missing or truncated list of affected elements, or scrolling without an identified cause, leaves an earlier element finding unverified.

For interactive pages also check the available actions, keyboard path and feedback. Even identical visible text can lead to different outcomes.

## Playwright tests

```ts
import { expect, test } from "@playwright/test";
import { inspectPage } from "@camasuvi/readability-lab-cli";
test("the browser measured the docs region", async ({ page }) => {
  await page.goto("/docs/getting-started");
  const { observations } = await inspectPage(page, { selector: "main .prose" });
  expect(observations.some((o) => o.metric === "layout.cpl" && typeof o.value === "number")).toBe(true);
});
```

Automated results describe the checks performed. They are not a WCAG certification; see the "Not performed" section in every report.
