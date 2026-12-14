import { expect, it } from "vitest";
import { conflictResolvers, getRegistry, PRESETS, QUESTIONS, RULES } from "../../packages/core/src/index.js";
import { evidencePage } from "../../apps/site/evidence.mjs";
import { overlapErrors, resolutionErrors, revisionErrors } from "../../scripts/evidence-integrity.mjs";

const original = getRegistry();
const used = new Set(["C-BASE-002"]);
const check = (reg: typeof original) => revisionErrors(reg, original, used);

it("rejects stale dependencies, retractions and broken gap links", () => {
  const reg = structuredClone(original);
  reg.claims.find((c) => c.id === "C-BASE-002")!.status = "withdrawn";
  reg.sources.find((s) => s.id === "S-zorzi-2012")!.review.status = "retracted";
  reg.gaps[0]!.affects.push("C-MISSING-000");
  expect(check(reg)).toEqual(expect.arrayContaining([
    expect.stringContaining("inactive claim C-BASE-002"),
    expect.stringContaining("retracted source S-zorzi-2012"),
    expect.stringContaining("unknown reference C-MISSING-000"),
  ]));
});

it("requires a new revision for nested changes and preserves previous history", () => {
  const reg = structuredClone(original);
  const claim = reg.claims.find((c) => c.id === "C-SPACE-001")!;
  claim.study!.estimates[0]!.value = 100;
  expect(check(reg)).toContain("C-SPACE-001: changed without a new revision");
  claim.history.push({ revision: ++claim.revision, change: "Correct estimate", reason: "Recheck", date: reg.checkedOn, by: null });
  expect(check(reg)).toEqual([]);
  claim.history[0]!.change = "Overwritten";
  expect(check(reg)).toContain("C-SPACE-001: previous history changed");
});

it("keeps project decisions, draft advice and empirical findings distinct", () => {
  const reg = structuredClone(original);
  delete reg.claims.find((c) => c.id === "C-BASE-002")!.basis;
  reg.claims.find((c) => c.id === "C-APCA-001")!.kind = "normative";
  expect(check(reg)).toEqual(expect.arrayContaining([
    expect.stringContaining("secondary-only claim"),
    expect.stringContaining("normative claim needs a verified standard"),
  ]));
});

it("keeps overlapping evidence linked and unambiguous", () => {
  expect(overlapErrors(original)).toEqual([]);
  const reg = structuredClone(original);
  const claim = (id: string) => reg.claims.find((c) => c.id === id)!;
  // A judgment that weighs studies cites them; it does not conflict with them.
  claim("C-CPL-006").conflictsWith.push("C-CPL-005");
  claim("C-CPL-005").conflictsWith.push("C-CPL-006");
  // Studies that measured different outcomes cannot report opposite results.
  claim("C-CPL-004").outcomes = ["preference"];
  claim("C-CPL-001").outcomes = ["reading-speed", "comprehension"];
  // The same claim may not be both related and conflicting.
  claim("C-CPL-002").relatedClaims.push("C-CPL-003");
  // A copied claim under a new id is a duplicate.
  reg.claims.push({ ...structuredClone(claim("C-FONT-002")), id: "C-FONT-099" });
  const errors = overlapErrors(reg).join("\n");
  expect(errors).toContain("C-CPL-005 × C-CPL-006: only empirical claims can conflict");
  expect(errors).toContain("C-CPL-001 × C-CPL-004: conflicting claims share no outcome");
  expect(errors).toContain("C-CPL-002: C-CPL-003 is listed as both related and conflicting");
  expect(errors).toContain("C-FONT-099: same title as C-FONT-002");
  expect(errors).toContain("C-FONT-099: same statement as C-FONT-002");
});

const surfaces = [
  ...RULES.map((r) => ({ name: `Rule ${r.id}`, claimIds: r.claimIds })),
  ...PRESETS.map((p) => ({ name: `Preset ${p.id}`, claimIds: p.claimIds })),
  ...QUESTIONS.map((q) => ({ name: `Atlas question ${q.id}`, claimIds: q.claimIds })),
];

it("resolves every conflict inside the registry before any surface shows it", () => {
  expect(resolutionErrors(original, surfaces, conflictResolvers)).toEqual([]);
  // Drop the resolver from a surface that shows both sides of a conflict.
  const shown = surfaces.map((s) => (s.name === "Rule cpl-range" ? { ...s, claimIds: s.claimIds.filter((id) => id !== "C-CPL-006") } : s));
  expect(resolutionErrors(original, shown, conflictResolvers).join("\n")).toContain("Rule cpl-range cites C-CPL-001 and C-CPL-002 from conflict C-CPL-001 × C-CPL-002 without a resolving claim (C-BASE-004, C-CPL-006)");
  // A conflict with no claim citing both sides is unresolved.
  const reg = structuredClone(original);
  for (const c of reg.claims) if (c.kind !== "empirical") c.relatedClaims = c.relatedClaims.filter((id) => id !== "C-CPL-002");
  expect(resolutionErrors(reg, [], conflictResolvers)).toContain("Conflict C-CPL-001 × C-CPL-002 has no resolving claim (a non-empirical claim citing both sides)");
});

it("the evidence site names the same resolvers as core", () => {
  const html = evidencePage(original, "default-src 'none'", "");
  for (const c of original.claims) {
    for (const id of c.conflictsWith) {
      const article = html.slice(html.indexOf(`<article class="panel" id="${c.id}"`), html.indexOf("</article>", html.indexOf(`id="${c.id}"`)));
      const resolvers = conflictResolvers(c.id, id);
      expect(resolvers.length).toBeGreaterThan(0);
      expect(article).toContain("weighed in");
      for (const r of resolvers) expect(article).toContain(`href="#${r.id}"`);
    }
  }
});
