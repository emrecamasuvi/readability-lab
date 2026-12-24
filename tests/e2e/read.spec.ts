// Ephemeral Markdown & HTML reader (/read/): strict CSP + Trusted Types, zero persistence,
// zero external requests, light/dark theme compliance, accessibility & Readability Lab dogfooding.
import { expect, test, type Locator } from "@playwright/test";
import { inspectUrl } from "../../packages/cli/dist/index.js";
import { contrastRatio, parseColor } from "../../packages/core/src/color.js";

const SITE = "http://localhost:4330/";
const READ = `${SITE}read/`;

function dispatchPaste(input: Locator, plain: string, html: string): Promise<boolean> {
  return input.evaluate((el, payload) => {
    const event = new ClipboardEvent("paste", { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    // Firefox creates its own DataTransfer for a synthetic ClipboardEvent.
    event.clipboardData!.setData("text/plain", payload.plain);
    event.clipboardData!.setData("text/html", payload.html);
    return el.dispatchEvent(event);
  }, { plain, html });
}

test.describe("ephemeral Markdown & HTML reader (/read/)", () => {
  test("is reachable from the main site nav and runs under strict CSP + Trusted Types with zero extra requests", async ({ page }) => {
    const problems: string[] = [];
    const extraRequests: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error" || /Content Security Policy|TrustedHTML|Trusted Type/i.test(m.text())) problems.push(m.text());
    });
    page.on("pageerror", (e) => problems.push(String(e)));

    await page.goto(SITE);
    await page.locator("header nav").getByRole("link", { name: "Read your text" }).click();
    await expect(page).toHaveURL(READ);
    await expect(page.locator("main.reader")).toHaveAttribute("data-state", "empty");
    await page.evaluate(() => document.fonts.ready);

    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
    expect(csp).toMatch(/require-trusted-types-for 'script'/);
    expect(csp).toMatch(/trusted-types 'none'/);
    expect(csp).toMatch(/connect-src 'none'/);
    expect(csp).toMatch(/font-src 'self'/);

    page.on("request", (req) => {
      extraRequests.push(req.url());
    });

    await page.getByRole("button", { name: "Try a sample" }).click();
    await expect(page.locator("main.reader")).toHaveAttribute("data-state", "reading");
    await expect(page.locator("article.doc-prose h1")).toHaveText("Reading long text on a screen");
    await expect(page.locator("#reader-readout")).toContainText(/ch\/line/);
    await expect(page.locator("#reader-readout")).toContainText(/words/);

    // Verify Atkinson body + Literata heading pairing and top-level Font switcher in Aa panel
    expect(await page.locator("article.doc-prose").evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/Atkinson Hyperlegible Next/);
    expect(await page.locator("article.doc-prose h1").evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/Literata/);
    await page.getByRole("button", { name: /Aa, reading settings/ }).click();
    await expect(page.getByRole("button", { name: "Atkinson", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Literata", exact: true }).click();
    expect(await page.locator("article.doc-prose").evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/Literata/);
    await page.getByRole("button", { name: "Atkinson", exact: true }).click();
    await page.getByRole("button", { name: "Close settings" }).click();

    // Pasting italic Turkish / Latin-Ext text must trigger zero post-load font requests
    await page.getByRole("button", { name: "← Edit" }).click();
    await page.locator("#reader-input").fill("# Başlık ve Özet\n\n*Türkçe eğik metin: ğüşiöç — ĞÜŞİÖÇ, Łuniewska 2022.*");
    await page.getByRole("button", { name: "Read", exact: true }).click();
    await expect(page.locator("article.doc-prose em")).toContainText("ğüşiöç");

    expect(problems).toEqual([]);
    expect(extraRequests).toEqual([]);
  });

  test("neutralizes hostile HTML with zero console errors, zero network leaks, and zero storage/URL/title leaks", async ({ page }) => {
    const problems: string[] = [];
    const externalReqs: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error" || /Content Security Policy|TrustedHTML|Trusted Type/i.test(m.text())) problems.push(m.text());
    });
    page.on("pageerror", (e) => problems.push(String(e)));

    await page.goto(READ);
    await page.evaluate(() => document.fonts.ready);
    page.on("request", (req) => {
      externalReqs.push(req.url());
    });

    const hostile = `<!doctype html>
      <html>
        <head><title>Secret Draft Title</title><style>body{background:red}</style><script>window.__xss=1</script></head>
        <body>
          <h1 id="sec" style="color:red" onclick="window.__xss=2">Private Heading</h1>
          <div>First block with <a href="javascript:window.__xss=3">bad link</a> and <a href="#sec">jump</a>.</div>
          <div>Second block with <img src="https://tracker.invalid/pixel.png" alt="Tracking pixel"> and <a href="https://example.com/ok">safe link</a>.</div>
          <iframe src="https://evil.invalid/"></iframe>
          <form action="https://evil.invalid/"><input value="secret"><button>Submit</button></form>
        </body>
      </html>`;

    await page.locator("#reader-input").fill(hostile);
    await expect(page.locator("#reader-detected")).toContainText("Detected HTML");
    await page.getByRole("button", { name: "Read", exact: true }).click();
    await expect(page.locator("main.reader")).toHaveAttribute("data-state", "reading");

    // No XSS executed, no external requests, no forbidden elements
    expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
    expect(await page.locator("article.doc-prose script, article.doc-prose style, article.doc-prose iframe, article.doc-prose form, article.doc-prose img").count()).toBe(0);
    expect(await page.locator('article.doc-prose a[href^="javascript:"]').count()).toBe(0);
    await expect(page.locator("article.doc-prose .doc-media")).toContainText("Tracking pixel");
    await expect(page.locator('article.doc-prose a[href="https://example.com/ok"]')).toHaveAttribute("target", "_blank");
    await expect(page.locator('article.doc-prose a[href="https://example.com/ok"]')).toHaveAttribute("rel", /noopener/);

    // Adjacent <div> blocks became separate paragraphs
    await expect(page.locator("article.doc-prose p")).toHaveCount(2);

    // Internal hash link scrolls & focuses without changing location.hash
    const hashBefore = await page.evaluate(() => location.hash);
    const jump = page.locator("article.doc-prose a[data-hash-target]");
    // The browser's context menu uses the href directly, bypassing click handlers.
    await expect(jump).toHaveAttribute("href", /^#doc-\d+$/);
    await jump.click();
    expect(await page.evaluate(() => location.hash)).toBe(hashBefore);
    await expect(page.locator("article.doc-prose h1")).toBeFocused();

    // Ephemeral invariants: fixed title, zero storage, zero cookies, reload clears everything
    expect(await page.title()).toBe("Paste & read · Readability Lab");
    const persisted = await page.evaluate(() => ({
      ls: localStorage.length,
      ss: sessionStorage.length,
      cookies: document.cookie,
      url: location.href,
    }));
    expect(persisted.ls).toBe(0);
    expect(persisted.ss).toBe(0);
    expect(persisted.cookies).toBe("");
    expect(persisted.url).toBe(READ);

    expect(externalReqs).toEqual([]);

    await page.reload();
    await expect(page.locator("main.reader")).toHaveAttribute("data-state", "empty");
    await expect(page.locator("#reader-input")).toHaveValue("");

    expect(problems).toEqual([]);
  });

  test("supports Escape, browser Back, Clear, and file drag-and-drop cleanly", async ({ page }) => {
    await page.goto(READ);
    const md = "# My Ephemeral Note\n\nThis stays in memory only.\n\nSecond paragraph with **emphasis** and `inline code`.";
    await page.locator("#reader-input").fill(md);
    await page.getByRole("button", { name: "Read", exact: true }).click();
    await expect(page.locator("main.reader")).toHaveAttribute("data-state", "reading");

    // Open settings panel, then Esc closes settings first (focuses Aa)
    const aa = page.getByRole("button", { name: /Aa, reading settings/ });
    await aa.click();
    await expect(page.locator("#reader-settings")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#reader-settings")).toBeHidden();
    await expect(aa).toBeFocused();

    // Second Esc returns to Edit with text intact
    await page.keyboard.press("Escape");
    await expect(page.locator("main.reader")).toHaveAttribute("data-state", "empty");
    await expect(page.locator("#reader-input")).toHaveValue(md);
    await expect(page.locator("#reader-input")).toBeFocused();

    // Read again, then browser Back returns to Edit
    await page.getByRole("button", { name: "Read", exact: true }).click();
    await expect(page.locator("main.reader")).toHaveAttribute("data-state", "reading");
    await page.goBack();
    await expect(page.locator("main.reader")).toHaveAttribute("data-state", "empty");
    await expect(page.locator("#reader-input")).toHaveValue(md);

    // Clear wipes text immediately and Forward cannot restore wiped text
    await page.getByRole("button", { name: "Read", exact: true }).click();
    await page.getByRole("button", { name: "Clear" }).click();
    await expect(page.locator("main.reader")).toHaveAttribute("data-state", "empty");
    await expect(page.locator("#reader-input")).toHaveValue("");
    await page.goForward();
    await expect(page.locator("main.reader")).toHaveAttribute("data-state", "empty");

    // Starting from #sample, editing to user text, reading, then Edit/Back works on first try
    await page.goto(`${READ}#sample`);
    await expect(page.locator("main.reader")).toHaveAttribute("data-state", "reading");
    await page.getByRole("button", { name: "← Edit" }).click();
    await expect(page.locator("main.reader")).toHaveAttribute("data-state", "empty");
    await page.locator("#reader-input").fill("# Custom\n\nMy own text.");
    await page.getByRole("button", { name: "Read", exact: true }).click();
    await expect(page.locator("main.reader")).toHaveAttribute("data-state", "reading");
    await page.getByRole("button", { name: "← Edit" }).click();
    await expect(page.locator("main.reader")).toHaveAttribute("data-state", "empty");
    await expect(page.locator("#reader-input")).toHaveValue("# Custom\n\nMy own text.");

    // Emptying the sample restores Auto, so a rich paste can keep its formatting.
    await page.locator("#reader-input").fill("");
    await expect(page.getByRole("button", { name: "Auto", exact: true })).toHaveAttribute("aria-pressed", "true");
    await dispatchPaste(page.locator("#reader-input"), "Rich Title\nA short paragraph.", "<article><h1>Rich Title</h1><p>A <strong>short</strong> paragraph.</p></article>");
    await expect(page.locator("#reader-detected")).toContainText("HTML");
    await page.getByRole("button", { name: "Read", exact: true }).click();
    await expect(page.locator("article.doc-prose strong")).toHaveText("short");

    // pagehide wipes content from memory and DOM
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
    await expect(page.locator("main.reader")).toHaveAttribute("data-state", "empty");
    await expect(page.locator("#reader-input")).toHaveValue("");

    // Drag and drop a Markdown file
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(["# Dropped File\n\nBody paragraph here."], "note.md", { type: "text/markdown" }));
      window.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
    });
    await expect(page.locator("main.reader")).toHaveAttribute("data-state", "reading");
    await expect(page.locator("article.doc-prose h1")).toHaveText("Dropped File");
  });

  test("reads a Markdown tutorial with a collapsed HTML example and a following section", async ({ page }) => {
    await page.goto(READ);
    const source = [
      "# Tutorial", "", "[See example](#example)", "",
      "<details><summary>Notes</summary>", "",
      "## Example", "", "Use the `<head>` element.", "",
      "```html", "<html><head><title>Example</title></head></html>", "```", "",
      "</details>", "", "## Next steps", "", "Continue here.",
    ].join("\n");
    await page.locator("#reader-input").fill(source);
    await expect(page.locator("#reader-detected")).toContainText("Detected Markdown");
    await page.getByRole("button", { name: "Read", exact: true }).click();
    await expect(page.locator("article > h2")).toHaveText("Next steps");
    await expect(page.getByText("Continue here.")).toBeVisible();
    await expect(page.locator("article details pre")).toBeHidden();
    await page.getByRole("link", { name: "See example" }).click();
    await expect(page.locator("article details h2")).toBeFocused();
    await expect(page.locator("article details pre")).toHaveText("<html><head><title>Example</title></head></html>");
    await expect(page).toHaveURL(READ);
  });

  test("keeps an explicit format and lets the browser paste the source unchanged", async ({ page }) => {
    await page.goto(READ);
    const input = page.locator("#reader-input");
    for (const format of ["Markdown", "HTML"]) {
      const option = page.getByRole("button", { name: format, exact: true });
      await option.click();
      const source = format === "Markdown" ? "**Important**" : "<em>Important</em>";
      const nativePaste = await dispatchPaste(input, source, "<p>Clipboard wrapper</p>");
      expect(nativePaste).toBe(true);
      await expect(input).toHaveValue("");
      await expect(option).toHaveAttribute("aria-pressed", "true");
      // Synthetic paste events have no default insertion.
      await input.fill(source);
      await page.getByRole("button", { name: "Read", exact: true }).click();
      await expect(page.locator(format === "Markdown" ? "article strong" : "article em")).toHaveText("Important");
      await page.getByRole("button", { name: "Clear" }).click();
    }
  });

  test("keeps highlighted emphasis, links and code readable in both themes", async ({ page }) => {
    await page.goto(READ);
    await page.locator("#reader-input").fill('<p><mark><strong>Important</strong> <a href="https://example.com">link</a> <code>code</code></mark></p>');
    await page.getByRole("button", { name: "Read", exact: true }).click();
    const mark = page.locator("article mark");
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      const { background, colors } = await mark.evaluate((el) => ({
        background: getComputedStyle(el).backgroundColor,
        colors: Array.from(el.children, (child) => getComputedStyle(child).color),
      }));
      expect(colors).toHaveLength(3);
      for (const color of colors) expect(contrastRatio(parseColor(color)!, parseColor(background)!), colorScheme).toBeGreaterThanOrEqual(7);
    }
  });

  test("enables keyboard scrolling when a disclosure reveals wide content", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 860 });
    await page.goto(READ);
    const long = "abcdefghij".repeat(12);
    await page.locator("#reader-input").fill(
      `<details><summary>Examples</summary><pre>${long}</pre><table><tr><td>${long}</td></tr></table><pre>short</pre></details>`,
    );
    await page.getByRole("button", { name: "Read", exact: true }).click();
    const summary = page.locator("article summary");
    const regions = page.locator("article [role=region]");
    await expect(regions).toHaveCount(0);
    await summary.click();
    await expect(regions).toHaveCount(2);
    for (const region of await regions.all()) {
      await expect(region).toHaveAttribute("aria-label", /Scrollable (code block|table)/);
      await page.keyboard.press("Tab");
      await expect(region).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await expect.poll(() => region.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    }
    await summary.click();
    await expect(regions).toHaveCount(0);
  });

  test("honors system light/dark theme and manual override via color-scheme meta", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(`${READ}#sample`);
    await expect(page.locator("main.reader")).toHaveAttribute("data-state", "reading");

    const lightBg = await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
    expect(lightBg).toBe("rgb(253, 252, 248)");

    await page.getByRole("button", { name: /Aa, reading settings/ }).click();
    await expect(page.getByRole("button", { name: "System (Light)" })).toHaveAttribute("aria-pressed", "true");

    // Override to Dark while OS is Light
    await page.getByRole("button", { name: "Dark", exact: true }).click();
    expect(await page.locator('meta[name="color-scheme"]').getAttribute("content")).toBe("dark");
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe("rgb(13, 12, 10)");

    // Flip OS to Dark, revert to System, and verify System (Dark) label updates dynamically
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.getByRole("button", { name: "System (Dark)" })).toBeVisible();
    await page.getByRole("button", { name: "System (Dark)" }).click();
    expect(await page.locator('meta[name="color-scheme"]').getAttribute("content")).toBe("light dark");
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe("rgb(13, 12, 10)");

    // Override to Light while OS is Dark
    await page.getByRole("button", { name: "Light", exact: true }).click();
    expect(await page.locator('meta[name="color-scheme"]').getAttribute("content")).toBe("light");
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe("rgb(253, 252, 248)");
  });

  test("stays responsive with zero horizontal page overflow across 1440, 390, and 320px in light and dark", async ({ page }) => {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 860 });
        await page.goto(`${READ}#sample`);
        await expect(page.locator("main.reader")).toHaveAttribute("data-state", "reading");
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${colorScheme} ${width}px`).toBeLessThanOrEqual(0);
      }
      // Desktop non-overflowing table wrapper should NOT add an unnecessary tab stop
      await page.setViewportSize({ width: 1440, height: 860 });
      await page.goto(`${READ}#sample`);
      await expect(page.locator("main.reader")).toHaveAttribute("data-state", "reading");
      const wrap = page.locator("article.doc-prose .doc-table-wrap").first();
      await expect(wrap).not.toHaveAttribute("tabindex", "0");

      // Table wrapper becomes a keyboard-scrollable region when overflowing at 320px, and settings panel stays within 320px
      await page.setViewportSize({ width: 320, height: 860 });
      await expect(wrap).toHaveAttribute("tabindex", "0");
      await expect(wrap).toHaveAttribute("role", "region");
      await wrap.focus();
      await expect(wrap).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await expect.poll(() => wrap.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);

      await page.getByRole("button", { name: /Aa, reading settings/ }).click();
      await expect(page.locator("#reader-settings")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${colorScheme} 320px settings`).toBeLessThanOrEqual(0);
      await page.getByRole("button", { name: "Close settings" }).click();
      await expect(page.locator("#reader-settings")).toBeHidden();
    }
  });

  test("dogfoods Readability Lab's own accessibility and typography checks on /read/ in light and dark mode", async () => {
    for (const colorScheme of ["light", "dark"] as const) {
      const { report, operationalErrors } = await inspectUrl({
        target: `${READ}#sample`,
        selector: "article.doc-prose",
        scenarios: ["text-spacing", "reflow-320", "zoom-200"],
        colorScheme,
        waitFor: 'main.reader[data-state="reading"]',
      });
      expect(operationalErrors).toEqual([]);
      expect(report.findings.filter((f) => f.kind === "accessibility-failure"), `${colorScheme} a11y failures`).toEqual([]);
      expect(
        report.findings.filter((f) => f.kind === "needs-review" && ["reflow", "text-spacing", "clipping"].includes(f.ruleId)),
        `${colorScheme} reflow/spacing/clipping`,
      ).toEqual([]);

      const obsVal = (m: string) => report.observations.find((o) => o.metric === m && o.scenarioId === "baseline")?.value as number;
      expect(obsVal("layout.cpl"), `${colorScheme} CPL`).toBeGreaterThanOrEqual(50);
      expect(obsVal("layout.cpl"), `${colorScheme} CPL`).toBeLessThanOrEqual(75);
      expect(obsVal("text.fontSizePx"), `${colorScheme} fontSizePx`).toBeGreaterThanOrEqual(16);
      expect(obsVal("text.lineHeightRatio"), `${colorScheme} lineHeightRatio`).toBeGreaterThanOrEqual(1.4);
      expect(obsVal("text.lineHeightRatio"), `${colorScheme} lineHeightRatio`).toBeLessThanOrEqual(1.7);
      const ratios = report.observations
        .filter((o) => o.metric === "contrast.sample" && o.scenarioId === "baseline" && o.status === "measured" && typeof o.value === "number")
        .map((o) => o.value as number);
      expect(Math.min(...ratios), `${colorScheme} min contrast`).toBeGreaterThanOrEqual(7);
    }

    // Dogfood the empty editor state too
    const { report: emptyRep, operationalErrors: emptyErr } = await inspectUrl({
      target: READ,
      selector: "main.reader",
      scenarios: ["text-spacing", "reflow-320", "zoom-200"],
      waitFor: 'main.reader[data-state="empty"]',
    });
    expect(emptyErr).toEqual([]);
    expect(emptyRep.findings.filter((f) => f.kind === "accessibility-failure")).toEqual([]);
    expect(emptyRep.findings.filter((f) => f.kind === "needs-review" && ["reflow", "text-spacing", "clipping"].includes(f.ruleId))).toEqual([]);
  });
});
