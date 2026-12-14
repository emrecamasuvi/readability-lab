// MCP server over stdio: tools are listed and operate the shared engine.
import { expect, test } from "@playwright/test";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "../../packages/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js";
import { StdioClientTransport } from "../../packages/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const bin = resolve(here, "../../packages/mcp/bin/readability-lab-mcp.mjs");

test("MCP tools list, search evidence and inspect a page", async () => {
  const client = new Client({ name: "rl-test", version: "0.0.0" });
  const out = mkdtempSync(join(tmpdir(), "rl-mcp-"));
  await client.connect(new StdioClientTransport({ command: "node", args: [bin, "--root", resolve(here, "../.."), "--root", out] }));
  try {
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual(["rl_check", "rl_claim", "rl_claims", "rl_compare", "rl_inspect", "rl_recipe", "rl_rules"]);
    const claims = await client.callTool({ name: "rl_claims", arguments: { questionId: "lh-16-vs-15" } });
    expect(JSON.stringify(claims.content)).toContain("C-LH-003");
    const res = await client.callTool({ name: "rl_inspect", arguments: { target: resolve(here, "../../fixtures/broken-contrast.html"), selector: "#story", scenarios: ["text-spacing"], outDir: out } });
    const t = (res.content as { text: string }[])[0]!.text;
    expect(t).toContain("Accessibility failure (check performed)");
    expect(t).toContain("C-CONTRAST-001");
    expect(existsSync(join(out, "report.json"))).toBe(true);
    const chk = await client.callTool({ name: "rl_check", arguments: { target: resolve(here, "../../fixtures/wide-measure.html"), scenarios: [] } });
    expect(JSON.parse((chk.content as { text: string }[])[0]!.text).status).toBe("pass"); // heuristics never fail by default
    const dark = await client.callTool({ name: "rl_inspect", arguments: { target: resolve(here, "../../fixtures/article-balanced.html"), scenarios: [], colorScheme: "dark" } });
    const darkText = (dark.content as { text: string }[])[0]!.text;
    expect(darkText).toContain("color scheme dark");
    expect(darkText).toContain("### Experiment idea");
  } finally {
    await client.close();
  }
});

test("MCP server refuses local files, outputs and inputs outside its folders, and reports honest annotations", async () => {
  const root = mkdtempSync(join(tmpdir(), "rl-mcp-root-"));
  const outside = mkdtempSync(join(tmpdir(), "rl-mcp-outside-"));
  const client = new Client({ name: "rl-test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: "node", args: [bin, "--root", root] }));
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    return { error: !!r.isError, text: (r.content as { text: string }[])[0]!.text };
  };
  try {
    // A local file outside the allowed folder is never opened, with or without an output folder.
    for (const target of ["/etc/hosts", "file:///etc/hosts"]) {
      const r = await call("rl_inspect", { target, scenarios: [], outDir: join(root, "lfi") });
      expect(r).toMatchObject({ error: true, text: expect.stringContaining("outside the allowed folders") });
    }
    expect(existsSync(join(root, "lfi"))).toBe(false);
    // Writing outside the allowed folder is refused before anything runs.
    expect(await call("rl_inspect", { target: "http://localhost:4320/fixtures/article-balanced.html", scenarios: [], outDir: join(outside, "x") })).toMatchObject({ error: true, text: expect.stringContaining("Refusing to write") });
    expect(await call("rl_compare", { before: join(outside, "a.json"), after: join(outside, "b.json") })).toMatchObject({ error: true, text: expect.stringContaining("Refusing to read") });
    expect(await call("rl_recipe", { recipe: "/etc/hosts", format: "css" })).toMatchObject({ error: true, text: expect.stringContaining("Refusing to read") });
    // Private-network and metadata addresses need an explicit flag.
    for (const target of ["http://169.254.169.254/latest/meta-data/", "http://10.0.0.1/"]) expect(await call("rl_check", { target, scenarios: [] })).toMatchObject({ error: true, text: expect.stringContaining("--allow-private-network") });
    // A dev server on this machine still works.
    expect(JSON.parse((await call("rl_check", { target: "http://localhost:4320/fixtures/article-balanced.html", scenarios: [] })).text).status).not.toBe("error");
    // Input problems are reported, not crashes; question filters by outcome work.
    expect(await call("rl_recipe", { recipe: "", format: "css" })).toMatchObject({ error: true, text: expect.stringContaining("recipe is required") });
    expect(await call("rl_claims", { questionId: "nope" })).toMatchObject({ error: true, text: expect.stringContaining("Unknown questionId") });
    const all = (await call("rl_claims", {})).text.split("\n").length;
    expect((await call("rl_claims", { questionId: "outcomes" })).text.split("\n").length).toBeLessThan(all);
    const tools = (await client.listTools()).tools;
    for (const name of ["rl_inspect", "rl_check"]) expect(tools.find((t) => t.name === name)!.annotations).toMatchObject({ readOnlyHint: false, openWorldHint: true });
  } finally {
    await client.close();
  }
});
