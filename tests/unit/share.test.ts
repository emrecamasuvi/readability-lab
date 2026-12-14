import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  buildReport,
  buildShareSummary,
  decodeReportShare,
  DEFAULT_VIEWER_URL,
  encodeReportShare,
  encodeShareSummary,
  gate,
  MAX_FRAGMENT,
  ShareDecodeError,
  shareUrl,
  toBase64Url,
  webStreamCodec,
  type Observation,
  type Report,
  type Scenario,
} from "../../packages/core/src/index.js";
import { nodeZlibCodec } from "../../packages/cli/src/share.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const cliBin = resolve(here, "../../packages/cli/bin/rlab.mjs");

const scen = (id: string, kind: Scenario["kind"]): Scenario => ({
  id,
  label: id,
  kind,
  fidelity: "real-browser",
  description: id,
  viewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
  appliedCss: null,
});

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

function sampleReport(url = "https://example.com/article?token=secret#frag"): Report {
  const observations: Observation[] = [
    obs({ metric: "scenario.completed", value: true }),
    obs({ metric: "layout.cpl", value: 64, element: { selector: "main", box: null, textSample: "Whole main text", matchedSelectors: [] }, distribution: { count: 42, min: 48, p10: 55, median: 64, mean: 63, p90: 71, max: 75, histogram: [] } }),
    obs({ metric: "text.fontSizePx", value: 18 }),
    obs({ metric: "text.lineHeightRatio", value: 1.55 }),
    obs({ metric: "contrast.sample", value: 3.2, element: { selector: ".muted", box: null, textSample: "Secret user snippet", matchedSelectors: [] }, details: { fg: "#999999", bg: "#ffffff", large: false, elementCount: 2, layersVerified: true } }),
    obs({ metric: "contrast.sample", value: 5.5, element: { selector: ".sub", box: null, textSample: "Subhead sample", matchedSelectors: [] }, details: { fg: "#666666", bg: "#ffffff", large: false, elementCount: 4, layersVerified: true } }),
    obs({ metric: "contrast.sample", value: 12.1, element: { selector: "p", box: null, textSample: "Body copy", matchedSelectors: [] }, details: { fg: "#1b1b1b", bg: "#ffffff", large: false, elementCount: 15, layersVerified: true } }),
  ];
  return buildReport({
    target: { url, title: "Sample Article", regionSelector: "main", regionMethod: "explicit-selector" },
    environment: { tool: "readability-lab-cli", toolVersion: "0.3.0", browser: "chromium", browserVersion: "158", viewport: { width: 1280, height: 800, deviceScaleFactor: 1 }, colorScheme: "light", fontsStatus: "loaded", loadState: "networkidle" },
    scenarios: [scen("baseline", "baseline")],
    observations,
  });
}

function hasKey(obj: unknown, key: string): boolean {
  if (!obj || typeof obj !== "object") return false;
  if (Array.isArray(obj)) return obj.some((x) => hasKey(x, key));
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (k === key) return true;
    if (hasKey(v, key)) return true;
  }
  return false;
}

describe("share summary codec", () => {
  it("round-trips a report summary under 3000 chars and matches Web Streams / Node zlib codecs interchangeably", async () => {
    const r = sampleReport();
    const g = gate(r.findings, undefined, "2026-12-14");
    const built = buildShareSummary(r, { gate: g });
    const fragWeb = await encodeReportShare(r, { gate: g, codec: webStreamCodec() });
    const fragNode = await encodeReportShare(r, { gate: g, codec: nodeZlibCodec() });
    expect(fragWeb.length).toBeLessThanOrEqual(3000);
    expect(fragNode.length).toBeLessThanOrEqual(3000);
    expect(await decodeReportShare(fragWeb, nodeZlibCodec())).toEqual(built);
    expect(await decodeReportShare(fragNode, webStreamCodec())).toEqual(built);
    expect(shareUrl(fragWeb)).toBe(`${DEFAULT_VIEWER_URL}#${fragWeb}`);
  });

  it("redacts file:// paths, strips credentials/queries/titles and scrubs error strings by default", async () => {
    const fileRep = sampleReport("file:///Users/alice/private/draft.html");
    fileRep.observations.push(obs({ metric: "measurement.error", value: null, status: "unknown", unknownReason: "Scenario failed: net::ERR_FILE_NOT_FOUND at file:///Users/alice/private/draft.html" }));
    const fileSum = buildShareSummary(fileRep);
    expect(fileSum.tg.u).toBe("draft.html");
    expect(fileSum.tg.ti).toBeUndefined();
    expect(fileSum.fl.red).toEqual(["file"]);
    expect(JSON.stringify(fileSum)).not.toContain("/Users/alice");

    const httpRep = sampleReport("https://user:pass@example.com/page?token=abc#sec");
    httpRep.observations.push(obs({ metric: "measurement.error", value: null, status: "unknown", unknownReason: "HTTP 500 for https://user:pass@example.com/page?token=abc#sec" }));
    const privSum = buildShareSummary(httpRep);
    expect(privSum.tg.u).toBe("https://example.com/page");
    expect(privSum.tg.ti).toBeUndefined();
    expect(privSum.fl.priv).toBe(true);
    expect(privSum.fl.red).toEqual(["auth", "query"]);
    expect(hasKey(privSum, "x")).toBe(false);
    expect(JSON.stringify(privSum)).not.toContain("Secret user snippet");
    expect(JSON.stringify(privSum)).not.toContain("token=abc");
    expect(JSON.stringify(privSum)).not.toContain("user:pass");

    const openSum = buildShareSummary(httpRep, { privacy: false });
    expect(openSum.tg.u).toBe("https://example.com/page?token=abc#sec");
    expect(openSum.tg.ti).toBe("Sample Article");
    expect(openSum.fl.priv).toBe(false);
    expect(JSON.stringify(openSum)).toContain("Secret user snippet");
    expect(JSON.stringify(openSum)).not.toContain("user:pass");
  });

  it("truncates repetitive findings exceeding MAX_INFLATED even when compressed fragment is small", async () => {
    const observations: Observation[] = [
      obs({ metric: "scenario.completed", value: true }),
      ...Array.from({ length: 350 }, (_, i) =>
        obs({
          metric: "contrast.sample",
          value: null,
          status: "unknown",
          unknownReason: "background image or gradient on div",
          element: { selector: `#item-${i}`, box: null, textSample: "Card", matchedSelectors: [] },
        }),
      ),
    ];
    const repetitive = buildReport({
      target: { url: "https://example.com/cards", title: "Cards", regionSelector: "main", regionMethod: "explicit-selector" },
      environment: { tool: "readability-lab-cli", toolVersion: "0.3.0", browser: "chromium", browserVersion: "158", viewport: { width: 1280, height: 800, deviceScaleFactor: 1 }, colorScheme: "light", fontsStatus: "loaded", loadState: "networkidle" },
      scenarios: [scen("baseline", "baseline")],
      observations,
    });
    const frag = await encodeReportShare(repetitive, { codec: nodeZlibCodec() });
    expect(frag.length).toBeLessThanOrEqual(MAX_FRAGMENT);
    const decoded = await decodeReportShare(frag, webStreamCodec());
    expect(decoded.n.R).toBe(350);
    expect(decoded.fl.trunc?.length).toBeGreaterThan(0);
  });

  it("uses gate failing/warning counts when gated (excluding excepted failures)", () => {
    const r = sampleReport();
    const exPolicy = {
      format: "readability-lab/policy" as const,
      formatVersion: 1 as const,
      exceptions: [{ ruleId: "contrast-aa", selector: null, reason: "legacy", approvedBy: null, reviewBy: "2099-01-01" }],
    };
    const rEx = buildReport({ target: r.target, environment: r.environment, scenarios: r.scenarios, observations: r.observations, policy: exPolicy });
    const g = gate(rEx.findings, exPolicy, "2026-12-14");
    const sum = buildShareSummary(rEx, { gate: g });
    expect(sum.vd.st).toBe("pass");
    expect(sum.vd.f).toBe(0);
    expect(sum.vd.exc).toBe(1);
  });

  it("truncates huge reports to fit MAX_FRAGMENT while keeping true counts and first failures", async () => {
    const observations: Observation[] = [
      obs({ metric: "scenario.completed", value: true }),
      ...Array.from({ length: 300 }, (_, i) =>
        obs({
          metric: "contrast.sample",
          value: 1.5 + ((i * 7) % 28) * 0.1,
          element: {
            selector: `#sec-${i.toString(36)}-${(i * 2654435761 >>> 0).toString(36)} > div.p-${i} > span.t-${(i * 131) % 997}`,
            box: null,
            textSample: `Sample ${i}`,
            matchedSelectors: [],
          },
          details: {
            fg: `#${((i * 73) % 200 + 40).toString(16).padStart(2, "0")}${((i * 41) % 200 + 40).toString(16).padStart(2, "0")}${((i * 19) % 200 + 40).toString(16).padStart(2, "0")}`,
            bg: "#ffffff",
            large: false,
            elementCount: 1,
            layersVerified: true,
          },
        }),
      ),
    ];
    const huge = buildReport({
      target: { url: "https://example.com/huge", title: "Huge page", regionSelector: "main", regionMethod: "explicit-selector" },
      environment: { tool: "readability-lab-cli", toolVersion: "0.3.0", browser: "chromium", browserVersion: "158", viewport: { width: 1280, height: 800, deviceScaleFactor: 1 }, colorScheme: "light", fontsStatus: "loaded", loadState: "networkidle" },
      scenarios: [scen("baseline", "baseline")],
      observations,
    });
    const frag = await encodeReportShare(huge, { codec: nodeZlibCodec(), maxFragment: 1600 });
    expect(frag.length).toBeLessThanOrEqual(1600);
    const decoded = await decodeReportShare(frag, webStreamCodec());
    expect(decoded.n.F).toBe(300);
    expect(decoded.fl.trunc?.length).toBeGreaterThan(0);
    expect(decoded.a.some((f) => f.k === "F")).toBe(true);
  });

  it("rejects malformed, newer-version, bomb, and invalid-shape payloads with typed error codes", async () => {
    const failCode = async (input: string) => {
      try {
        await decodeReportShare(input);
        return "ok";
      } catch (e) {
        return e instanceof ShareDecodeError ? e.code : "other";
      }
    };
    expect(await failCode("bad")).toBe("prefix");
    expect(await failCode("#v2.abc")).toBe("version");
    expect(await failCode("#v1.!!!")).toBe("base64");
    expect(await failCode("#v1.AAAA")).toBe("inflate");

    const bomb = `v1.${toBase64Url(new Uint8Array(deflateRawSync(Buffer.alloc(1024 * 1024))))}`;
    expect(await failCode(bomb)).toBe("too-large");

    const notJson = `v1.${toBase64Url(new Uint8Array(deflateRawSync(Buffer.from("not json"))))}`;
    expect(await failCode(notJson)).toBe("json");

    const badShape = `v1.${toBase64Url(new Uint8Array(deflateRawSync(Buffer.from(JSON.stringify({ v: 1, tg: "nope" })))))}`;
    expect(await failCode(badShape)).toBe("shape");

    // Claim IDs outside /^C-[A-Z0-9]+-\d{3}$/ are stripped by the validator.
    const sum = buildShareSummary(sampleReport());
    sum.a[0]!.i = ["../../evil", "C-CONTRAST-001"];
    const frag = await encodeShareSummary(sum);
    const decoded = await decodeReportShare(frag);
    expect(decoded.a[0]!.i).toEqual(["C-CONTRAST-001"]);
  });

  it("CLI rlab share outputs a valid URL, supports --json, and rejects bad --base-url", () => {
    const dir = mkdtempSync(join(tmpdir(), "rl-share-"));
    const file = join(dir, "report.json");
    writeFileSync(file, JSON.stringify(sampleReport()));
    try {
      const out = execFileSync("node", [cliBin, "share", file], { stdio: "pipe" }).toString().trim();
      expect(out.split("\n")).toHaveLength(1);
      expect(out.startsWith(`${DEFAULT_VIEWER_URL}#v1.`)).toBe(true);

      const j = JSON.parse(execFileSync("node", [cliBin, "share", file, "--gate", "--json"], { stdio: "pipe" }).toString()) as { url: string; fragmentChars: number; urlChars: number; truncated: boolean; redacted: string[] };
      expect(j.fragmentChars).toBeGreaterThan(20);
      expect(j.urlChars).toBe(j.url.length);
      expect(j.redacted).toEqual(["query"]);

      let badCode = 0;
      try {
        execFileSync("node", [cliBin, "share", file, "--base-url", "http://evil.example/"], { stdio: "pipe" });
      } catch (e) {
        badCode = (e as { status: number }).status;
      }
      expect(badCode).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
