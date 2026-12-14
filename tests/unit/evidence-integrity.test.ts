import { expect, it } from "vitest";
import { getRegistry } from "../../packages/core/src/index.js";
import { revisionErrors } from "../../scripts/evidence-integrity.mjs";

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
