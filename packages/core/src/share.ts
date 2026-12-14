import { groupAaa } from "./aaa.js";
import type { GateResult } from "./rules.js";
import type { Finding, FindingKind, Report } from "./schemas/report.js";

export const DEFAULT_VIEWER_URL = "https://camasuvi.net/readability/view/";
export const SHARE_PREFIX = "v1.";
/** Safe across chat apps, email clients, and browsers. */
export const MAX_FRAGMENT = 8000;
/** Decompression bomb guard (largest real summary is ~7.5 KB). */
export const MAX_INFLATED = 64 * 1024;

export type ShareKindCode = "F" | "R" | "H" | "U" | "P" | "E";
export type ShareTruncStep = "p" | "np" | "h" | "aaa" | "w" | "a";
export type ShareRedaction = "file" | "query" | "auth";

export interface ShareFinding {
  k: ShareKindCode;
  r: string;
  t: string;
  w: string;
  s?: string;
  c?: string;
  e?: string;
  x?: string;
  i?: string[];
  g?: string;
  ex?: string;
}

export interface ShareAaaRow {
  x?: string;
  fg: string;
  bg: string;
  r: string;
  tgt: string;
  n: number;
  e: string;
}

export type SharePassRow = [ruleId: string, title: string, scenario?: string];

export interface ShareSummaryV1 {
  v: 1;
  d: string;
  tg: { u: string; ti?: string; rs?: string; rm: string };
  en: { tool: string; tv: string; b?: string; bv?: string; vw: number; vh: number; dpr: number; cs: string; fs?: string };
  rv: string;
  vd: { st: "pass" | "warn" | "fail" | "error" | "ungated"; f: number; r: number; exc?: number; exp?: number };
  err?: string[];
  m: {
    cpl: number | null;
    cp10?: number;
    cp90?: number;
    lines?: number;
    fpx: number | null;
    lh: number | null;
    minC: number | null;
  };
  sc: [done: number, total: number];
  n: Partial<Record<ShareKindCode | "P0", number>>;
  a: ShareFinding[];
  aaa?: ShareAaaRow[];
  h?: ShareFinding[];
  p?: SharePassRow[];
  np?: string[];
  u?: string[];
  fl: { priv: boolean; trunc?: ShareTruncStep[]; red?: ShareRedaction[] };
}

export interface ShareOptions {
  /** Strip text samples and URL query strings. Defaults to true for share links. */
  privacy?: boolean;
  gate?: GateResult;
  baseUrl?: string;
  maxFragment?: number;
}

export interface Codec {
  deflate(bytes: Uint8Array): Promise<Uint8Array>;
  inflate(bytes: Uint8Array, maxBytes: number): Promise<Uint8Array>;
}

export type ShareDecodeErrorCode = "prefix" | "version" | "base64" | "inflate" | "too-large" | "json" | "shape" | "unsupported";

export class ShareDecodeError extends Error {
  readonly code: ShareDecodeErrorCode;
  constructor(code: ShareDecodeErrorCode, message: string) {
    super(message);
    this.name = "ShareDecodeError";
    this.code = code;
  }
}

const CLAIM_RE = /^C-[A-Z0-9]+-\d{3}$/;
const KIND_TO_CODE: Record<FindingKind, ShareKindCode | "P0"> = {
  "accessibility-failure": "F",
  "needs-review": "R",
  "heuristic-deviation": "H",
  "unsupported-check": "U",
  preference: "P",
  "experiment-idea": "E",
  pass: "P0",
};
const VALID_CODES = new Set<string>(["F", "R", "H", "U", "P", "E"]);
const VALID_COUNT_KEYS = new Set<string>(["F", "R", "H", "U", "P", "E", "P0"]);
const VALID_VERDICTS = new Set<string>(["pass", "warn", "fail", "error", "ungated"]);
const VALID_TRUNC = new Set<string>(["p", "np", "h", "aaa", "w", "a"]);
const VALID_RED = new Set<string>(["file", "query", "auth"]);

const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, " ").trim();
const cap = (s: string, max: number) => oneLine(s).slice(0, max);

function redactTargetUrl(raw: string, privacy: boolean): { url: string; red: ShareRedaction[] } {
  const red: ShareRedaction[] = [];
  try {
    const u = new URL(raw);
    if (u.protocol === "file:") {
      const base = u.pathname.split("/").filter(Boolean).pop() ?? "local.html";
      let name = base;
      try {
        name = decodeURIComponent(base);
      } catch {
        /* keep raw basename */
      }
      red.push("file");
      return { url: cap(name, 200), red };
    }
    if (u.protocol === "http:" || u.protocol === "https:") {
      if (u.username || u.password) {
        u.username = "";
        u.password = "";
        red.push("auth");
      }
      if (privacy && (u.search || u.hash)) {
        u.search = "";
        u.hash = "";
        red.push("query");
      }
      return { url: cap(u.toString(), 300), red };
    }
    return { url: "(redacted)", red };
  } catch {
    return { url: "(redacted)", red };
  }
}

function makeScrubber(rawUrl: string, redactedUrl: string, privacy: boolean): (s: string) => string {
  const targets = new Set<string>();
  if (rawUrl && rawUrl !== redactedUrl) {
    targets.add(rawUrl);
    try {
      const dec = decodeURI(rawUrl);
      if (dec !== rawUrl) targets.add(dec);
    } catch {
      /* ignore malformed escapes */
    }
  }
  return (input: string) => {
    let out = input;
    for (const t of targets) out = out.replaceAll(t, redactedUrl);
    // Catch any local file:// paths embedded in browser error strings (e.g. Playwright net::ERR lines).
    out = out.replace(/file:\/\/\/[^\s"'<>]+/gi, (m) => redactTargetUrl(m, true).url);
    if (privacy) {
      // Strip userinfo or query strings on any http(s) URLs appearing inside error messages.
      out = out.replace(/https?:\/\/[^\s"'<>]+/gi, (m) => redactTargetUrl(m, true).url);
    }
    return out;
  };
}

function toShareFinding(f: Finding, privacy: boolean, regionSelector: string | null, scrub: (s: string) => string): ShareFinding | null {
  const code = KIND_TO_CODE[f.kind];
  if (code === "P0") return null;
  const sf: ShareFinding = {
    k: code,
    r: cap(f.ruleId, 60),
    t: cap(scrub(f.title), 200),
    w: cap(scrub(f.reason), 600),
  };
  if (f.suggestion) sf.s = cap(scrub(f.suggestion), 300);
  if (f.scenarioId && f.scenarioId !== "baseline") sf.c = cap(f.scenarioId, 40);
  if (f.element?.selector) sf.e = cap(f.element.selector, 120);
  if (!privacy && f.element?.textSample && f.element.selector !== regionSelector) sf.x = cap(f.element.textSample, 80);
  const claims = f.claimIds.filter((id) => CLAIM_RE.test(id));
  if (claims.length) sf.i = claims.slice(0, 12);
  if (f.wcag) sf.g = `${f.wcag.criterion} ${f.wcag.level}`;
  if (f.exception?.reason) sf.ex = cap(scrub(f.exception.reason), 200);
  return sf;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function buildShareSummary(r: Report, opts: ShareOptions = {}): ShareSummaryV1 {
  const privacy = opts.privacy ?? true;
  const { url, red } = redactTargetUrl(r.target.url, privacy);
  const scrub = makeScrubber(r.target.url, url, privacy);
  const opErrors = r.observations.filter((o) => o.metric === "measurement.error").map((o) => cap(scrub(o.unknownReason ?? "unknown error"), 300));
  const baseObs = (metric: string) => r.observations.find((o) => o.metric === metric && o.scenarioId === "baseline");
  const cplObs = baseObs("layout.cpl");
  const fsObs = baseObs("text.fontSizePx");
  const lhObs = baseObs("text.lineHeightRatio");
  const contrastVals = r.observations
    .filter((o) => o.metric === "contrast.sample" && o.scenarioId === "baseline" && o.status === "measured" && o.details.layersVerified !== false && typeof o.value === "number")
    .map((o) => o.value as number);
  const minC = contrastVals.length ? round2(Math.min(...contrastVals)) : null;

  const counts: Partial<Record<ShareKindCode | "P0", number>> = {};
  for (const f of r.findings) {
    const c = KIND_TO_CODE[f.kind];
    counts[c] = (counts[c] ?? 0) + 1;
  }

  const scDone = r.scenarios.filter((s) => r.observations.some((o) => o.metric === "scenario.completed" && o.scenarioId === s.id && o.value === true)).length;
  const trunc: ShareTruncStep[] = [];

  const failFindings = r.findings.filter((f) => f.kind === "accessibility-failure");
  const reviewFindings = r.findings.filter((f) => f.kind === "needs-review");
  const allActionable = [...failFindings, ...reviewFindings]
    .map((f) => toShareFinding(f, privacy, r.target.regionSelector, scrub))
    .filter((x): x is ShareFinding => x !== null);
  const actionable = allActionable.slice(0, 200);
  if (allActionable.length > 200) trunc.push("a");

  const heur = r.findings.filter((f) => f.kind === "heuristic-deviation");
  const aaaSrc = heur.filter((f) => f.ruleId === "contrast-target" && !f.exception);
  const otherHeur = heur.filter((f) => !(f.ruleId === "contrast-target" && !f.exception));
  const allAaaRows: ShareAaaRow[] = groupAaa(aaaSrc, r.observations, r.policy).map((row) => ({
    ...(!privacy && row.textSample ? { x: cap(row.textSample, 80) } : {}),
    fg: cap(row.fg, 40),
    bg: cap(row.bg, 40),
    r: cap(row.ratio, 20),
    tgt: cap(row.target || "—", 20),
    n: row.elements,
    e: cap(row.selector, 120),
  }));
  const aaaRows = allAaaRows.slice(0, 200);
  if (allAaaRows.length > 200) trunc.push("aaa");

  const allAdvisory = [
    ...otherHeur,
    ...r.findings.filter((f) => f.kind === "unsupported-check"),
    ...r.findings.filter((f) => f.kind === "preference"),
    ...r.findings.filter((f) => f.kind === "experiment-idea"),
  ]
    .map((f) => toShareFinding(f, privacy, r.target.regionSelector, scrub))
    .filter((x): x is ShareFinding => x !== null);
  const otherAdvisory = allAdvisory.slice(0, 200);
  if (allAdvisory.length > 200) trunc.push("h");

  const passes: SharePassRow[] = r.findings
    .filter((f) => f.kind === "pass")
    .slice(0, 200)
    .map((f) => (f.scenarioId && f.scenarioId !== "baseline" ? [cap(f.ruleId, 60), cap(f.title, 180), cap(f.scenarioId, 40)] : [cap(f.ruleId, 60), cap(f.title, 180)]));

  const st: ShareSummaryV1["vd"]["st"] = opErrors.length ? "error" : opts.gate ? opts.gate.status : "ungated";
  const vd: ShareSummaryV1["vd"] = {
    st,
    f: opts.gate ? opts.gate.failing.length : failFindings.length,
    r: opts.gate ? opts.gate.warnings.length : reviewFindings.length,
    ...(opts.gate && opts.gate.excepted.length ? { exc: opts.gate.excepted.length } : {}),
    ...(opts.gate && opts.gate.expiredExceptions.length ? { exp: opts.gate.expiredExceptions.length } : {}),
  };

  const m: ShareSummaryV1["m"] = {
    cpl: typeof cplObs?.value === "number" && cplObs.status !== "unknown" ? round2(cplObs.value) : null,
    ...(typeof cplObs?.distribution?.p10 === "number" ? { cp10: round2(cplObs.distribution.p10) } : {}),
    ...(typeof cplObs?.distribution?.p90 === "number" ? { cp90: round2(cplObs.distribution.p90) } : {}),
    ...(typeof cplObs?.distribution?.count === "number" ? { lines: cplObs.distribution.count } : {}),
    fpx: typeof fsObs?.value === "number" && fsObs.status !== "unknown" ? round2(fsObs.value) : null,
    lh: typeof lhObs?.value === "number" && lhObs.status !== "unknown" ? round2(lhObs.value) : null,
    minC,
  };

  const out: ShareSummaryV1 = {
    v: 1,
    d: cap(r.createdAt, 40),
    tg: {
      u: url,
      ...(!privacy && r.target.title ? { ti: cap(r.target.title, 180) } : {}),
      ...(r.target.regionSelector ? { rs: cap(r.target.regionSelector, 120) } : {}),
      rm: cap(r.target.regionMethod, 40),
    },
    en: {
      tool: cap(r.environment.tool, 60),
      tv: cap(r.environment.toolVersion, 30),
      ...(r.environment.browser ? { b: cap(r.environment.browser, 30) } : {}),
      ...(r.environment.browserVersion ? { bv: cap(r.environment.browserVersion, 40) } : {}),
      vw: Math.round(r.environment.viewport.width),
      vh: Math.round(r.environment.viewport.height),
      dpr: round2(r.environment.viewport.deviceScaleFactor),
      cs: cap(r.environment.colorScheme, 20),
      ...(r.environment.fontsStatus ? { fs: cap(r.environment.fontsStatus, 30) } : {}),
    },
    rv: cap(r.registryVersion, 30),
    vd,
    ...(opErrors.length ? { err: opErrors.slice(0, 5) } : {}),
    m,
    sc: [scDone, r.scenarios.length],
    n: counts,
    a: actionable,
    ...(aaaRows.length ? { aaa: aaaRows } : {}),
    ...(otherAdvisory.length ? { h: otherAdvisory } : {}),
    ...(passes.length ? { p: passes } : {}),
    ...(r.coverage.notPerformed.length ? { np: r.coverage.notPerformed.slice(0, 20).map((x) => cap(x.check, 160)) } : {}),
    ...(r.uncertainty.length ? { u: r.uncertainty.slice(0, 10).map((x) => cap(scrub(x), 240)) } : {}),
    fl: {
      priv: privacy,
      ...(trunc.length ? { trunc } : {}),
      ...(red.length ? { red } : {}),
    },
  };
  return out;
}

export function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(input: string): Uint8Array {
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) {
    throw new ShareDecodeError("base64", "Share payload contains invalid characters.");
  }
  const pad = (4 - (input.length % 4)) % 4;
  const b64 = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(pad);
  let bin: string;
  try {
    bin = atob(b64);
  } catch {
    throw new ShareDecodeError("base64", "Share payload could not be base64-decoded.");
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function concatChunks(reader: ReadableStreamDefaultReader<Uint8Array>, maxBytes: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ShareDecodeError("too-large", `Decompressed summary exceeded ${maxBytes} bytes.`);
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}

export function webStreamCodec(): Codec {
  return {
    async deflate(bytes: Uint8Array): Promise<Uint8Array> {
      let cs: CompressionStream;
      try {
        if (typeof CompressionStream !== "function") throw new Error("missing");
        cs = new CompressionStream("deflate-raw");
      } catch {
        throw new ShareDecodeError("unsupported", "This browser does not support deflate-raw compression.");
      }
      const writer = cs.writable.getWriter();
      const writeDone = writer.write(bytes as BufferSource).then(() => writer.close());
      const [out] = await Promise.all([concatChunks(cs.readable.getReader(), Number.POSITIVE_INFINITY), writeDone]);
      return out;
    },
    async inflate(bytes: Uint8Array, maxBytes: number): Promise<Uint8Array> {
      let ds: DecompressionStream;
      try {
        if (typeof DecompressionStream !== "function") throw new Error("missing");
        ds = new DecompressionStream("deflate-raw");
      } catch {
        throw new ShareDecodeError("unsupported", "This browser does not support deflate-raw decompression.");
      }
      const writer = ds.writable.getWriter();
      const writePromise = writer
        .write(bytes as BufferSource)
        .then(() => writer.close())
        .catch(() => undefined);
      try {
        const out = await concatChunks(ds.readable.getReader(), maxBytes);
        await writePromise;
        return out;
      } catch (e) {
        await writePromise;
        if (e instanceof ShareDecodeError) throw e;
        throw new ShareDecodeError("inflate", "Share payload could not be decompressed.");
      }
    },
  };
}

export async function encodeShareSummary(summary: ShareSummaryV1, codec: Codec = webStreamCodec()): Promise<string> {
  const raw = new TextEncoder().encode(JSON.stringify(summary));
  const compressed = await codec.deflate(raw);
  return `${SHARE_PREFIX}${toBase64Url(compressed)}`;
}

function ratioNum(r: string): number {
  const n = parseFloat(r);
  return Number.isFinite(n) ? n : 99;
}

export async function encodeReportShare(
  r: Report,
  opts: ShareOptions & { codec?: Codec } = {},
): Promise<string> {
  const codec = opts.codec ?? webStreamCodec();
  const maxFrag = opts.maxFragment ?? MAX_FRAGMENT;
  const s = buildShareSummary(r, opts);
  const enc = new TextEncoder();
  const encodeChecked = async (): Promise<{ frag: string; ok: boolean }> => {
    const raw = enc.encode(JSON.stringify(s));
    if (raw.byteLength > MAX_INFLATED) return { frag: "", ok: false };
    const compressed = await codec.deflate(raw);
    const frag = `${SHARE_PREFIX}${toBase64Url(compressed)}`;
    return { frag, ok: frag.length <= maxFrag };
  };

  let cur = await encodeChecked();
  if (cur.ok) return cur.frag;

  const mark = (step: ShareTruncStep) => {
    if (!s.fl.trunc) s.fl.trunc = [];
    if (!s.fl.trunc.includes(step)) s.fl.trunc.push(step);
  };
  const steps: [ShareTruncStep, () => boolean][] = [
    ["p", () => { if (!s.p?.length) return false; delete s.p; return true; }],
    ["np", () => { if (!s.np?.length && !s.u?.length) return false; delete s.np; delete s.u; return true; }],
    ["h", () => { if (!s.h?.length) return false; delete s.h; return true; }],
    ["aaa", () => {
      if (!s.aaa || s.aaa.length <= 5) return false;
      s.aaa = [...s.aaa].sort((a, b) => ratioNum(a.r) - ratioNum(b.r)).slice(0, 5);
      return true;
    }],
    ["w", () => {
      let changed = false;
      for (const f of s.a) {
        if (f.w) { f.w = ""; changed = true; }
        if (f.s) { delete f.s; changed = true; }
      }
      return changed;
    }],
    ["a", () => {
      if (s.a.length <= 10) return false;
      const fails = s.a.filter((f) => f.k === "F");
      const reviews = s.a.filter((f) => f.k !== "F");
      const keepF = Math.max(10, Math.min(fails.length, 20));
      const next = fails.length >= keepF ? fails.slice(0, keepF) : [...fails, ...reviews.slice(0, keepF - fails.length)];
      if (next.length >= s.a.length) return false;
      s.a = next;
      return true;
    }],
  ];

  for (const [step, apply] of steps) {
    if (!apply()) continue;
    mark(step);
    cur = await encodeChecked();
    if (cur.ok) return cur.frag;
  }

  // Final guard if remaining findings still exceed MAX_INFLATED or maxFrag: halve s.a down to fit.
  while (!cur.ok && s.a.length > 1) {
    mark("a");
    s.a = s.a.slice(0, Math.max(1, Math.floor(s.a.length / 2)));
    cur = await encodeChecked();
  }
  if (!cur.ok && s.aaa?.length) {
    mark("aaa");
    delete s.aaa;
    cur = await encodeChecked();
  }
  return cur.frag || (await encodeShareSummary(s, codec));
}

export function shareUrl(fragment: string, baseUrl = DEFAULT_VIEWER_URL): string {
  const clean = fragment.startsWith("#") ? fragment.slice(1) : fragment;
  return `${baseUrl.replace(/#.*$/, "")}#${clean}`;
}

/* ---------------- Hand-written validator (no zod, browser-safe) ---------------- */

function asObj(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new ShareDecodeError("shape", "Expected an object.");
  return v as Record<string, unknown>;
}
function asStr(v: unknown, max: number, required = true): string | undefined {
  if (v === undefined || v === null) {
    if (required) throw new ShareDecodeError("shape", "Missing required string.");
    return undefined;
  }
  if (typeof v !== "string") throw new ShareDecodeError("shape", "Expected a string.");
  return cap(v, max);
}
function asNum(v: unknown, nullable = false): number | null {
  if (v === null && nullable) return null;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ShareDecodeError("shape", "Expected a finite number.");
  return v;
}
function asOptNum(v: unknown): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ShareDecodeError("shape", "Expected a finite number.");
  return v;
}
function asStrArr(v: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v)) throw new ShareDecodeError("shape", "Expected an array.");
  return v.slice(0, maxItems).map((item) => asStr(item, maxLen)!);
}

function validateFinding(raw: unknown): ShareFinding {
  const o = asObj(raw);
  const k = asStr(o.k, 2)!;
  if (!VALID_CODES.has(k)) throw new ShareDecodeError("shape", "Invalid finding kind code.");
  const out: ShareFinding = {
    k: k as ShareKindCode,
    r: asStr(o.r, 80)!,
    t: asStr(o.t, 300)!,
    w: asStr(o.w, 1000)!,
  };
  const s = asStr(o.s, 400, false);
  if (s) out.s = s;
  const c = asStr(o.c, 60, false);
  if (c) out.c = c;
  const e = asStr(o.e, 200, false);
  if (e) out.e = e;
  const x = asStr(o.x, 100, false);
  if (x) out.x = x;
  if (o.i !== undefined) {
    if (!Array.isArray(o.i)) throw new ShareDecodeError("shape", "Invalid claim list.");
    const ids = o.i
      .slice(0, 20)
      .filter((id): id is string => typeof id === "string" && CLAIM_RE.test(id));
    if (ids.length) out.i = ids;
  }
  const g = asStr(o.g, 40, false);
  if (g) out.g = g;
  const ex = asStr(o.ex, 300, false);
  if (ex) out.ex = ex;
  return out;
}

function validateSummary(raw: unknown): ShareSummaryV1 {
  const o = asObj(raw);
  if (o.v !== 1) throw new ShareDecodeError("version", "Unsupported summary version.");
  const tg = asObj(o.tg);
  const en = asObj(o.en);
  const vd = asObj(o.vd);
  const m = asObj(o.m);
  const fl = asObj(o.fl);
  const st = asStr(vd.st, 20)!;
  if (!VALID_VERDICTS.has(st)) throw new ShareDecodeError("shape", "Invalid verdict status.");
  if (!Array.isArray(o.sc) || o.sc.length !== 2) throw new ShareDecodeError("shape", "Invalid scenario tuple.");
  const nObj = asObj(o.n);
  const n: Partial<Record<ShareKindCode | "P0", number>> = {};
  for (const [k, v] of Object.entries(nObj)) {
    if (!VALID_COUNT_KEYS.has(k)) continue;
    n[k as ShareKindCode | "P0"] = asNum(v)!;
  }
  if (!Array.isArray(o.a)) throw new ShareDecodeError("shape", "Missing actionable findings array.");
  if (typeof fl.priv !== "boolean") throw new ShareDecodeError("shape", "Missing privacy flag.");

  const summary: ShareSummaryV1 = {
    v: 1,
    d: asStr(o.d, 60)!,
    tg: {
      u: asStr(tg.u, 300)!,
      ...(tg.ti !== undefined ? { ti: asStr(tg.ti, 300)! } : {}),
      ...(tg.rs !== undefined ? { rs: asStr(tg.rs, 200)! } : {}),
      rm: asStr(tg.rm, 60)!,
    },
    en: {
      tool: asStr(en.tool, 80)!,
      tv: asStr(en.tv, 40)!,
      ...(en.b !== undefined ? { b: asStr(en.b, 40)! } : {}),
      ...(en.bv !== undefined ? { bv: asStr(en.bv, 60)! } : {}),
      vw: asNum(en.vw)!,
      vh: asNum(en.vh)!,
      dpr: asNum(en.dpr)!,
      cs: asStr(en.cs, 30)!,
      ...(en.fs !== undefined ? { fs: asStr(en.fs, 40)! } : {}),
    },
    rv: asStr(o.rv, 40)!,
    vd: {
      st: st as ShareSummaryV1["vd"]["st"],
      f: asNum(vd.f)!,
      r: asNum(vd.r)!,
      ...(vd.exc !== undefined ? { exc: asNum(vd.exc)! } : {}),
      ...(vd.exp !== undefined ? { exp: asNum(vd.exp)! } : {}),
    },
    m: {
      cpl: asNum(m.cpl, true),
      ...(m.cp10 !== undefined ? { cp10: asOptNum(m.cp10) } : {}),
      ...(m.cp90 !== undefined ? { cp90: asOptNum(m.cp90) } : {}),
      ...(m.lines !== undefined ? { lines: asOptNum(m.lines) } : {}),
      fpx: asNum(m.fpx, true),
      lh: asNum(m.lh, true),
      minC: asNum(m.minC, true),
    },
    sc: [asNum(o.sc[0])!, asNum(o.sc[1])!],
    n,
    a: o.a.slice(0, 200).map(validateFinding),
    fl: {
      priv: fl.priv,
    },
  };

  if (o.err !== undefined) summary.err = asStrArr(o.err, 20, 400);
  if (o.aaa !== undefined) {
    if (!Array.isArray(o.aaa)) throw new ShareDecodeError("shape", "Invalid AAA rows.");
    summary.aaa = o.aaa.slice(0, 200).map((item) => {
      const row = asObj(item);
      const x = asStr(row.x, 100, false);
      return {
        ...(x ? { x } : {}),
        fg: asStr(row.fg, 60)!,
        bg: asStr(row.bg, 60)!,
        r: asStr(row.r, 30)!,
        tgt: asStr(row.tgt, 30)!,
        n: asNum(row.n)!,
        e: asStr(row.e, 200)!,
      };
    });
  }
  if (o.h !== undefined) {
    if (!Array.isArray(o.h)) throw new ShareDecodeError("shape", "Invalid advisory findings.");
    summary.h = o.h.slice(0, 200).map(validateFinding);
  }
  if (o.p !== undefined) {
    if (!Array.isArray(o.p)) throw new ShareDecodeError("shape", "Invalid pass rows.");
    summary.p = o.p.slice(0, 200).map((item) => {
      if (!Array.isArray(item) || item.length < 2) throw new ShareDecodeError("shape", "Invalid pass tuple.");
      const rId = asStr(item[0], 80)!;
      const title = asStr(item[1], 300)!;
      const sc = item[2] !== undefined ? asStr(item[2], 60)! : undefined;
      return sc ? [rId, title, sc] : [rId, title];
    });
  }
  if (o.np !== undefined) summary.np = asStrArr(o.np, 50, 200);
  if (o.u !== undefined) summary.u = asStrArr(o.u, 50, 300);
  if (fl.trunc !== undefined) {
    if (!Array.isArray(fl.trunc)) throw new ShareDecodeError("shape", "Invalid trunc list.");
    const list = fl.trunc.filter((x): x is ShareTruncStep => typeof x === "string" && VALID_TRUNC.has(x));
    if (list.length) summary.fl.trunc = list;
  }
  if (fl.red !== undefined) {
    if (!Array.isArray(fl.red)) throw new ShareDecodeError("shape", "Invalid redaction list.");
    const list = fl.red.filter((x): x is ShareRedaction => typeof x === "string" && VALID_RED.has(x));
    if (list.length) summary.fl.red = list;
  }
  return summary;
}

export async function decodeReportShare(hash: string, codec: Codec = webStreamCodec()): Promise<ShareSummaryV1> {
  const trimmed = hash.trim().replace(/^#/, "");
  const verMatch = /^v(\d+)\./.exec(trimmed);
  if (!verMatch) {
    throw new ShareDecodeError("prefix", "Share link must start with #v1.");
  }
  if (verMatch[1] !== "1") {
    throw new ShareDecodeError("version", `Unsupported share link version v${verMatch[1]}.`);
  }
  if (trimmed.length > MAX_FRAGMENT) {
    throw new ShareDecodeError("too-large", `Share fragment exceeds ${MAX_FRAGMENT} characters.`);
  }
  const payload = trimmed.slice(SHARE_PREFIX.length);
  const compressed = fromBase64Url(payload);
  const inflated = await codec.inflate(compressed, MAX_INFLATED);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(inflated);
  } catch {
    throw new ShareDecodeError("json", "Share payload is not valid UTF-8.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ShareDecodeError("json", "Share payload is not valid JSON.");
  }
  return validateSummary(parsed);
}
