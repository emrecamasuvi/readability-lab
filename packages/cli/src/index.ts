import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer as createHttpServer, request as httpRequest } from "node:http";
import { createRequire } from "node:module";
import { connect as netConnect } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  buildReport,
  operationalErrors as collectOperationalErrors,
  resolvePresentation,
  Recipe,
  VERSION,
  type Environment,
  type Observation,
  type PolicyInput,
  type Profile,
  type Report,
  type RuleException,
  type Scenario,
  type TypographySettings,
} from "@camasuvi/readability-lab-core";
import type { Browser, BrowserContext, Page } from "playwright";
import {
  BROWSERS,
  installBrowser,
  installHint,
  isMissingBrowserError,
  playwrightCli,
  skipDownload,
  type BrowserKind,
} from "./browsers.js";
import { OperationalError, UsageError } from "./errors.js";

export { OperationalError, UsageError } from "./errors.js";
export type {
  Environment,
  Observation,
  PolicyInput,
  Profile,
  Recipe,
  Report,
  RuleException,
  Scenario,
  TypographySettings,
} from "@camasuvi/readability-lab-core";
export {
  BROWSERS,
  installArgs,
  installBrowser,
  installHint,
  isMissingBrowserError,
  isMissingHostDepsError,
  playwrightCli,
  skipDownload,
  type BrowserKind,
} from "./browsers.js";

declare const __RL_INSPECTOR_SOURCE__: string | undefined;

/** Source of the in-page inspector bundle (inlined at build time, read from disk in dev). */
export function inspectorSource(): string {
  if (typeof __RL_INSPECTOR_SOURCE__ === "string") return __RL_INSPECTOR_SOURCE__;
  const here = dirname(fileURLToPath(import.meta.url));
  const p = resolve(here, "../../inspector/dist/inspector.iife.js");
  if (!existsSync(p)) throw new Error(`Inspector bundle not found at ${p}. Run \`pnpm --filter @camasuvi/readability-lab-inspector build\`.`);
  return readFileSync(p, "utf8");
}

export type ScenarioKind = "text-spacing" | "reflow-320" | "zoom-200";
export const ALL_SCENARIOS: ScenarioKind[] = ["text-spacing", "reflow-320", "zoom-200"];

export const VIEWPORTS = {
  desktop: { width: 1280, height: 800, deviceScaleFactor: 1 },
  laptop: { width: 1440, height: 900, deviceScaleFactor: 2 },
  tablet: { width: 820, height: 1180, deviceScaleFactor: 2 },
  phone: { width: 390, height: 844, deviceScaleFactor: 3 },
} as const;
export type Viewport = { width: number; height: number; deviceScaleFactor: number };

export function parseViewport(v: string | undefined): Viewport {
  if (!v) return { ...VIEWPORTS.desktop };
  if (v in VIEWPORTS) return { ...VIEWPORTS[v as keyof typeof VIEWPORTS] };
  const m = /^(\d+)x(\d+)(?:@(\d+(?:\.\d+)?))?$/.exec(v);
  if (!m) throw new UsageError(`Bad viewport "${v}". Use desktop|laptop|tablet|phone or WIDTHxHEIGHT[@DPR].`);
  const vp = { width: +m[1]!, height: +m[2]!, deviceScaleFactor: m[3] ? +m[3] : 1 };
  if (vp.width < 100 || vp.height < 100 || vp.width > 10000 || vp.height > 10000) throw new UsageError(`Bad viewport "${v}": width and height must be between 100 and 10000 CSS px.`);
  if (vp.deviceScaleFactor <= 0 || vp.deviceScaleFactor > 8) throw new UsageError(`Bad viewport "${v}": device pixel ratio must be above 0 and at most 8.`);
  return vp;
}

export function toUrl(target: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return target;
  return pathToFileURL(resolve(target)).href;
}

/** Longest wait for web fonts before measuring with whatever has loaded (reported as fonts status). */
const FONT_WAIT_MS = 5000;

export interface InspectPageOptions {
  selector?: string | null;
  scenarioId?: string;
  privacy?: boolean;
  /** Settings to apply (recipe/profile) before measuring. */
  settings?: TypographySettings | null;
  /** Starting calibration for CPL targets (from a recipe). */
  charsPerCh?: number | null;
  exceptionSelectors?: string[];
  textSpacing?: boolean;
  pageOverflow?: boolean;
}

interface PageInspectResult {
  region: { selector: string; method: Report["target"]["regionMethod"]; candidates: { selector: string; score: number }[]; error: string | null };
  observations: Observation[];
  page: { url: string; title: string; viewport: Viewport; fontsStatus: string; userAgent: string; readyState: string };
  fit: { charsPerCh: number | null; achievedMedianCpl: number | null; iterations: number; css: string } | null;
}

const installed = new WeakMap<Page, string>();

/**
 * Install the inspector under a name the page cannot know or overwrite, and return that name.
 * The page's own `ReadabilityLabInspector` global, if any, is never trusted: a page could
 * define one that reports whatever it likes. Evaluating through the browser protocol also
 * works under a strict Content Security Policy.
 */
async function ensureInspector(page: Page): Promise<string> {
  const known = installed.get(page);
  if (known && (await page.evaluate((k) => k in globalThis, known).catch(() => false))) return known;
  const key = `__rl_${randomBytes(16).toString("hex")}`;
  // The bundle is one `var ReadabilityLabInspector = ...` statement; inside this function it is a local.
  await page.evaluate(`(() => { ${inspectorSource()}\n;Object.defineProperty(globalThis, ${JSON.stringify(key)}, { value: Object.freeze({ ...ReadabilityLabInspector }) }); })()`);
  installed.set(page, key);
  return key;
}

/** Run the in-page inspector on an already loaded Playwright page. Usable from Playwright tests. */
export async function inspectPage(page: Page, opts: InspectPageOptions = {}): Promise<PageInspectResult> {
  const key = await ensureInspector(page);
  // Bounded: a font request that never finishes must not hang the run. The report's fonts status says "loading" then.
  await page.evaluate((ms) => Promise.race([document.fonts?.ready.then(() => undefined), new Promise<void>((r) => setTimeout(r, ms))]), FONT_WAIT_MS).catch(() => undefined);
  return page.evaluate(({ o, key }: { o: InspectPageOptions; key: string }) => {
    const api = (globalThis as unknown as Record<string, typeof import("@camasuvi/readability-lab-inspector")>)[key]!;
    const reg = api.findRegion(document, o.selector ?? null);
    const base = { scenarioId: o.scenarioId, privacy: o.privacy, exceptionSelectors: o.exceptionSelectors, pageOverflow: o.pageOverflow };
    // A missing explicit region is an error: never apply settings to, or measure, something else.
    if (reg.error) return { ...api.inspect({ ...base, selector: o.selector ?? null }), fit: null } as unknown as PageInspectResult;
    const fit = o.settings ? api.applySettings(reg.element, o.settings, { important: true, key: "cli", charsPerCh: o.charsPerCh ?? null }) : null;
    const opts = { ...base, element: reg.element, selector: reg.selector, regionMethod: reg.method };
    const res = o.textSpacing ? api.inspectWithTextSpacing(opts) : api.inspect(opts);
    return { ...res, fit } as unknown as PageInspectResult;
  }, { o: opts, key }) as Promise<PageInspectResult>;
}

export interface InspectUrlOptions {
  target: string;
  selector?: string | null;
  viewport?: Viewport;
  browser?: "chromium" | "firefox" | "webkit";
  scenarios?: ScenarioKind[];
  recipe?: Recipe | null;
  profile?: Profile | null;
  policy?: PolicyInput;
  privacy?: boolean;
  waitFor?: string | null;
  waitMs?: number;
  screenshots?: string | null;
  axe?: boolean;
  colorScheme?: "light" | "dark";
  timeoutMs?: number;
  exceptions?: RuleException[];
  /** Inspect the document even when the server answers with an HTTP error status. */
  allowHttpErrors?: boolean;
  /**
   * CLI-only opt-in: download Playwright's matching browser build once if missing, then retry launch.
   * Disabled by default so library and MCP callers never trigger unexpected network downloads.
   */
  installMissingBrowser?: boolean;
  /**
   * Decide, per URL, whether the browser may request it: return a reason to block, or null to
   * allow. It is asked for the page, every redirect hop, subresources and WebSockets, before
   * any connection is made (HTTPS and WebSocket URLs are reduced to https://host:port/).
   * Used by the MCP server to keep pages away from local files and private network addresses.
   * Chromium only. Without it, the browser loads whatever the page asks for.
   */
  requestGuard?: (url: string) => Promise<string | null> | string | null;
}

/**
 * A forward proxy on this machine that asks the guard before connecting anywhere. Every request
 * the browser makes goes through it: the page, each redirect hop, subresources and WebSockets.
 * (Intercepting requests in the browser is not enough: it does not see redirect hops.)
 */
async function startGuardProxy(guard: NonNullable<InspectUrlOptions["requestGuard"]>, blocked: string[]): Promise<{ server: string; close: () => Promise<void> }> {
  const ask = async (url: string) => {
    try {
      return await guard(url);
    } catch {
      return "the network policy could not be evaluated";
    }
  };
  const deny = (url: string, why: string) => blocked.push(`${url.slice(0, 200)} (${why})`);
  const proxy = createHttpServer(async (req, res) => {
    const url = req.url ?? "";
    const why = /^http:\/\//i.test(url) ? await ask(url) : "not a proxy request";
    if (why) {
      deny(url, why);
      return void res.socket?.destroy();
    }
    const u = new URL(url);
    const headers = { ...req.headers };
    delete headers["proxy-connection"];
    const upstream = httpRequest({ host: u.hostname.replace(/^\[|\]$/g, ""), port: u.port || 80, path: `${u.pathname}${u.search}`, method: req.method, headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    upstream.on("error", () => res.socket?.destroy());
    req.pipe(upstream);
  });
  // HTTPS and WebSockets arrive as CONNECT host:port.
  proxy.on("connect", async (req, socket, head) => {
    const m = /^(.*):(\d+)$/.exec(req.url ?? "");
    const why = m ? await ask(`https://${req.url}/`) : "malformed CONNECT";
    if (why || !m) {
      deny(`https://${req.url}`, why ?? "malformed CONNECT");
      return void socket.destroy();
    }
    const upstream = netConnect(Number(m[2]), m[1]!.replace(/^\[|\]$/g, ""), () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });
  await new Promise<void>((ok, fail) => proxy.once("error", fail).listen(0, "127.0.0.1", ok));
  const { port } = proxy.address() as { port: number };
  return {
    server: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((ok) => {
        proxy.closeAllConnections();
        proxy.close(() => ok());
      }),
  };
}

/** Requests that never reach a proxy (local files and other non-HTTP schemes) are checked in the browser. */
async function guardLocalSchemes(ctx: BrowserContext, guard: NonNullable<InspectUrlOptions["requestGuard"]>, blocked: string[]): Promise<void> {
  await ctx.route(
    (url) => url.protocol !== "http:" && url.protocol !== "https:",
    async (route) => {
      const url = route.request().url();
      const why = await guard(url);
      if (!why) return route.continue();
      blocked.push(`${url.slice(0, 200)} (${why})`);
      return route.abort("blockedbyclient");
    },
  );
}

async function launch(kind: InspectUrlOptions["browser"], opts: { install?: boolean } = {}): Promise<Browser> {
  if (kind && !BROWSERS.includes(kind)) throw new UsageError(`Unknown browser "${kind}". Use ${BROWSERS.join(", ")}.`);
  const name: BrowserKind = kind ?? "chromium";
  const pw = await import("playwright");
  const type = name === "firefox" ? pw.firefox : name === "webkit" ? pw.webkit : pw.chromium;
  try {
    return await type.launch({ headless: true });
  } catch (e) {
    if (opts.install && isMissingBrowserError(e) && !skipDownload()) {
      const info = playwrightCli();
      const ver = info ? ` for Playwright ${info.version}` : "";
      const size = name === "chromium" ? " (chromium headless shell ≈110 MB)" : "";
      process.stderr.write(`rlab: ${name}${ver} is not installed; downloading it once${size}. Set RLAB_SKIP_BROWSER_DOWNLOAD=1 to disable.\n`);
      try {
        await installBrowser(name);
        return await type.launch({ headless: true });
      } catch (retryErr) {
        throw new OperationalError(`Could not start ${name}: ${(retryErr as Error).message.split("\n")[0]} (try: ${installHint(name, retryErr)})`);
      }
    }
    throw new OperationalError(`Could not start ${name}: ${(e as Error).message.split("\n")[0]} (try: ${installHint(name, e)})`);
  }
}

async function openPage(ctx: BrowserContext, url: string, opts: InspectUrlOptions, blocked: string[]): Promise<{ page: Page; loadState: string }> {
  const page = await ctx.newPage();
  let loadState = "load";
  const response = await page.goto(url, { waitUntil: "load", timeout: opts.timeoutMs ?? 45000 }).catch((e: Error) => {
    // Say why, when it was the network policy that stopped the page from loading.
    throw blocked.length ? new Error(`Blocked by the network policy: ${blocked[0]}`) : e;
  });
  // An error page is not the requested content: measuring it would report on the wrong document.
  if (response && response.status() >= 400 && !opts.allowHttpErrors) throw new Error(`HTTP ${response.status()} for ${url} (use --allow-http-errors to inspect the error page itself)`);
  try {
    await page.waitForLoadState("networkidle", { timeout: 5000 });
    loadState = "networkidle";
  } catch {
    loadState = "load (network not idle after 5s)";
  }
  if (opts.waitFor) await page.waitForSelector(opts.waitFor, { timeout: opts.timeoutMs ?? 45000 });
  if (opts.waitMs) await page.waitForTimeout(opts.waitMs);
  return { page, loadState };
}

/** Settings to apply for a recipe and/or reader profile, resolved with the shared precedence. */
export function settingsFor(opts: { recipe?: Recipe | null; profile?: Profile | null; host?: string | null; viewportWidth: number }): TypographySettings | null {
  if (!opts.recipe && !opts.profile) return null;
  const { settings } = resolvePresentation({ recipe: opts.recipe ?? null, profile: opts.profile ?? null, host: opts.host ?? null, viewportWidth: opts.viewportWidth });
  return Object.keys(settings).length ? settings : null;
}

/** Open a URL or file in a real browser, run the requested scenarios, and build a report. */
export async function inspectUrl(opts: InspectUrlOptions): Promise<{ report: Report; screenshots: string[]; operationalErrors: string[] }> {
  const url = toUrl(opts.target);
  const viewport = opts.viewport ?? { ...VIEWPORTS.desktop };
  const browser = await launch(opts.browser, { install: opts.installMissingBrowser });
  const browserName = browser.browserType().name();
  const browserVersion = browser.version();
  const scenarios: Scenario[] = [];
  const observations: Observation[] = [];
  const shots: string[] = [];
  const uncertainty: string[] = [];
  const blocked: string[] = [];
  const host = (() => {
    try {
      return new URL(url).hostname || null;
    } catch {
      return null;
    }
  })();
  const exceptionSelectors = [...(opts.policy?.exceptions ?? []), ...(opts.recipe?.exceptions ?? []), ...(opts.exceptions ?? [])].map((e) => e.selector).filter((s): s is string => !!s);
  const settingsAt = (width: number) => settingsFor({ recipe: opts.recipe, profile: opts.profile, host, viewportWidth: width });
  const applied = settingsAt(viewport.width);
  const proposedLabel = opts.recipe ? `recipe "${opts.recipe.name}"` : opts.profile ? "reader profile" : null;
  let baseline: PageInspectResult | null = null;
  let loadStateAll = "load";
  let proxy: { server: string; close: () => Promise<void> } | null = null;
  try {
    // "<-loopback>" below makes Chromium send localhost requests through the proxy as well.
    if (opts.requestGuard && browserName !== "chromium") {
      throw new UsageError("A request guard is only supported with Chromium.");
    }
    proxy = opts.requestGuard ? await startGuardProxy(opts.requestGuard, blocked) : null;
    const run = async (sc: Scenario, vp: Viewport, extra: Partial<InspectPageOptions>) => {
      // bypassCSP lets the inspector (and its measurement-only styles) run on CSP- and
      // Trusted-Types-hardened pages; CSP does not change layout, so measurements are unaffected.
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.deviceScaleFactor, colorScheme: opts.colorScheme ?? "light", reducedMotion: "reduce", bypassCSP: true , ...(proxy ? { proxy: { server: proxy.server, bypass: "<-loopback>" } } : {})});
      try {
        if (opts.requestGuard) await guardLocalSchemes(ctx, opts.requestGuard, blocked);
        const { page, loadState } = await openPage(ctx, url, opts, blocked);
        loadStateAll = loadState;
        // Resolve recipe/profile at this scenario's viewport so responsive overrides apply.
        const settings = settingsAt(vp.width);
        const res = await inspectPage(page, { selector: opts.selector, scenarioId: sc.id, privacy: opts.privacy, settings, charsPerCh: opts.recipe?.calibration?.charsPerCh ?? null, exceptionSelectors, ...extra });
        if (res.fit && sc.id !== "baseline") sc.appliedCss = res.fit.css;
        scenarios.push(sc);
        observations.push(...res.observations);
        if (opts.screenshots) {
          const { mkdirSync } = await import("node:fs");
          mkdirSync(opts.screenshots, { recursive: true });
          const file = resolve(opts.screenshots, `${sc.id}.png`);
          // Record the artifact only if the file was written.
          if (await page.screenshot({ path: file, fullPage: true, animations: "disabled" }).then(() => true, () => false)) shots.push(file);
        }
        if (opts.axe && sc.kind === "baseline") await runAxe(page, res.region.selector, observations, uncertainty);
        return res;
      } catch (e) {
        scenarios.push(sc);
        observations.push({ id: `${sc.id}:error`, metric: "measurement.error", value: null, unit: null, status: "unknown", method: "cli@1", scenarioId: sc.id, element: null, distribution: null, unknownReason: `Scenario failed: ${(e as Error).message.split("\n")[0]}`, details: {} });
        return null;
      } finally {
        await ctx.close();
      }
    };
    const baseDesc = proposedLabel ? `Page with ${proposedLabel} applied` : "Page as published";
    baseline = await run({ id: "baseline", label: "Baseline", kind: "baseline", fidelity: "real-browser", description: baseDesc, viewport, appliedCss: null }, viewport, {});
    if (baseline?.fit && scenarios[0]) scenarios[0].appliedCss = baseline.fit.css;
    // If baseline could not be opened or its explicit region matched nothing, record the
    // requested scenarios as unrun instead of repeating the same failure up to three more times.
    const baselineOk = !!baseline && !baseline.region.error;
    const wanted = opts.scenarios ?? [];
    const reflowVp = { width: 320, height: 256, deviceScaleFactor: viewport.deviceScaleFactor };
    const zoomVp = { width: Math.round(viewport.width / 2), height: Math.round(viewport.height / 2), deviceScaleFactor: viewport.deviceScaleFactor * 2 };
    const scenarioDefs: Record<ScenarioKind, { sc: Scenario; vp: Viewport; extra: Partial<InspectPageOptions> }> = {
      "text-spacing": {
        sc: { id: "text-spacing", label: "WCAG 1.4.12 text spacing", kind: "text-spacing", fidelity: "real-browser", description: "applying line-height 1.5, paragraph spacing 2em, letter spacing 0.12em and word spacing 0.16em (document and open shadow roots)", viewport, appliedCss: null },
        vp: viewport,
        extra: { textSpacing: true, pageOverflow: false },
      },
      "reflow-320": {
        sc: { id: "reflow-320", label: "320 CSS px reflow", kind: "reflow-320", fidelity: "real-browser", description: "rendering at a 320×256 CSS px viewport", viewport: reflowVp, appliedCss: null },
        vp: reflowVp,
        extra: {},
      },
      "zoom-200": {
        sc: { id: "zoom-200", label: "200% zoom (approximation)", kind: "zoom-200", fidelity: "approximation", description: `emulating 200% page zoom as a ${zoomVp.width}×${zoomVp.height} CSS px viewport at ${zoomVp.deviceScaleFactor}x; browser text-only zoom is not tested`, viewport: zoomVp, appliedCss: null },
        vp: zoomVp,
        extra: {},
      },
    };
    for (const kind of ALL_SCENARIOS) {
      if (!wanted.includes(kind)) continue;
      const { sc, vp, extra } = scenarioDefs[kind];
      if (!baselineOk) scenarios.push(sc);
      else await run(sc, vp, extra);
    }
  } finally {
    await proxy?.close();
    await browser.close();
  }
  if (baseline?.fit?.charsPerCh) uncertainty.push(`Measure calibrated in ${browserName} ${browserVersion}: ${baseline.fit.charsPerCh} rendered characters per ch (median ${baseline.fit.achievedMedianCpl} CPL after ${baseline.fit.iterations} iteration(s)).`);
  if (baseline && baseline.page.fontsStatus !== "loaded") uncertainty.push(`Web fonts were still ${baseline.page.fontsStatus} after ${FONT_WAIT_MS / 1000}s; text was measured in the fonts available then, so line lengths may differ once they load.`);
  if (blocked.length) uncertainty.push(`${blocked.length} request(s) made by the page were blocked by the network policy, for example ${blocked[0]}. Content that depends on them was not loaded.`);
  if (opts.profile) uncertainty.push("A reader profile was applied; results describe that reader's settings, not the published page.");
  const environment: Environment = {
    tool: "readability-lab-cli",
    toolVersion: VERSION,
    browser: browserName,
    browserVersion,
    userAgent: baseline?.page.userAgent ?? null,
    viewport,
    colorScheme: opts.colorScheme ?? "light",
    fontsStatus: baseline?.page.fontsStatus ?? null,
    loadState: loadStateAll,
  };
  const recipe = opts.recipe ?? null;
  const report = buildReport({
    target: {
      url,
      title: baseline?.page.title ?? null,
      regionSelector: baseline?.region.selector ?? opts.selector ?? null,
      regionMethod: baseline?.region.method ?? (opts.selector ? "explicit-selector" : "whole-document"),
    },
    environment,
    scenarios,
    observations,
    policy: opts.policy,
    // The calibration recorded is the one that produced the applied CSS in this run.
    proposed: recipe || applied ? { recipe: recipe && baseline?.fit?.charsPerCh ? { ...recipe, calibration: { charsPerCh: baseline.fit.charsPerCh, fontFamily: applied?.fontFamily ?? (baseline.observations.find((o) => o.metric === "font.firstAvailableFamily")?.value as string | null) ?? "page font", sampleId: url, measuredWith: `${browserName} ${browserVersion} at ${viewport.width}×${viewport.height}` } } : recipe, settings: applied } : null,
    preferences: opts.profile ? Object.keys(opts.profile.settings) : [],
    exceptions: opts.exceptions,
    artifacts: shots.map((p) => ({ kind: "screenshot", path: p, description: "Full-page screenshot" })),
    uncertainty,
  });
  return { report, screenshots: shots, operationalErrors: collectOperationalErrors(report) };
}

async function runAxe(page: Page, selector: string, observations: Observation[], uncertainty: string[]): Promise<void> {
  try {
    const require = createRequire(import.meta.url);
    const src = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
    await page.addScriptTag({ content: src });
    const result = await page.evaluate(async (sel) => {
      const axe = (globalThis as unknown as { axe: { run: (ctx: unknown, o: unknown) => Promise<{ violations: { id: string; nodes: { target: string[] }[] }[]; incomplete: { id: string; nodes: unknown[] }[] }>; version: string } }).axe;
      const r = await axe.run(document.querySelector(sel) ?? document, { runOnly: { type: "rule", values: ["color-contrast", "color-contrast-enhanced", "meta-viewport", "link-in-text-block"] } });
      return { version: axe.version, violations: r.violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target.join(" ")) })), incomplete: r.incomplete.map((v) => ({ id: v.id, count: v.nodes.length })) };
    }, selector);
    observations.push({ id: "baseline:integration.axe:1", metric: "integration.axe", value: result.violations.reduce((s, v) => s + v.nodes.length, 0), unit: "violating nodes", status: "measured", method: `axe-core@${result.version}`, scenarioId: "baseline", element: null, distribution: null, unknownReason: null, details: result as unknown as Record<string, unknown> });
    uncertainty.push(`axe-core ${result.version} cross-check: ${result.violations.map((v) => `${v.id} ×${v.nodes.length}`).join(", ") || "no violations"}${result.incomplete.length ? `; incomplete: ${result.incomplete.map((i) => `${i.id} ×${i.count}`).join(", ")}` : ""}. axe results are reported alongside, not merged into findings.`);
  } catch (e) {
    uncertainty.push(`axe-core cross-check unavailable: ${(e as Error).message.split("\n")[0]}`);
  }
}

export { loadJson } from "./io.js";
