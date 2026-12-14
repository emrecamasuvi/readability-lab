# Color palettes

The website targets **7:1 for reading text** in light and dark mode. Only large display headings use translucent secondary ink. The palette test composites that ink over each panel and enforces a 4.5:1 target for large headings. The extra-contrast preference restores solid headings. The extension and workbench retain their 7:1 text target.

Highlighter lime marks the specimen and live measures. Citation blue identifies the research index and toolkit. Red pencil marks checks and limitations. The stroke behind the specimen becomes translucent on dark surfaces. Highlighted labels retain a solid lime background with carbon ink. Actions use neutral surfaces. See [the palette tests](../tests/unit/palette.test.ts).

| Palette | Colors | Check in the tool |
|---|---|---|
| Website (light) | page `#fdfcf8`, panel `#f4f0e6`, media `#e9e3d5`, headline `#17150f`, reading text `#47413a`, citation `#3550c8`, pencil `#b83a14` | [open](https://thishueshallpass.clearleft.com/?colors=fdfcf8%2Cf4f0e6%2Ce9e3d5%2C17150f%2C47413a%2C3550c8%2Cb83a14) |
| Website (dark) | page `#0d0c0a`, panel `#171512`, media `#211e19`, headline `#f1ebdf`, reading text `#c5bdae`, citation `#93a8f4`, pencil `#ff8a6b` | [open](https://thishueshallpass.clearleft.com/?colors=0d0c0a%2C171512%2C211e19%2Cf1ebdf%2Cc5bdae%2C93a8f4%2Cff8a6b) |
| Workbench & extension (light) | text `#1b1b1b`, background `#ffffff`, panel `#f6f7f9`, muted `#525252`, accent `#014abb`, warn `#774702`, fail `#a5130f`, ok `#0d5f2a` | [open](https://thishueshallpass.clearleft.com/?colors=1b1b1b%2Cffffff%2Cf6f7f9%2C525252%2C014abb%2C774702%2Ca5130f%2C0d5f2a) |
| Workbench & extension (dark) | text `#e6e3de`, background `#16181b`, panel `#1f2226`, muted `#b0b0b0`, accent `#8ab4f8`, accent ink `#0b1b33`, warn `#f0b35a`, fail `#fa9289`, ok `#81c995` | [open](https://thishueshallpass.clearleft.com/?colors=e6e3de%2C16181b%2C1f2226%2Cb0b0b0%2C8ab4f8%2C0b1b33%2Cf0b35a%2Cfa9289%2C81c995) |

## Adjustments made (2026-11-12)

| Was | Now | Why | OKLCH L (hue kept) |
|---|---|---|---|
| `#e2552f` | `#d0441c` | White glyph on the wipe handle was 3.8:1, below AA | 0.632 → 0.582 |
| `#0b57d0` | `#014abb` | Light accent: 6.4:1 on white, 6.0:1 on panel | 0.495 → 0.450 |
| `#8a5300` | `#774702` | Light warn: 6.3:1 | 0.494 → ~0.45 |
| `#b3261e` | `#a5130f` | Light fail: 6.5:1 | 0.501 → ~0.47 |
| `#1e6b35` | `#0d5f2a` | Light ok: 6.5:1 | 0.468 → ~0.43 |
| `#555555` | `#525252` | Light muted: exactly 7.0:1 on panel; margin added | 0.450 → 0.440 |
| `#f28b82` | `#fa9289` | Dark fail on panel: 6.7:1 | 0.745 → 0.767 |

Reader themes (`THEMES` in `@camasuvi/readability-lab-core`) are covered by the core unit tests: text ≥ 7:1 and links ≥ 4.5:1. The light-theme link now uses `#014abb`.

Fixtures in `fixtures/` imitate third-party pages and keep their own colors on purpose.
