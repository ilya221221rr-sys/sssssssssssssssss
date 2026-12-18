import { describe, expect, it } from "vitest";
import { applyPoint } from "../src/lib/detect";
import { DEFAULT_CAL } from "../src/lib/palette";
import { makeQuantizer, normalizeColors } from "../src/lib/palette";

describe("palette", () => {
  it("finds black and white without a cache collision", () => {
    const q = makeQuantizer(["#000000", "#ffffff"]);
    expect(q(0, 0, 0)).toBe(0);
    expect(q(255, 255, 255)).toBe(1);
    expect(q(250, 250, 250)).toBe(1);
  });

  it("provides a usable palette when the saved list is empty", () => {
    const colors = normalizeColors([], 18);
    expect(colors).toHaveLength(18);
    const q = makeQuantizer(colors);
    expect(q(12, 34, 56)).toBeGreaterThanOrEqual(0);
  });
});

describe("manual calibration", () => {
  it("does not divide by zero for a single brush button", () => {
    const cal = {
      ...DEFAULT_CAL,
      brush: { ...DEFAULT_CAL.brush, xs: [100] },
    };
    const next = applyPoint(cal, "brushLast", { x: 180, y: 700 });
    expect(next.brush.xs).toEqual([180]);
    expect(next.brush.xs.every(Number.isFinite)).toBe(true);
  });
});
