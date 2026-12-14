# @camasuvi/readability-lab-core

DOM-free foundation shared by every [Readability Lab](https://github.com/emrecamasuvi/readability-lab) interface: formats, presentation logic, WCAG contrast maths, rules, reports and the evidence registry.

Internal workspace package; no longer published separately (last npm release 0.4.0, deprecated). Bundled into `@camasuvi/readability-lab-cli`, `-mcp` and `-controls`.

- **Formats** (Zod; [JSON Schemas](https://github.com/emrecamasuvi/readability-lab/tree/main/schemas)): `Profile`, `Recipe`, `Report`, `Policy`, `Observation`, `Finding`, `Claim`, `Source`, `EvidenceRegistry`, `PreferenceSession`, `PerformanceExperiment`.
- **Presentation:**
  - `PRESETS`, `THEMES`, `FONT_STACKS`;
  - `resolvePresentation` (publisher recipe < reader profile < per-site; protects needs and site-off);
  - `applyPreset`, `applySitePreset`, `importProfile`/`exportProfile`, `encodeSettings`/`decodeSettings`;
  - `toCss`, `recipeToCss`, `recipeToTokens` (DTCG), `designSpec`.
- **Contrast:** `parseColor`, `contrastRatio`, `isLargeText`, `contrastThresholds` (WCAG 2.x, unrounded).
- **Rules and reports:** `RULES`, `evaluate`, `gate`, `buildReport`, `compareReports`, `reportToMarkdown`, `comparisonToMarkdown`.
- **Evidence:** `getRegistry`, `getClaim`, `searchClaims`, `dependentsOfClaim`, `staleClaimReferences`, `QUESTIONS`. Also at `@camasuvi/readability-lab-core/evidence`.
- **Experiments:** `planExploration`, `planConfirmation`, `preferencePairs`, `summarizePreferences`. The experimental `analyzePerformance` heuristic can report a winner by chance. It does not independently establish fresh passages, separate sessions or complete comprehension data. Keep its output out of recommendations.

```ts
import { createProfile, resolvePresentation, toCss } from "@camasuvi/readability-lab-core";
const profile = createProfile({ settings: { fontSizePx: 20 }, needs: ["fontSizePx"] });
const { settings } = resolvePresentation({ recipe, profile, viewportWidth: 390 });
const css = toCss(settings, { scope: "article", charsPerCh: recipe.calibration?.charsPerCh ?? null });
```

Node 20 or later. Apache-2.0; evidence text CC BY 4.0 (see `LICENSE-CONTENT.md`).
