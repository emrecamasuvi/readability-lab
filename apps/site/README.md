# Project website

Live at **https://camasuvi.net/readability/**. It is deployed from `main` after CI passes (Cloudflare Workers static assets, configured in `wrangler.jsonc`); see "Deploy pipeline" below. `pnpm -C apps/site deploy` does a full deploy, including routes, from a machine whose wrangler login can administer the account.

`index.html` uses inline CSS and JS, self-hosted variable fonts (Atkinson Hyperlegible Next and Literata under `font-src 'self'`), original SVG letterforms and local WebP images. It makes no external requests. `pnpm build` (or `pnpm -C apps/site build`) writes a minified `dist/` with the responsive WebP/JPEG screenshots, local WOFF2 fonts and a `_headers` file for asset caching and a strict CSP. `pnpm start` at the repo root serves it at http://localhost:4330 next to the workbench and demos (caching off, so a rebuild shows on reload). To preview with gzip and production cache headers:

```sh
pnpm -C apps/site build
node scripts/serve.mjs apps/site/dist 4330
```

The [design guide](DESIGN.md) covers the page sequence, breakpoints and control states. The site follows the system colour scheme. The [palette](../../docs/palette.md) distinguishes reading text from large display headings. The toolkit photograph shows the workbench in dark mode with the Balanced preset selected. Previous Lighthouse scores predate this redesign.

## Reading and checking the page

- **Type specimen:** compare three drawings of a lowercase g against the same x-height, baseline and descender guides. The controls change only the illustration.
- **Column width** can be adjusted by dragging the handle or using the keyboard slider. The displayed width tracks the available space in half-em steps. The margin chart distinguishes paragraph endings from the full lines used for the median.
- **X-ray** outlines rendered lines and estimates the lowest contrast among text runs in each sampled block, including inline emphasis. It is a simplified version of the inspector. Press Escape to close it.
- **Stress test (button):** applies the WCAG 1.4.12 spacing overrides page-wide and reports any container that cuts off text.
- **Before/after wipe:** real screenshots of a live article (tip.org.tr) before and after a recipe, from `examples/real-page` (`assets/tip-*`). Drag anywhere on the image, or use the range input.
- **Research questions** open short answers that link to specific records such as `evidence/#C-LH-003`. The build generates a script-free index from the registry with stable claim IDs, source review labels and related findings by title.

To re-check after edits:

```sh
node packages/cli/bin/rlab.mjs check apps/site/dist/index.html --selector main --scenarios all --out reports/site
```

The build fills version and count placeholders from the evidence registry. Real-page deltas describe the dated captures in `examples/real-page/`. Review those reports separately from the current self-check.

Accessibility notes:
- Column width uses a native range input; the drag handle is a pointer shortcut for the same value.
- There are no single-character keyboard shortcuts (WCAG 2.1.4).
- Supports forced-colors (Windows High Contrast) and `prefers-contrast: more`.
- Respects reduced motion.
- The live column adapts its width control to the space available on phones.

## Deploy pipeline

A push to `main` runs CI. When CI passes, `.github/workflows/deploy-site.yml` builds the site, uploads it as a new Worker version and sends all traffic to it, then checks the live page and one asset. A commit that fails CI is never published.

Routes are not part of that pipeline. The two routes in `wrangler.jsonc` (`camasuvi.net/readability` and `camasuvi.net/readability/*`) were applied once by an account admin. After changing them, an admin logged in to wrangler runs:

```sh
pnpm -C apps/site exec wrangler triggers deploy
```

## Deploy credential

The deploy uses one Cloudflare **account-owned** API token, `github-production-deploy`. Its only permission is Editor on the single Worker `readability-lab-site`. It has no permission on the `camasuvi.net` zone, so it cannot add or change routes. It is stored as the `CLOUDFLARE_API_TOKEN` secret of the GitHub `production` environment, which only the `main` branch may use.

`.github/workflows/check-cloudflare-token.yml` runs every Monday. It opens one issue titled "Rotate Cloudflare deployment token" when the token is invalid or expires within 30 days. If Cloudflare cannot be reached, the run fails without opening an issue. GitHub pauses scheduled workflows after 60 days without repository activity, so keep a calendar reminder as well.

To rotate:
1. Cloudflare dashboard → Manage account → Account API tokens → Create Token. Scope: Specified Workers → `readability-lab-site` → Individual Workers: Editor. Nothing else. Expiry: 180 days.
2. GitHub → Settings → Environments → production → update `CLOUDFLARE_API_TOKEN`.
3. Run the "Check Cloudflare token" and "Deploy website" workflows on `main`; both must pass.
4. Delete the old token in Cloudflare.

To deploy another Worker from this repository, add it to the same token's Workers list. Do not create a second secret.
