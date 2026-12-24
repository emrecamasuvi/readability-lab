# Privacy

Readability Lab is designed so that core reading features never send reading content anywhere.

| Surface | What stays local | Network |
|---|---|---|
| Extension | Profile, per-site preferences and options live in `storage.local`. Inspection and reader view run in the page. | The extension sends nothing. Extension pages use CSP `connect-src 'none'`, and no remote code is loaded. Reader view copies same-origin images the page has already decoded from memory, as data URLs. Cross-origin, unloaded or lazy images, video and audio become links, so opening reader view makes no new requests. An e2e test covers this, including a `Cache-Control: no-store` image. Links you click navigate as usual. |
| Workbench | Pasted text and local files are sanitized: scripts, forms, form controls, frames and media are removed. They render in sandboxed previews (`allow-same-origin allow-scripts` only, so no forms, popups or top-level navigation) with CSP `default-src 'none'; form-action 'none'`. Preferences are kept in `localStorage`. | Static assets from the same origin only. Share links contain settings, toggles and a sample id, never pasted or local content. An e2e test checks that a pasted form cannot submit. |
| Controls | The profile lives in the publisher page's `localStorage`. | None. The component makes no requests except an optional `recipe-src` that the publisher sets. |
| CLI / MCP | Reports, screenshots and calibration are written to local files. | Only the pages you ask it to open, plus—on first CLI run when the matching Playwright browser is missing—a one-time download of that browser build from Playwright's download CDN (or `PLAYWRIGHT_DOWNLOAD_HOST` if set). Plain binary download; no page content, reports or telemetry are sent. Set `RLAB_SKIP_BROWSER_DOWNLOAD=1` (or `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`) to disable. The library and MCP server never auto-download. |
| Report share links (`/view/`) | Report summaries live in the `#v1.…` URL fragment and are decoded locally in your browser; local `report.json` files dropped on the page are read locally. | Zero network requests beyond loading the static viewer page itself. Browsers never send the `#` fragment to the server. |
| Ephemeral reader (`/read/`) | Pasted or dropped Markdown and HTML stay in memory in the current tab only. Nothing is written to storage, cookies, URL fragments or document title, and `pagehide` clears the tab. | Zero network requests beyond loading the static page itself (`connect-src 'none'`). Remote images, audio and video are never fetched and appear as plain links; only base64 raster `data:` images render inline. |

**Sharing**
- Saved profile files and share codes contain settings only. The extension's export drops the site list unless you choose otherwise in code.
- The extension does not send your profile to page-embedded controls unless you enable that option, because pages could use your settings to recognise you. When enabled, a page receives only the settings that apply on that site: no site list, no region selectors, no stable identifier and no timestamps. An e2e test covers this.

**Personal experiments:** results stay in the browser unless you export them. Nothing is uploaded and nothing is used to infer a diagnosis.

**Reports:** text samples (80 characters per element) are omitted in privacy mode. Privacy mode is the default in the extension and the MCP server, and `--privacy` turns it on in the CLI.

**Report viewer links:** the `/view/` page at `https://camasuvi.net/readability/view/` can encode a compact summary of a `report.json` you drop onto it inside the `#v1.…` fragment of its own address. Browsers never send URL fragments to the server, and the viewer decodes them locally with `connect-src 'none'`. `file:` paths are reduced to the filename, URL credentials are always stripped, and text samples, page titles, and HTTP(S) query strings are stripped by default (including from operational error strings) unless you untick the viewer's removal option. Selectors, measurements, and finding titles remain in the summary. Summaries are unsigned and anyone holding the link can decode them; chat apps and browser history may retain the full URL. A `report.json` dropped onto the viewer is read in memory and never uploaded.
