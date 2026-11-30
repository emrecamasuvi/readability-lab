# @camasuvi/readability-lab-inspector

Runs inside a page (content script, iframe, Playwright, devtools) and returns `Observation[]` for the reading region: rendered line lengths, typography, contrast, clipping and reflow. How each number is measured: [measurement method](https://github.com/emrecamasuvi/readability-lab/blob/main/docs/measurement-method.md).

```sh
npm install @camasuvi/readability-lab-inspector
```

```ts
import { inspect, inspectWithTextSpacing, applySettings, findRegion } from "@camasuvi/readability-lab-inspector";
const { observations, region } = inspect({ selector: "article" });
```

`@camasuvi/readability-lab-inspector/iife` is a single classic script that defines `ReadabilityLabInspector`, for injection with Playwright's `page.addScriptTag`. To measure pages you do not control, use [`@camasuvi/readability-lab-cli`](https://www.npmjs.com/package/@camasuvi/readability-lab-cli): it installs the inspector where the page cannot replace it.

Browser code. Apache-2.0.
