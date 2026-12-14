// Body text targets 7:1. Large secondary display type targets 4.5:1.
// — the same pairs checked in "This hue shall pass" (thishueshallpass.clearleft.com).
// Colors are read from the source files so a palette edit can't silently drift below target.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { composite, contrastRatio, parseColor } from "../../packages/core/src/index.js";

const root = resolve(__dirname, "../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");
const varsIn = (css: string) => Object.fromEntries(Array.from(css.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{3,8})/g), (m) => [m[1]!, m[2]!]));
const ratio = (a: string, b: string) => contrastRatio(parseColor(a)!, parseColor(b)!);

describe("UI palettes meet the 7:1 text target", () => {
  it("website reading text, large display type and controls in both schemes", () => {
    const css = read("apps/site/index.html");
    const blocks = [...css.matchAll(/(?:^|\n)\s*(?::root|\.chapter) \{([^}]+)\}/g)].map((m) => m[1]!);
    expect(blocks).toHaveLength(3);
    const chapters = blocks.slice(0, 2).map((b) => varsIn(b).chapter!);
    for (const [i, block] of blocks.entries()) {
      const v = varsIn(block);
      const surfaces = i === 2 ? chapters : [v.page!, v.panel!, v.stage!];
      const soft = parseColor(block.match(/--soft: ([^;]+);/)![1]!)!;
      for (const bg of surfaces) {
        for (const fg of [v.ink!, v.body!]) expect(ratio(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(7);
        expect(ratio(v.mark!, bg)).toBeGreaterThanOrEqual(4.5);
        // The two-tone headings are at least 24 CSS px and sit on panels.
        if (bg !== v.stage) {
          const surface = parseColor(bg)!;
          expect(contrastRatio(composite(soft, surface), surface)).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
  it("workbench (light and dark)", () => {
    const css = read("apps/workbench/src/styles.css");
    const light = varsIn(css.split(":root {")[1]!.split("}")[0]!);
    const dark = varsIn(css.split(":root:not([data-theme=\"light\"]) {")[1]!.split("}")[0]!);
    for (const v of [light, dark]) {
      for (const fg of ["fg", "muted", "accent", "warn", "fail", "ok"]) {
        expect(ratio(v[fg]!, v.bg!), `${fg} on bg`).toBeGreaterThanOrEqual(7);
        expect(ratio(v[fg]!, v.panel!), `${fg} on panel`).toBeGreaterThanOrEqual(7);
      }
      expect(ratio(v["accent-fg"]!, v.accent!), "accent-fg on accent").toBeGreaterThanOrEqual(7);
    }
  });
  it("extension popup (light and dark)", () => {
    const css = read("apps/extension/static/popup.css");
    const light = varsIn(css.split(":root {")[1]!.split("}")[0]!);
    const dark = varsIn(css.split(":root {")[2]!.split("}")[0]!);
    for (const v of [light, dark]) for (const fg of ["fg", "muted", "accent"]) expect(ratio(v[fg]!, v.bg!), fg).toBeGreaterThanOrEqual(7);
    expect(ratio(light["accent-fg"]!, light.accent!)).toBeGreaterThanOrEqual(7);
  });
});
