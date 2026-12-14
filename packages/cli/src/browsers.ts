import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { OperationalError } from "./errors.js";

export const BROWSERS = ["chromium", "firefox", "webkit"] as const;
export type BrowserKind = (typeof BROWSERS)[number];

export const isMissingBrowserError = (e: unknown): boolean =>
  /Executable doesn't exist at /.test(String((e as Error)?.message ?? e));

export const isMissingHostDepsError = (e: unknown): boolean =>
  /Host system is missing dependencies/.test(String((e as Error)?.message ?? e));

export function playwrightCli(): { cli: string; version: string } | null {
  try {
    const manifest = createRequire(import.meta.url).resolve("playwright/package.json");
    const version = (JSON.parse(readFileSync(manifest, "utf8")) as { version?: string }).version ?? "unknown";
    return { cli: resolve(dirname(manifest), "cli.js"), version };
  } catch {
    return null;
  }
}

export function installArgs(kind: BrowserKind, withDeps = false): string[] {
  return [
    "install",
    ...(withDeps ? ["--with-deps"] : []),
    ...(kind === "chromium" ? ["--only-shell", "chromium"] : [kind]),
  ];
}

const isTruthyEnv = (v: string | undefined): boolean => {
  const s = v?.trim().toLowerCase();
  return !!s && s !== "0" && s !== "false";
};

export function skipDownload(env: NodeJS.ProcessEnv = process.env): boolean {
  return isTruthyEnv(env.RLAB_SKIP_BROWSER_DOWNLOAD) || isTruthyEnv(env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD);
}

export function installHint(kind: BrowserKind, err?: unknown): string {
  const withDeps = isMissingHostDepsError(err);
  const rlabCmd = `rlab install-browser${kind === "chromium" ? "" : ` --browser ${kind}`}${withDeps ? " --with-deps" : ""}`;
  if (withDeps) return `${rlabCmd} (needs root or sudo)`;
  const pw = playwrightCli();
  if (!pw) return rlabCmd;
  return `${rlabCmd} (or: node ${JSON.stringify(pw.cli)} ${installArgs(kind).join(" ")})`;
}

export async function installBrowser(kind: BrowserKind, opts: { withDeps?: boolean } = {}): Promise<void> {
  const pw = playwrightCli();
  if (!pw) throw new OperationalError(`Could not locate Playwright CLI to install ${kind}.`);
  const args = [pw.cli, ...installArgs(kind, !!opts.withDeps)];
  await new Promise<void>((ok, fail) => {
    const child = spawn(process.execPath, args, { stdio: ["ignore", 2, 2] });
    child.once("error", (err) => fail(new OperationalError(`Could not run Playwright installer for ${kind}: ${err.message}`)));
    child.once("exit", (code, signal) => {
      if (code === 0) ok();
      else fail(new OperationalError(`Playwright installer for ${kind} exited with ${signal ? `signal ${signal}` : `code ${code ?? 1}`}`));
    });
  });
}
