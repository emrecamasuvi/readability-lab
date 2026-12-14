import { contrastThresholds } from "./color.js";
import type { Finding, Observation, Report } from "./schemas/report.js";

export interface AaaRow {
  textSample: string | null;
  fg: string;
  bg: string;
  ratio: string;
  target: string;
  elements: number;
  selector: string;
}

export function groupAaa(findings: Finding[], observations: Observation[], policy: Report["policy"]): AaaRow[] {
  const byId = new Map(observations.map((o) => [o.id, o]));
  const rows = new Map<string, AaaRow>();
  for (const f of findings) {
    const obs = f.observationIds.length ? byId.get(f.observationIds[0]!) : undefined;
    const d = (obs?.details ?? {}) as { fg?: string; bg?: string; large?: boolean; elementCount?: number };
    const fg = d.fg ?? "?";
    const bg = d.bg ?? "?";
    const ratioNum = typeof obs?.value === "number" ? obs.value : null;
    const ratio = ratioNum !== null ? `${ratioNum.toFixed(2)}:1` : /Contrast ([\d.]+:1)/.exec(f.title)?.[1] ?? "?";
    let target = "";
    if (policy && obs) {
      const th = contrastThresholds(!!d.large);
      const t = Math.max(th.AA, Math.round(policy.contrastTarget * (d.large ? 4.5 / 7 : 1) * 100) / 100);
      const goal = policy.conformanceTarget === "AAA" && ratioNum !== null && ratioNum < th.AAA ? th.AAA : t;
      target = `${goal}:1`;
    } else {
      target = /not ([\d.]+:1)/.exec(f.title)?.[1] ?? "";
    }
    const count = Number(d.elementCount ?? 1) || 1;
    const key = `${fg}|${bg}|${ratio}|${target}`;
    const prev = rows.get(key);
    if (prev) {
      prev.elements += count;
      if (!prev.textSample && (f.element?.textSample ?? obs?.element?.textSample)) prev.textSample = f.element?.textSample ?? obs?.element?.textSample ?? null;
    } else {
      rows.set(key, {
        textSample: f.element?.textSample ?? obs?.element?.textSample ?? null,
        fg,
        bg,
        ratio,
        target,
        elements: count,
        selector: f.element?.selector ?? obs?.element?.selector ?? "",
      });
    }
  }
  return [...rows.values()];
}
