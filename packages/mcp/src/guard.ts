// What the MCP server lets an agent reach: which local paths it may read or write, and which
// addresses the browser may request. The agent's instructions can come from untrusted text
// (a web page, an issue), so the defaults assume a hostile caller.
import { lookup } from "node:dns/promises";
import { realpathSync } from "node:fs";
import { isIP } from "node:net";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export interface ServerOptions {
  /** Folders the tools may read from and write to. Default: the working directory. */
  roots: string[];
  /** Allow private-network and link-local addresses, and loopback from public pages. */
  allowPrivateNetwork: boolean;
}

export type AddressClass = "public" | "loopback" | "private" | "link-local";

/** Classify an IP literal. Unknown or special ranges are treated as private, never as public. */
export function classifyIp(ip: string): AddressClass {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return classifyIp(mapped[1]!);
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    if (a === 127) return "loopback";
    if (a === 169 && b === 254) return "link-local"; // includes cloud metadata services
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return "private";
    if (a === 0 || (a === 100 && b >= 64 && b <= 127) || a >= 224) return "private"; // unspecified, CGNAT, multicast, reserved
    return "public";
  }
  const v6 = ip.toLowerCase();
  if (v6 === "::1") return "loopback";
  if (v6 === "::") return "private";
  if (/^fe[89ab]/.test(v6)) return "link-local";
  if (/^f[cd]/.test(v6) || /^ff/.test(v6)) return "private";
  return "public";
}

const RANK: Record<AddressClass, number> = { public: 0, loopback: 1, private: 2, "link-local": 3 };

/** Classify a host name by every address it resolves to; the least public one wins. */
export async function classifyHost(host: string): Promise<AddressClass> {
  const name = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (isIP(name)) return classifyIp(name);
  if (name === "localhost" || name.endsWith(".localhost")) return "loopback";
  const addresses = await lookup(name, { all: true }).catch(() => []);
  if (!addresses.length) return "public"; // does not resolve: the request will simply fail
  return addresses.map((a) => classifyIp(a.address)).reduce((x, y) => (RANK[y] > RANK[x] ? y : x));
}

/** Real path of a file that may not exist yet: resolve the nearest existing ancestor. */
function realish(path: string): string {
  let existing = resolve(path);
  const rest: string[] = [];
  for (;;) {
    try {
      return resolve(realpathSync(existing), ...rest);
    } catch {
      const parent = dirname(existing);
      if (parent === existing) return resolve(path);
      rest.unshift(existing.slice(parent.length).replace(/^[\\/]/, ""));
      existing = parent;
    }
  }
}

export function createGuard(options: ServerOptions) {
  const roots = options.roots.map((r) => realish(r));
  const inRoots = (path: string) => {
    const real = realish(path);
    return roots.some((root) => real === root || real.startsWith(root.endsWith(sep) ? root : root + sep));
  };
  /** Resolve a path argument, refusing anything outside the allowed folders (symlinks resolved). */
  const path = (value: string, purpose: string): string => {
    if (!inRoots(value)) throw new Error(`Refusing to ${purpose} ${resolve(value)}: it is outside the allowed folders (${roots.join(", ")}). Start the server with --root <dir> to allow another folder.`);
    return resolve(value);
  };
  const hosts = new Map<string, Promise<AddressClass>>();
  const hostClass = (host: string) => {
    if (!hosts.has(host)) hosts.set(host, classifyHost(host));
    return hosts.get(host)!;
  };
  /**
   * A request guard for one inspection. Public pages may only reach public addresses; a page
   * on this machine (loopback or a local file) may also reach loopback, so dev servers work.
   */
  const forTarget = async (target: string) => {
    const t = new URL(target);
    const targetClass: AddressClass | "file" = t.protocol === "file:" ? "file" : /^https?:$/.test(t.protocol) ? await hostClass(t.hostname) : "public";
    const check = async (url: string): Promise<string | null> => {
      let u: URL;
      try {
        u = new URL(url);
      } catch {
        return "unparseable URL";
      }
      if (u.protocol === "file:") {
        if (targetClass !== "file") return "a web page may not load local files";
        return inRoots(fileURLToPath(u)) ? null : "local file outside the allowed folders";
      }
      if (!/^https?:$/.test(u.protocol)) return null; // data:, blob:, about: carry no network access
      if (options.allowPrivateNetwork) return null;
      const cls = await hostClass(u.hostname);
      if (cls === "public") return null;
      if (cls === "loopback") return targetClass === "loopback" || targetClass === "file" ? null : "a public page may not reach this machine's own services";
      return `${cls} network address; start the server with --allow-private-network to allow it`;
    };
    return { check, targetReason: await check(target) };
  };
  return { path, inRoots, forTarget, roots };
}

/** Parse `readability-lab-mcp` arguments. */
export function parseServerArgs(argv: string[], cwd: string): ServerOptions {
  const roots: string[] = [];
  let allowPrivateNetwork = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--root") {
      const dir = argv[++i];
      if (!dir) throw new Error("--root needs a folder");
      roots.push(resolve(cwd, dir));
    } else if (a.startsWith("--root=")) roots.push(resolve(cwd, a.slice(7)));
    else if (a === "--allow-private-network") allowPrivateNetwork = true;
    else if (a === "--help" || a === "-h") throw new Error(HELP);
    else throw new Error(`Unknown argument ${a}\n\n${HELP}`);
  }
  return { roots: roots.length ? roots : [cwd], allowPrivateNetwork };
}

export const HELP = `readability-lab-mcp — Readability Lab MCP server (stdio)

Options:
  --root <dir>               Folder the tools may read from and write to. Repeatable.
                             Default: the folder the server is started in.
  --allow-private-network    Let pages reach private-network and link-local addresses,
                             and let public pages reach this machine's own services.

By default a page being inspected can reach public addresses, and a page served from this
machine (localhost or a local file) can also reach localhost.`;
