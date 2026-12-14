import type { FindingKind } from "./schemas/report.js";

export const KIND_LABELS: Record<FindingKind, string> = {
  "accessibility-failure": "Accessibility failure (check performed)",
  "needs-review": "Needs review",
  "heuristic-deviation": "Heuristic deviation (advisory; not an A/AA failure)",
  "experiment-idea": "Experiment idea",
  preference: "Preference",
  "unsupported-check": "Unsupported check",
  pass: "Pass",
};

export const KIND_ORDER: FindingKind[] = [
  "accessibility-failure",
  "needs-review",
  "heuristic-deviation",
  "unsupported-check",
  "preference",
  "experiment-idea",
  "pass",
];

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
