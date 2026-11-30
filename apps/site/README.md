# Project website

Live at **https://camasuvi.net/readability/**. It is deployed from `main` after CI passes (Cloudflare Workers static assets, configured in `wrangler.jsonc`); see "Deploy pipeline" below. `pnpm -C apps/site deploy` does a full deploy, including routes, from a machine whose wrangler login can administer the account.

`index.html` is a single self-contained page: inline CSS and JS, system fonts, no external requests. `pnpm build` (or `pnpm -C apps/site build`) writes a minified `dist/` with the responsive WebP/JPEG screenshots and a `_headers` file for long-lived asset caching and a strict CSP. `pnpm start` at the repo root serves it at http://localhost:4330 next to the workbench and demos (caching off, so a rebuild shows on reload). To preview with gzip and production cache headers:

```sh
pnpm -C apps/site build
node scripts/serve.mjs apps/site/dist 4330
```

Lighthouse 12 (2026-11-12, mobile and desktop) scores 100 in performance, accessibility, best practices and SEO. On mobile, LCP is 0.8 s, CLS is 0 and the initial transfer is 17 KiB; images load lazily. The palette is documented in `docs/palette.md`.

It dogfoods the toolkit:
- **Draggable column:** the hero column is resizable, and each rendered line's character count is charted in the margin against the 50–75 band.
- **X-ray (button; Esc closes):** outlines every rendered line on the page with its character count and badges each block's WCAG contrast. This is a simplified in-page version of the inspector.
- **Stress test (button):** applies the WCAG 1.4.12 spacing overrides page-wide and reports any container that cuts off text.
- **Before/after wipe:** real screenshots of a live article (tip.org.tr) before and after a recipe, from `examples/real-page` (`assets/tip-*`). Drag anywhere on the image, or use the range input.
- **Self-check:** the page passes `rlab check` at desktop, tablet and phone with no accessibility failures and no needs-review items. Body text meets the 7:1 target.

To re-check after edits:

```sh
node packages/cli/bin/rlab.mjs check apps/site/index.html --selector main --scenarios all --out reports/site
```

Numbers shown on the page (real-page deltas, test counts, registry counts) come from `examples/real-page/` and `docs/SUPPORT.md`. Update them together.

Accessibility notes:
- Column width uses a native range input; the drag handle is a pointer shortcut for the same value.
- There are no single-character keyboard shortcuts (WCAG 2.1.4).
- Supports forced-colors (Windows High Contrast) and `prefers-contrast: more`.
- Respects reduced motion.
- Below-the-fold sections use `content-visibility: auto` with remembered sizes.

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
