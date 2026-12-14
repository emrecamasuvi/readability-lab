// Website (production build): strict hash-based CSP + Trusted Types, copy buttons, X-ray, stress test.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { inspectPage } from "../../packages/cli/dist/index.js";

const SITE = "http://localhost:4330/";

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
  const pinned = JSON.parse(readFileSync("packages/cli/package.json", "utf8")).dependencies.playwright;
  await expect(page.locator("#cmd-project-browser")).toHaveText(`npx -y playwright@${pinned} install chromium`);
  await expect(page.locator("#cmd-global-inspect")).toBeHidden();
  await tabs.getByRole("tab", { name: "Global" }).click();
  await expect(tabs.getByRole("tab", { name: "Global" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#cmd-global-inspect")).toHaveText("rlab check https://example.com --out reports/demo");
  await expect(page.locator("#cmd-project-inspect")).toBeHidden();
  // Selection follows focus: arrow keys move to the next tab and show its panel.
  await page.keyboard.press("ArrowRight");
  await expect(tabs.getByRole("tab", { name: "No install" })).toBeFocused();
  await expect(page.locator("#cmd-npx-inspect")).toContainText("npx -y @camasuvi/readability-lab-cli check");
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
    await expect(question.getByRole("link")).toHaveCount(3);
    await question.locator('a[href="evidence/#C-SPACE-001"]').press("Enter");
    const related = page.locator('#C-SPACE-001 .crosslinks a[href="#C-SPACE-003"]');
    await expect(related).toContainText("no detected reading benefit");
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
