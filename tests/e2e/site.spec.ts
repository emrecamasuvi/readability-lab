// Website (production build): strict hash-based CSP + Trusted Types, copy buttons, X-ray, stress test.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deflateRawSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { inspectPage, inspectUrl } from "../../packages/cli/dist/index.js";
import { buildReport, buildShareSummary, encodeReportShare, encodeShareSummary, gate, toBase64Url, webStreamCodec, type Observation, type Scenario } from "../../packages/core/dist/index.js";

const SITE = "http://localhost:4330/";
const VIEW = `${SITE}view/`;

for (const path of ["", "evidence/", "view/", "read/#sample"]) {
  test(`late web fonts do not move the layout of /${path}`, async ({ page }) => {
    // The fallbacks are tuned to Arial and Georgia, which Linux machines often lack.
    const tuned = await page.evaluate(() =>
      Promise.all(["Arial", "Georgia"].map((name) => new FontFace("probe", `local("${name}")`).load())).then(() => true, () => false));
    test.skip(!tuned, "Arial or Georgia is not installed");
    await page.route("**/*.woff2", async (route) => {
      await new Promise((done) => setTimeout(done, 400));
      await route.continue();
    });
    await page.addInitScript(() => {
      const w = window as typeof window & { shift: number };
      w.shift = 0;
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) w.shift += (e as PerformanceEntry & { value: number }).value;
      }).observe({ type: "layout-shift", buffered: true });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    // Preloads hold back the load event, so do not wait for it.
    await page.goto(`${SITE}${path}`, { waitUntil: "domcontentloaded" });
    // Text was painted in the fallback first; otherwise this test would prove nothing.
    expect(await page.evaluate(() => document.fonts.status)).toBe("loading");
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => (window as typeof window & { shift: number }).shift)).toBeLessThan(0.02);
  });
}

test("/view/ loads only the font files its text can use", async ({ page }) => {
  const fonts: string[] = [];
  page.on("request", (req) => { if (req.url().endsWith(".woff2")) fonts.push(req.url().split("/").pop()!); });
  await page.goto(VIEW);
  await page.evaluate(() => document.fonts.ready);
  expect([...new Set(fonts)].sort()).toEqual([
    "atkinson-hyperlegible-next-latin-ext-wght-normal.woff2",
    "atkinson-hyperlegible-next-latin-wght-normal.woff2",
    "literata-latin-ext-wght-normal.woff2",
    "literata-latin-wght-italic.woff2",
    "literata-latin-wght-normal.woff2",
  ]);
});

test("runs under its strict CSP and Trusted Types without violations", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => { if (m.type() === "error" || /Content Security Policy|TrustedHTML|Trusted Type/i.test(m.text())) problems.push(m.text()); });
  page.on("pageerror", (e) => problems.push(String(e)));
  await page.goto(SITE);
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content")).toMatch(/require-trusted-types-for 'script'/);
  await expect(page.locator("#d-cpl")).toHaveText(/^\d+(?:\.5)?$/);
  await page.locator("header [data-xray-toggle]").click();
  await expect(page.locator("#hud")).toContainText("rendered lines");
  await page.getByRole("button", { name: "Close X-ray" }).focus();
  await page.keyboard.press("Escape");
  await expect(page.locator("header [data-xray-toggle]")).toBeFocused();
  await page.locator("#stress").click();
  await expect(page.locator("#stress-result")).toContainText("Spacing applied page-wide");
  // The overrides really apply under the CSP (0.12em letter spacing on 17px body text).
  expect(await page.$eval(".lede", (el) => parseFloat(getComputedStyle(el).letterSpacing) / parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(0.12, 2);
  await page.locator("#stress").click();
  expect(await page.$eval(".lede", (el) => getComputedStyle(el).letterSpacing)).toBe("normal");
  expect(problems).toEqual([]);
});

test("copy buttons copy their command and announce the result", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(SITE);
  const command = "npx @camasuvi/readability-lab-cli check https://example.com --out reports/demo";
  const button = page.getByRole("button", { name: `Copy command: ${command}` });
  await button.click();
  await expect(button.locator("xpath=following-sibling::*[@role='status']")).toHaveText(/Copied/);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(command);
});

test("single-character keys do not trigger page actions (WCAG 2.1.4)", async ({ page }) => {
  await page.goto(SITE);
  await page.keyboard.press("x");
  await page.keyboard.press("s");
  await expect(page.locator("#hud")).not.toHaveClass(/on/);
  await expect(page.locator("#stress")).toHaveAttribute("aria-pressed", "false");
});

test("before/after wipe follows a mouse drag smoothly without starting a native image drag", async ({ page }) => {
  await page.goto(SITE);
  const wipe = page.locator("#wipe");
  await wipe.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => Array.from(document.querySelectorAll<HTMLImageElement>("#wipe img")).every((i) => i.complete && i.naturalWidth > 0));
  await page.evaluate(() => {
    const w = document.getElementById("wipe")!;
    const log = ((window as unknown as { wipeLog: string[] }).wipeLog = []);
    for (const t of ["dragstart", "pointercancel"]) w.addEventListener(t, () => log.push(t), true);
  });
  const box = (await wipe.boundingBox())!;
  const y = box.y + box.height / 2;
  const cut = () => wipe.evaluate((el) => parseFloat((el as HTMLElement).style.getPropertyValue("--cut")));
  // Grab on the image itself (not the divider), then drag right in small steps.
  await page.mouse.move(box.x + box.width * 0.3, y);
  await page.mouse.down();
  const seen: number[] = [];
  for (let i = 1; i <= 10; i++) {
    await page.mouse.move(box.x + box.width * (0.3 + i * 0.0473), y);
    await page.evaluate(() => new Promise(requestAnimationFrame));
    seen.push(await cut());
  }
  await page.mouse.up();
  // Every step moved the divider, by sub-percent amounts (no whole-percent snapping), and it ended under the pointer.
  for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThan(seen[i - 1]);
  expect(seen.some((v) => !Number.isInteger(v))).toBe(true);
  expect(seen.at(-1)).toBeCloseTo(77.3, 0);
  expect(await page.evaluate(() => (window as unknown as { wipeLog: string[] }).wipeLog)).toEqual([]);
  // The keyboard-operable range stays in sync, in whole percents.
  await expect(page.locator("#wipe-r")).toHaveValue("77");
});

test("quick start switches between project, global and one-off commands", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(SITE);
  const tabs = page.getByRole("tablist", { name: "Where to run the CLI" });
  await expect(page.locator("#cmd-project-inspect")).toHaveText("npx @camasuvi/readability-lab-cli check https://example.com --out reports/demo");
  // The CLI downloads Chromium on first run, so no route lists a separate browser step.
  await expect(page.locator(".slug .step", { hasText: "browser" })).toHaveCount(0);
  await expect(page.locator("#cmd-global-inspect")).toBeHidden();
  await tabs.getByRole("tab", { name: "Global" }).click();
  await expect(tabs.getByRole("tab", { name: "Global" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#cmd-global-inspect")).toHaveText("rlab check https://example.com --out reports/demo");
  await expect(page.locator("#cmd-project-inspect")).toBeHidden();
  // Selection follows focus: arrow keys move to the next tab and show its panel.
  await page.keyboard.press("ArrowRight");
  await expect(tabs.getByRole("tab", { name: "No install" })).toBeFocused();
  await expect(page.locator("#cmd-npx-inspect")).toHaveText("npx -y @camasuvi/readability-lab-cli check https://example.com --out reports/demo");
  await expect(page.locator("#cmd-global-inspect")).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("quick start lists every route without JavaScript", async ({ browser }) => {
  const page = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  try {
    await page.goto(SITE);
    await expect(page.getByRole("tablist", { name: "Where to run the CLI" })).toBeHidden();
    for (const [title, id] of [["In a project", "#cmd-project-inspect"], ["Global", "#cmd-global-inspect"], ["No install", "#cmd-npx-inspect"]]) {
      await expect(page.locator(".mode-title", { hasText: title })).toBeVisible();
      await expect(page.locator(id)).toBeVisible();
    }
  } finally {
    await page.close();
  }
});

test("the published evidence index links claims, primary sources and scope", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(SITE);
  await expect(page.locator("#cmd-project-install")).toContainText("@camasuvi/readability-lab-cli");
  await expect(page.locator("#cmd-project-inspect")).toContainText("npx @camasuvi/readability-lab-cli check");
  await page.getByRole("link", { name: "Check the evidence" }).click();
  await expect(page.locator("#C-LH-003")).toBeInViewport();
  await expect(page.locator("#C-LH-003")).toContainText("Project judgment");
  const entry = page.locator("#C-SPACE-003");
  await entry.locator("summary").click();
  await expect(entry.locator("details a")).toHaveAttribute("href", "https://doi.org/10.1016/j.learninstruc.2021.101576");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("research questions lead to related studies without JavaScript", async ({ browser }) => {
  const page = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 320, height: 800 } });
  try {
    await page.goto(SITE);
    const question = page.locator(".questions details").filter({ hasText: "Does wider spacing help with dyslexia?" });
    await question.locator("summary").press("Enter");
    await expect(question.getByRole("link")).toHaveCount(4);
    await expect(question.locator('a[href="evidence/#C-SPACE-004"]')).toBeVisible();
    await question.locator('a[href="evidence/#C-SPACE-001"]').press("Enter");
    const related = page.locator('#C-SPACE-001 .crosslinks a[href="#C-SPACE-003"]');
    await expect(related).toContainText("no detected reading benefit");
    // The conflict names the claim that weighs it.
    const conflict = page.locator("#C-SPACE-001 .crosslinks li").filter({ has: page.locator('a[href="#C-SPACE-003"]') });
    await expect(conflict.locator('.dim a[href="#C-SPACE-004"]')).toBeVisible();
    await related.press("Enter");
    await expect(page.locator("#C-SPACE-003")).toBeInViewport();
    await page.locator('#C-SPACE-003 .record-nav a[href="#topic-LH"]').press("Enter");
    await expect(page.locator("#topic-LH")).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  } finally {
    await page.close();
  }
});

test("the width control reports the rendered measure in the laptop split layout", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.goto(SITE);
  const width = page.locator("#t-width");
  for (const size of [18, 26]) {
    if (size === 26) await page.locator("#t-size").press("End");
    await width.press("End");
    const max = Number(await width.inputValue());
    expect(max).toBeLessThan(40);
    for (const em of [max, max - 0.5]) {
      if (em < max) await width.press("ArrowLeft");
      await expect(page.locator("#o-width")).toHaveText(`${em}em`);
      expect((await page.locator("#column").boundingBox())!.width).toBeCloseTo(em * size, 1);
    }
  }
});

test("the demo and inspector agree on full-line medians and heading contrast", async ({ browser }) => {
  // Inject the same measurement code that the CLI uses on CSP-protected pages.
  const context = await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 800 } });
  try {
    const page = await context.newPage();
    await page.goto(SITE);
    for (const width of [20, 29.5, 33, 40]) {
      await page.locator("#t-width").evaluate((input: HTMLInputElement, value) => {
        input.value = String(value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }, width);
      await expect(page.locator("#t-width")).toHaveAttribute("aria-valuetext", new RegExp(`^${width} em`));
      expect((await page.locator("#column").boundingBox())!.width).toBeCloseTo(width * 18, 1);
      const result = await inspectPage(page, { selector: "#column" });
      const median = result.observations.find((o) => o.metric === "layout.cpl")?.value;
      expect(typeof median).toBe("number");
      await expect(page.locator("#d-cpl")).toHaveText(String(median));
    }
    // The italic second half of the heading sets the minimum in the light theme.
    const report = await inspectPage(page, { selector: "#main" });
    const italic = report.observations.find((o) => o.metric === "contrast.sample" && o.element?.selector === "#hero-title > span");
    expect(italic?.value).toBeGreaterThanOrEqual(4.5);
    await page.locator("header [data-xray-toggle]").click();
    await expect(page.locator("#hud")).toContainText(`lowest estimated contrast ${Number(italic?.value).toFixed(2)}:1`);
  } finally {
    await context.close();
  }
});

test("the specimen and reading controls work with a keyboard and reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(SITE);
  const next = page.getByRole("button", { name: "Next type specimen" });
  for (const style of ["Single-storey g", "Italic g", "Double-storey g"]) {
    await next.press("Enter");
    await expect(page.locator("#specimen-name")).toContainText(style);
    await expect(page.locator(".glyph:visible")).toHaveAttribute("data-style", style);
    await expect(page.locator(".glyph:visible")).toHaveCSS("animation-name", "none");
  }
  await page.getByRole("button", { name: "Previous type specimen" }).press("Space");
  await expect(page.locator("#specimen-name")).toContainText("Italic g");
  await page.locator("#t-size").press("ArrowRight");
  await expect(page.locator("#column")).toHaveCSS("font-size", "19px");
  await page.getByRole("button", { name: "Reset", exact: true }).press("Enter");
  await expect(page.locator("#column")).toHaveCSS("font-size", "18px");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`responsive page and topic index in ${colorScheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto(SITE);
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    for (const width of [1440, 1024, 728, 390, 320]) {
      await page.setViewportSize({ width, height: 860 });
      await fits();
      if (width === 320) {
        // Wait for the viewport resize event before recording the initial reading width.
        await expect.poll(() => page.locator("#t-width").evaluate((el: HTMLInputElement) => Number(el.max))).toBeLessThan(12);
        const column = page.locator("#column");
        const original = (await column.boundingBox())!.width;
        await page.locator("#t-width").press("ArrowLeft");
        expect((await column.boundingBox())!.width).toBeLessThan(original);
        await page.locator("#reset").click();
        expect((await column.boundingBox())!.width).toBeCloseTo(original);
      }
      await page.locator(".macro").scrollIntoViewIfNeeded();
      await expect.poll(() => page.locator(".macro").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
      await page.locator("#stress").click();
      await expect(page.locator("#stress-result")).toContainText("Spacing applied page-wide");
      await fits();
      await page.locator("#stress").click();
    }
    await page.getByRole("link", { name: "Browse evidence" }).click();
    await page.getByRole("link", { name: "Line length", exact: true }).click();
    await expect(page.locator("#topic-CPL")).toBeInViewport();
    expect(await page.locator(".contents a").count()).toBe(await page.locator("article").count());
    await fits();
  });
}

function makeViewerReport() {
  const scen = (id: string, kind: Scenario["kind"]): Scenario => ({ id, label: id, kind, fidelity: "real-browser", description: id, viewport: { width: 1280, height: 800, deviceScaleFactor: 1 }, appliedCss: null });
  const obs = (o: Partial<Observation> & Pick<Observation, "metric" | "value">): Observation => ({
    id: `${o.scenarioId ?? "baseline"}:${o.metric}:${Math.random().toString(36).slice(2)}`,
    unit: null,
    status: "measured",
    method: "test",
    scenarioId: "baseline",
    element: null,
    distribution: null,
    unknownReason: null,
    details: {},
    ...o,
  });
  return buildReport({
    target: { url: "https://example.com/essay?utm=1", title: "Essay on Screen Reading", regionSelector: "article", regionMethod: "explicit-selector" },
    environment: { tool: "readability-lab-cli", toolVersion: "0.3.0", browser: "chromium", browserVersion: "158", viewport: { width: 1280, height: 800, deviceScaleFactor: 1 }, colorScheme: "light", fontsStatus: "loaded", loadState: "networkidle" },
    scenarios: [scen("baseline", "baseline"), scen("text-spacing", "text-spacing"), scen("reflow-320", "reflow-320")],
    observations: [
      obs({ metric: "scenario.completed", value: true, scenarioId: "baseline" }),
      obs({ metric: "scenario.completed", value: true, scenarioId: "text-spacing" }),
      obs({ metric: "scenario.overridesNotApplied", value: 0, scenarioId: "text-spacing" }),
      obs({ metric: "scenario.completed", value: true, scenarioId: "reflow-320" }),
      obs({ metric: "overflow.pageHorizontal", value: false, scenarioId: "reflow-320" }),
      obs({ metric: "layout.cpl", value: 64, element: { selector: "article", box: null, textSample: "Opening paragraph", matchedSelectors: [] }, distribution: { count: 48, min: 52, p10: 57, median: 64, mean: 63.5, p90: 71, max: 74, histogram: [] } }),
      obs({ metric: "text.fontSizePx", value: 18 }),
      obs({ metric: "text.lineHeightRatio", value: 1.55 }),
      obs({ metric: "contrast.sample", value: 3.1, element: { selector: ".caption", box: null, textSample: "Caption note", matchedSelectors: [] }, details: { fg: "#949494", bg: "#ffffff", large: false, elementCount: 2, layersVerified: true } }),
      obs({ metric: "contrast.sample", value: 5.4, element: { selector: ".kicker", box: null, textSample: "Kicker text", matchedSelectors: [] }, details: { fg: "#666666", bg: "#ffffff", large: false, elementCount: 6, layersVerified: true } }),
      obs({ metric: "contrast.sample", value: 14.2, element: { selector: "article p", box: null, textSample: "Body copy", matchedSelectors: [] }, details: { fg: "#1b1b1b", bg: "#ffffff", large: false, elementCount: 20, layersVerified: true } }),
    ],
  });
}

test.describe("report summary #hash viewer (/view/)", () => {
  test("renders a share link under strict CSP + Trusted Types with zero extra requests", async ({ page }) => {
    const dir = mkdtempSync(join(tmpdir(), "rl-view-cli-"));
    const report = makeViewerReport();
    const file = join(dir, "report.json");
    writeFileSync(file, JSON.stringify(report));
    try {
      const url = `${VIEW}#${await encodeReportShare(report, { codec: webStreamCodec() })}`;
      const problems: string[] = [];
      const extraRequests: string[] = [];
      page.on("console", (m) => { if (m.type() === "error" || /Content Security Policy|TrustedHTML|Trusted Type/i.test(m.text())) problems.push(m.text()); });
      page.on("pageerror", (e) => problems.push(String(e)));
      page.on("request", (req) => {
        const u = req.url();
        const isStaticFont = u.startsWith(`${SITE}assets/fonts/`) && u.endsWith(".woff2");
        if (!u.startsWith(VIEW) && !isStaticFont) extraRequests.push(u);
      });
      await page.goto(url);
      await expect(page.locator("main.report")).toHaveAttribute("data-state", "rendered");
      await expect(page.locator("main.report")).toContainText("https://example.com/essay");
      await expect(page.locator("main.report")).not.toContainText("Essay on Screen Reading");
      await expect(page.locator("main.report")).toContainText("Unsigned summary");
      await expect(page.locator("main.report")).toContainText("64 ch");
      await expect(page.locator("main.report")).toContainText("Contrast 3.1:1 is below 4.5:1");
      await expect(page.locator("main.report .sheet-table tbody tr").first()).toContainText("1.4.3");
      await expect(page.locator("main.report .review table tbody tr")).toHaveCount(1);
      await expect(page.locator("main.report .review table thead th").first()).toHaveText("Colours");
      expect(problems).toEqual([]);
      expect(extraRequests).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("neutralizes hostile URLs/markup and links claim IDs to the evidence index", async ({ page }) => {
    const summary = buildShareSummary(makeViewerReport(), { privacy: false });
    summary.tg.u = "javascript:alert(1)";
    summary.a[0]!.x = '<img src=x onerror="alert(1)">';
    summary.a[0]!.i = ["C-CPL-001"];
    const frag = await encodeShareSummary(summary, webStreamCodec());
    await page.goto(`${VIEW}#${frag}`);
    await expect(page.locator("main.report")).toHaveAttribute("data-state", "rendered");
    expect(await page.locator('a[href^="javascript:"]').count()).toBe(0);
    expect(await page.locator("main.report img").count()).toBe(0);
    await expect(page.locator("main.report")).toContainText('<img src=x onerror="alert(1)">');
    const claimLink = page.locator('a[href="../evidence/#C-CPL-001"]');
    await expect(claimLink).toBeVisible();
    await claimLink.click();
    await expect(page.locator("#C-CPL-001")).toBeInViewport();
  });

  test("shows alert errors on corrupt/unsupported/bomb hashes and supports local report.json upload + drag-drop", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const bomb = `v1.${toBase64Url(new Uint8Array(deflateRawSync(Buffer.alloc(1024 * 1024))))}`;
    for (const bad of ["#v1.!!!", "#v9.abc", `#${bomb}`]) {
      await page.goto(`${VIEW}${bad}`);
      await expect(page.locator('main.report [role="alert"]').first()).toBeVisible();
    }
    await page.goto(VIEW);
    await expect(page.locator("main.report")).toHaveAttribute("data-state", "empty");

    const dir = mkdtempSync(join(tmpdir(), "rl-view-up-"));
    const file = join(dir, "report.json");
    const uploaded = makeViewerReport();
    uploaded.target.title = "Başlık şğ — Essay on Screen Reading";
    writeFileSync(file, JSON.stringify(uploaded));
    try {
      await page.evaluate(() => document.fonts.ready);
      const postLoadReqs: string[] = [];
      page.on("request", (req) => postLoadReqs.push(req.url()));
      await page.locator("#report-file-input").setInputFiles(file);
      await expect(page.locator("main.report")).toHaveAttribute("data-state", "rendered");
      await expect(page.locator("main.report")).toContainText("Başlık şğ");
      expect(postLoadReqs).toEqual([]);
      // A local file renders in place: no summary in the address bar and no link to copy.
      expect(page.url()).not.toContain("#v1.");
      await expect(page.getByRole("button", { name: /share link/i })).toHaveCount(0);
      await expect(page.locator("main.report")).toContainText("nothing was uploaded");

      // Drag and drop on a fresh empty page.
      await page.goto(VIEW);
      await expect(page.locator("main.report")).toHaveAttribute("data-state", "empty");
      const jsonText = readFileSync(file, "utf8");
      await page.evaluate((payload) => {
        const dt = new DataTransfer();
        dt.items.add(new File([payload], "report.json", { type: "application/json" }));
        document.querySelector(".dropzone")!.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
      }, jsonText);
      await expect(page.locator("main.report")).toHaveAttribute("data-state", "rendered");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("stays responsive with keyboard-scrollable table in light and dark mode across 1440/390/320px", async ({ page }) => {
    const report = makeViewerReport();
    const frag = await encodeReportShare(report, { gate: gate(report.findings, undefined, "2026-12-14"), codec: webStreamCodec() });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 860 });
        await page.goto(`${VIEW}#${frag}`);
        await expect(page.locator("main.report")).toHaveAttribute("data-state", "rendered");
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      }
      await page.setViewportSize({ width: 320, height: 860 });
      const wrap = page.locator("main.report .review .table-wrap");
      await wrap.focus();
      await expect(wrap).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await expect.poll(() => wrap.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    }
  });

  test("dogfoods Readability Lab's own accessibility and typography checks on /view/ in light and dark mode", async () => {
    const report = makeViewerReport();
    const frag = await encodeReportShare(report, { gate: gate(report.findings, undefined, "2026-12-14"), codec: webStreamCodec() });
    for (const colorScheme of ["light", "dark"] as const) {
      const { report: dogfood, operationalErrors } = await inspectUrl({
        target: `${VIEW}#${frag}`,
        selector: "main.report",
        scenarios: ["text-spacing", "reflow-320", "zoom-200"],
        colorScheme,
        waitFor: 'main.report[data-state="rendered"]',
      });
      expect(operationalErrors).toEqual([]);
      expect(dogfood.findings.filter((f) => f.kind === "accessibility-failure"), `${colorScheme} a11y failures`).toEqual([]);
      expect(
        dogfood.findings.filter((f) => f.kind === "needs-review" && ["reflow", "text-spacing", "clipping"].includes(f.ruleId)),
        `${colorScheme} reflow/spacing/clipping review`,
      ).toEqual([]);
      const obsVal = (m: string) => dogfood.observations.find((o) => o.metric === m && o.scenarioId === "baseline")?.value as number;
      expect(obsVal("layout.cpl"), `${colorScheme} CPL`).toBeGreaterThanOrEqual(50);
      expect(obsVal("layout.cpl"), `${colorScheme} CPL`).toBeLessThanOrEqual(75);
      expect(obsVal("text.fontSizePx"), `${colorScheme} fontSizePx`).toBeGreaterThanOrEqual(16);
      expect(obsVal("text.lineHeightRatio"), `${colorScheme} lineHeightRatio`).toBeGreaterThanOrEqual(1.4);
      expect(obsVal("text.lineHeightRatio"), `${colorScheme} lineHeightRatio`).toBeLessThanOrEqual(1.7);
      const ratios = dogfood.observations
        .filter((o) => o.metric === "contrast.sample" && o.scenarioId === "baseline" && o.status === "measured" && typeof o.value === "number")
        .map((o) => o.value as number);
      expect(Math.min(...ratios), `${colorScheme} min contrast`).toBeGreaterThanOrEqual(4.5);
    }
    // Also dogfood the empty state.
    const { report: emptyRep, operationalErrors: emptyErr } = await inspectUrl({
      target: VIEW,
      selector: "main.report",
      scenarios: ["text-spacing", "reflow-320", "zoom-200"],
      waitFor: 'main.report[data-state="empty"]',
    });
    expect(emptyErr).toEqual([]);
    expect(emptyRep.findings.filter((f) => f.kind === "accessibility-failure")).toEqual([]);
    expect(emptyRep.findings.filter((f) => f.kind === "needs-review" && ["reflow", "text-spacing", "clipping"].includes(f.ruleId))).toEqual([]);
  });
});
