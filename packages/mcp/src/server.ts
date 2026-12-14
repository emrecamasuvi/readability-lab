import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import * as z from "zod";
import {
  compareReports,
  comparisonToMarkdown,
  conflictsOf,
  dependentsOfClaim,
  designSpec,
  gate,
  getClaim,
  getRegistry,
  getSource,
  importProfile,
  reportToHtml,
  NRQI,
  Policy,
  QUESTIONS,
  Recipe,
  recipeToCss,
  recipeToTokens,
  Report,
  reportToMarkdown,
  RULES,
  searchClaims,
  staleClaimReferences,
  VERSION,
  type ClaimKind,
  type OutcomeDomain,
} from "@camasuvi/readability-lab-core";
import { ALL_SCENARIOS, inspectUrl, parseViewport, toUrl, type ScenarioKind } from "@camasuvi/readability-lab-cli";
import { createGuard, HELP, parseServerArgs, type ServerOptions } from "./guard.js";

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });



declare const __RL_MCP_VERSION__: string | undefined;
const SERVER_VERSION = typeof __RL_MCP_VERSION__ === "string" ? __RL_MCP_VERSION__ : VERSION;

const KINDS = ["accessibility-failure", "needs-review", "heuristic-deviation", "unsupported-check", "preference", "experiment-idea", "pass"] as const;

export function createServer(options: ServerOptions = { roots: [process.cwd()], allowPrivateNetwork: false }): McpServer {
  const server = new McpServer({ name: "readability-lab", version: SERVER_VERSION });
  const guard = createGuard(options);

  /** An inline object, or a path to a JSON file inside the allowed folders. */
  function loadMaybe<T>(value: unknown, parse: (v: unknown) => T): T | null {
    if (value === undefined || value === null || value === "") return null;
    if (typeof value === "string") return parse(JSON.parse(readFileSync(guard.path(value, "read"), "utf8")));
    return parse(value);
  }

  const inspectShape = {
    target: z.string().describe("URL (http/https) or a local HTML path inside the server's allowed folders. Local dev servers (localhost) are fine; private-network addresses need the server's --allow-private-network flag."),
    selector: z.string().optional().describe("CSS selector of the reading region. Strongly recommended; otherwise auto-detected."),
    viewport: z.string().optional().describe("desktop|laptop|tablet|phone|WIDTHxHEIGHT[@DPR]. Default desktop 1280x800."),
    scenarios: z.array(z.enum(["text-spacing", "reflow-320", "zoom-200"])).optional().describe("Extra scenarios. Default: all three."),
    recipe: z.union([z.string(), z.record(z.string(), z.unknown())]).optional().describe("Recipe object or path to apply before measuring (for proposals)."),
    profile: z.union([z.string(), z.record(z.string(), z.unknown())]).optional().describe("Reader profile object or path to apply."),
    policy: z.union([z.string(), z.record(z.string(), z.unknown())]).optional().describe("Project policy object or path."),
    outDir: z.string().optional().describe("Write report.json/.md/.html and screenshots here (recommended for before/after)."),
    browser: z.enum(["chromium", "firefox", "webkit"]).optional(),
    colorScheme: z.enum(["light", "dark"]).optional().describe("Emulated prefers-color-scheme. Default light."),
    waitFor: z.string().optional().describe("Selector to wait for (dynamic content)."),
  };

  async function runInspect(args: { target: string; selector?: string; viewport?: string; scenarios?: ScenarioKind[]; recipe?: unknown; profile?: unknown; policy?: unknown; outDir?: string; browser?: "chromium" | "firefox" | "webkit"; colorScheme?: "light" | "dark"; waitFor?: string }) {
    const policy = loadMaybe(args.policy, (v) => Policy.parse(v)) ?? undefined;
    const out = args.outDir ? guard.path(args.outDir, "write to") : null;
    const url = toUrl(args.target);
    if (!/^(https?|file):/i.test(url)) throw new Error(`Unsupported target ${args.target}: use an http(s) URL or a local HTML path.`);
    if ((args.browser ?? "chromium") !== "chromium" && !options.allowPrivateNetwork) throw new Error("The network policy needs Chromium. Use the default browser, or start the server with --allow-private-network.");
    const network = await guard.forTarget(url);
    if (network.targetReason) throw new Error(`Refusing to open ${args.target}: ${network.targetReason}.`);
    const { report, operationalErrors } = await inspectUrl({
      requestGuard: options.allowPrivateNetwork && !url.startsWith("file:") ? undefined : network.check,
      target: args.target,
      selector: args.selector ?? null,
      viewport: parseViewport(args.viewport),
      browser: args.browser ?? "chromium",
      colorScheme: args.colorScheme ?? "light",
      scenarios: args.scenarios ?? ALL_SCENARIOS,
      recipe: loadMaybe(args.recipe, (v) => Recipe.parse(v)),
      profile: loadMaybe(args.profile, (v) => importProfile(v)),
      policy,
      privacy: true,
      waitFor: args.waitFor ?? null,
      screenshots: out ? resolve(out, "screenshots") : null,
    });
    if (out) report.artifacts = report.artifacts.map((a) => ({ ...a, path: relative(out, a.path) }));
    const g = gate(report.findings, policy, new Date().toISOString().slice(0, 10));
    const md = reportToMarkdown(report, { gate: g });
    if (out) {
      mkdirSync(out, { recursive: true });
      writeFileSync(resolve(out, "report.json"), JSON.stringify(report, null, 2));
      writeFileSync(resolve(out, "report.md"), md);
      writeFileSync(resolve(out, "report.html"), reportToHtml(report, { gate: g }));
    }
    return { report, gate: g, md, operationalErrors, out };
  }

  server.registerTool(
    "rl_inspect",
    {
      title: "Inspect a reading region in a real browser",
      description:
        "Measures rendered line lengths, typography, contrast, clipping and reflow for the reading region of a page, runs WCAG 1.4.12/1.4.10 checks (real browser) and a 200% zoom approximation, and returns findings separated into accessibility failures, needs-review, heuristic deviations, unsupported checks, preferences and experiment ideas, each with evidence claim IDs. The page is loaded in a local browser, so it makes its own network requests; measurements and reports are not sent anywhere. With outDir, report files and screenshots are written there.",
      inputSchema: inspectShape,
      // Loads arbitrary web pages and can write report files: neither read-only nor closed-world.
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args) => {
      const r = await runInspect(args as never);
      return text(`${r.out ? `Artifacts written to ${r.out}\n\n` : ""}${r.md}`);
    },
  );

  server.registerTool(
    "rl_check",
    {
      title: "Check a page against project policy",
      description: "Like rl_inspect, but returns the policy gate verdict (pass/warn/fail). By default only performed accessibility failures fail; heuristic deviations never do.",
      inputSchema: inspectShape,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args) => {
      const r = await runInspect(args as never);
      return text(JSON.stringify({ status: r.operationalErrors.length ? "error" : r.gate.status, operationalErrors: r.operationalErrors, failing: r.gate.failing.map((f) => ({ title: f.title, ruleId: f.ruleId, wcag: f.wcag, element: f.element?.selector, claimIds: f.claimIds })), warnings: r.gate.warnings.length, excepted: r.gate.excepted.length, expiredExceptions: r.gate.expiredExceptions, artifacts: r.out }, null, 2));
    },
  );

  server.registerTool(
    "rl_compare",
    {
      title: "Compare two reports",
      description: "Compares before/after report.json files. Flags differing conditions (viewport, browser, content fingerprint, scenarios, policy) and separates resolved, introduced, untested and unverified findings. Layout measurements only — never reading-performance results.",
      inputSchema: { before: z.string().describe("Path to before report.json"), after: z.string().describe("Path to after report.json"), out: z.string().optional().describe("Write comparison markdown here") },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ before, after, out }) => {
      const b = Report.parse(JSON.parse(readFileSync(guard.path(before, "read"), "utf8")));
      const a = Report.parse(JSON.parse(readFileSync(guard.path(after, "read"), "utf8")));
      const cmp = compareReports(b, a);
      const md = comparisonToMarkdown(cmp, b, a);
      if (out) {
        const file = guard.path(out, "write to");
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, md);
      }
      return text(md);
    },
  );

  server.registerTool(
    "rl_claims",
    {
      title: "Search the evidence registry",
      description: `Search claims by words, kind (normative/empirical/heuristic/hypothesis) and outcome. Use claim IDs in proposals and reports. Entry questions: ${QUESTIONS.map((q) => `${q.id}: ${q.question}`).join(" | ")}`,
      inputSchema: {
        query: z.string().optional(),
        kinds: z.array(z.enum(["normative", "empirical", "heuristic", "hypothesis"])).optional(),
        outcomes: z.array(z.string()).optional(),
        questionId: z.string().optional(),
        nrqiOnly: z.boolean().optional().describe(`Only claims marked "${NRQI}"`),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query, kinds, outcomes, questionId, nrqiOnly }) => {
      const q = QUESTIONS.find((x) => x.id === questionId);
      if (questionId && !q) throw new Error(`Unknown questionId "${questionId}". Use one of: ${QUESTIONS.map((x) => x.id).join(", ")}.`);
      let list = searchClaims({ text: query, kinds: kinds as ClaimKind[] | undefined, outcomes: outcomes as OutcomeDomain[] | undefined, nrqiOnly });
      // A question names its claims, or describes them by outcome (same logic as the workbench atlas).
      if (q?.claimIds.length) list = list.filter((c) => q.claimIds.includes(c.id));
      else if (q?.query?.outcomes) list = list.filter((c) => c.outcomes.some((o) => q.query!.outcomes!.includes(o)));
      return text(list.map((c) => `${c.id} r${c.revision} [${c.kind}${c.basis ? ", project judgment" : ""}; evidence ${c.evidenceStrength}; ${c.status}] ${c.title}${c.noReliableQuantitativeImprovement ? ` — ${NRQI}` : ""}\n  ${c.plain}`).join("\n") || "No matching claims.");
    },
  );

  server.registerTool(
    "rl_claim",
    {
      title: "Get one claim with sources and dependents",
      description: "Full claim: statement, study extraction (missing statistics stay missing), limitations, conflicts with the claims that weigh them, sources with verification status, and the rules/presets that depend on it.",
      inputSchema: { id: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => {
      const c = getClaim(id);
      if (!c) return text(`No claim ${id}.`);
      return text(JSON.stringify({ claim: c, sources: c.sources.map((s) => ({ ...s, source: getSource(s.sourceId) })), conflicts: conflictsOf(id), dependents: dependentsOfClaim(id) }, null, 2));
    },
  );

  server.registerTool(
    "rl_recipe",
    {
      title: "Export or validate a recipe",
      description: "Turn a recipe into scoped CSS, DTCG design tokens or a design spec, or validate it (including stale claim revisions). Prefer mapping values onto the project's existing tokens over pasting the CSS globally.",
      inputSchema: {
        recipe: z.union([z.string(), z.record(z.string(), z.unknown())]),
        format: z.enum(["css", "tokens", "spec", "validate"]),
        scope: z.string().optional(),
        important: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ recipe, format, scope, important }) => {
      const r = loadMaybe(recipe, (v) => Recipe.parse(v));
      if (!r) throw new Error("recipe is required: pass a recipe object or the path of a recipe JSON file.");
      if (format === "css") return text(recipeToCss(r, { scope, important }));
      if (format === "tokens") return text(JSON.stringify(recipeToTokens(r), null, 2));
      if (format === "spec") return text(designSpec(r));
      const stale = staleClaimReferences(r);
      return text(stale.length ? `Valid, but ${stale.length} claim reference(s) changed:\n${stale.map((s) => `- ${s.claimId}: r${s.recordedRevision} → ${s.currentRevision ?? "missing"} (${s.status})`).join("\n")}` : "Valid recipe; claim references are current.");
    },
  );

  server.registerTool(
    "rl_rules",
    {
      title: "List inspection rules",
      description: "Rules the inspector applies, their possible finding kinds, WCAG criteria and claim IDs.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => text(JSON.stringify({ registry: getRegistry().registryVersion, findingKinds: KINDS, rules: RULES }, null, 2)),
  );

  return server;
}

export async function main(argv: string[] = process.argv.slice(2)) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.error(HELP); // stdout carries the protocol
    return;
  }
  const server = createServer(parseServerArgs(argv, process.cwd()));
  await server.connect(new StdioServerTransport());
}
