# @camasuvi/readability-lab-inspector

Runs inside a page (content script, iframe, Playwright, devtools) and returns `Observation[]` for the reading region: rendered line lengths, typography, contrast, clipping and reflow. How each number is measured: [measurement method](https://github.com/emrecamasuvi/readability-lab/blob/main/docs/measurement-method.md).

Internal workspace package; no longer published separately (last npm release 0.4.0, deprecated). Bundled into `@camasuvi/readability-lab-cli`, `-mcp` and `-controls`.

```ts
import { inspect, inspectWithTextSpacing, applySettings, findRegion } from "@camasuvi/readability-lab-inspector";
const { observations, region } = inspect({ selector: "article" });
```

The workspace build produces `dist/inspector.iife.js`, a single classic script that defines `ReadabilityLabInspector` for injection into inspected pages. To measure pages you do not control, use [`@camasuvi/readability-lab-cli`](https://www.npmjs.com/package/@camasuvi/readability-lab-cli): it bundles and installs the inspector where the page cannot replace it.

Browser code. Apache-2.0.
