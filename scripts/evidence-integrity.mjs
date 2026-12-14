import { isDeepStrictEqual } from "node:util";

/**
 * Overlap between claims. Links must be unambiguous, a conflict may only join two empirical
 * claims that report a common outcome (otherwise their results cannot disagree), and no two
 * claims may share a title or statement. Whether two studies are comparable enough to
 * conflict is a judgment recorded in the registry, not inferred from shared topics.
 */
export function overlapErrors(reg) {
  const errors = [];
  const active = reg.claims.filter((c) => !["withdrawn", "superseded"].includes(c.status));
  const byId = new Map(reg.claims.map((c) => [c.id, c]));
  const links = (c) => [...c.relatedClaims, ...c.conflictsWith];
  for (const c of reg.claims) {
    if (links(c).includes(c.id)) errors.push(`${c.id}: links to itself`);
    for (const id of c.conflictsWith) if (c.relatedClaims.includes(id)) errors.push(`${c.id}: ${id} is listed as both related and conflicting`);
    if (new Set(links(c)).size !== links(c).length) errors.push(`${c.id}: duplicate linked claim`);
    for (const id of c.conflictsWith) {
      const o = byId.get(id);
      if (!o || c.id > id) continue;
      if (c.kind !== "empirical" || o.kind !== "empirical") errors.push(`${c.id} × ${id}: only empirical claims can conflict; a judgment that weighs evidence should cite both sides instead`);
      else if (!c.outcomes.some((x) => o.outcomes.includes(x))) errors.push(`${c.id} × ${id}: conflicting claims share no outcome, so their results cannot disagree; link them as related`);
    }
  }
  const seen = new Map();
  for (const c of active) {
    for (const key of [`title:${c.title.trim().toLowerCase()}`, `statement:${c.statement.trim().toLowerCase()}`]) {
      if (seen.has(key)) errors.push(`${c.id}: same ${key.split(":")[0]} as ${seen.get(key)}`);
      else seen.set(key, c.id);
    }
  }
  return errors;
}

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

/**
 * Conflicts must be resolved inside the registry before they reach readers: every recorded
 * conflict needs a resolving claim (see `conflictResolvers` in core), and every rule, preset
 * or atlas question that cites one side of a conflict must also cite a resolver of it.
 */
export function resolutionErrors(reg, surfaces, conflictResolvers) {
  const errors = [];
  const active = (c) => !["withdrawn", "superseded"].includes(c.status);
  const claims = new Map(reg.claims.map((c) => [c.id, c]));
  const pairs = new Map();
  for (const c of reg.claims.filter(active)) {
    for (const id of c.conflictsWith) {
      if (!claims.has(id) || !active(claims.get(id))) continue;
      const key = [c.id, id].sort().join(" × ");
      if (!pairs.has(key)) pairs.set(key, conflictResolvers(c.id, id, reg.claims).map((r) => r.id));
    }
  }
  for (const [key, resolvers] of pairs) {
    if (!resolvers.length) errors.push(`Conflict ${key} has no resolving claim (a non-empirical claim citing both sides)`);
    const [a, b] = key.split(" × ");
    for (const { name, claimIds } of surfaces) {
      const shown = [a, b].filter((id) => claimIds.includes(id));
      if (shown.length && resolvers.length && !resolvers.some((r) => claimIds.includes(r)))
        errors.push(`${name} cites ${shown.join(" and ")} from conflict ${key} without a resolving claim (${resolvers.join(", ")})`);
    }
  }
  return errors;
}
