import { isDeepStrictEqual } from "node:util";

/** Compare parsed records so formatting and property order have no effect. */
export function revisionErrors(reg, previous, used) {
  const errors = [];
  const claims = new Map(reg.claims.map((c) => [c.id, c]));
  const sources = new Map(reg.sources.map((s) => [s.id, s]));
  const inactive = (c) => ["withdrawn", "superseded"].includes(c.status);
  for (const id of used) {
    const c = claims.get(id);
    if (!c || inactive(c) || c.status === "draft") errors.push(`Tool references missing or inactive claim ${id}`);
  }
  for (const g of reg.gaps) {
    for (const id of g.affects) if (!claims.has(id) && !sources.has(id)) errors.push(`${g.id}: unknown reference ${id}`);
  }
  for (const c of reg.claims) {
    if (!inactive(c)) {
      for (const { sourceId } of c.sources) {
        if (sources.get(sourceId)?.review.status === "retracted") errors.push(`${c.id}: retracted source ${sourceId}`);
      }
      if (c.sources.every((s) => s.sourceId === "S-synthesis-2026") && !c.basis)
        errors.push(`${c.id}: secondary-only claim needs a project judgment label`);
      if (c.kind === "normative" && !c.sources.some((s) => sources.get(s.sourceId)?.review.status === "verified-normative"))
        errors.push(`${c.id}: normative claim needs a verified standard`);
    }
    if (c.history.some((h, i) => h.revision !== i + 1 || !h.change.trim() || !h.reason.trim()))
      errors.push(`${c.id}: incomplete revision history`);
  }
  for (const old of previous?.claims ?? []) {
    const c = claims.get(old.id);
    if (!c) errors.push(`${old.id}: withdraw claims instead of deleting them`);
    else if (!isDeepStrictEqual(c.history.slice(0, old.history.length), old.history))
      errors.push(`${old.id}: previous history changed`);
    else if (!isDeepStrictEqual(old, c) && c.revision <= old.revision)
      errors.push(`${old.id}: changed without a new revision`);
  }
  return errors;
}
