# Release process

Releases are prepared locally and published only with separate authorization.

1. **Verify:** `pnpm verify` (includes `pnpm packages:check`, which inspects the npm tarballs), then `pnpm -C apps/extension lint:firefox`. Update `docs/SUPPORT.md` with the date, browser versions and results.
2. **Evidence:** bump `registryVersion` (`YYYY.MM.patch`) when claims change. Then run `pnpm evidence:check` and `pnpm schemas`.
3. **Versions:** bump `version` only in changed packages among `packages/cli`, `packages/mcp` and `packages/controls` (and `apps/extension/package.json` for an extension release, or `apps/workbench/package.json` for the workbench). Never bump `packages/core` or `packages/inspector`. When `core` or `inspector` changes, bump every published package (and app being released) whose bundled behaviour changed; when `cli` library code changes, bump `mcp` as well since `mcp` bundles it. Builds inject `__RL_VERSION__` from `package.json`, and the extension build merges `version` into `manifest.json`, so there is nothing to edit in `version.ts` or `manifest.base.json`.
4. **Packages:** run `pnpm build` (or `pnpm --filter <pkg>... build` so internal declarations are rebuilt first), then `pnpm packages:check`, then `pnpm -r publish --access public --dry-run` to inspect the tarballs. pnpm skips private packages and versions already on npm; `publishConfig.exports` points to `dist/`. Tag releases per package (for example `cli-v0.5.0`, `mcp-v0.5.0`, `controls-v0.4.1`; existing `v*` tags stay).
5. **Extension:** `pnpm -C apps/extension package` produces `apps/extension/dist/readability-lab-{chromium,firefox}-<version>.zip`, each with its `LICENSE`, `NOTICE` and `THIRD-PARTY-LICENSES.txt`.
   - Never upload the `-test` builds; they carry broad host permissions for automation.
6. **Workbench:** `pnpm -C apps/workbench build` produces a static site in `apps/workbench/dist`, deployable to any static host.
7. **Notes:** update `CHANGELOG.md` using a heading listing the released packages and versions (for example `## cli 0.5.0 · mcp 0.5.0 · controls 0.4.1 — YYYY-MM-DD`). List what was verified, what is approximate and what is untested.

Store submission checklist:
- **Permissions justification:** `activeTab`, `scripting`, `storage`; optional per-site host access.
- **Privacy:** no data collection. The Firefox manifest declares `data_collection_permissions: none`.
- **No remote code.**
- Screenshots come from the workbench and the e2e artifacts.
