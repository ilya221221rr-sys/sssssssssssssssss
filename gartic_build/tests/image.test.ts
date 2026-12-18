import { describe, expect, it } from "vitest";
import { alignRect, getGridLayout, gridToStrokes } from "../src/lib/image";

describe("stroke geometry", () => {
  it("keeps the last grid cell inside the canvas", () => {
    const layout = getGridLayout(770, 578, 6);
    expect(layout.cols).toBeGreaterThan(0);
    expect(layout.rows).toBeGreaterThan(0);
    expect(layout.cellW * layout.cols).toBeCloseTo(770);
    expect(layout.cellH * layout.rows).toBeCloseTo(578);
    expect((layout.cols - 0.5) / layout.cols).toBeLessThan(1);
    expect((layout.rows - 0.5) / layout.rows).toBeLessThan(1);
  });

  it("makes a single cell a true dot, not an oversized stroke", () => {
    const result = gridToStrokes(new Int16Array([0]), { cols: 1, rows: 1, cellW: 10, cellH: 10 }, 1, [0]);
    expect(result.strokes).toEqual([[0.5, 0.5, 0.5, 0.5, 0]]);
    expect(result.totalLength).toBe(10);
  });

  it("uses serpentine rows without changing the painted geometry", () => {
    const result = gridToStrokes(
      new Int16Array([0, 0, 1, 1, 0, 0]),
      { cols: 3, rows: 2, cellW: 6, cellH: 6 },
      2,
      [0, 1],
    );
    expect(result.strokes).toEqual([
      [1 / 6, 0.25, 0.5, 0.25, 0],
      [2.5 / 3, 0.75, 1.5 / 3, 0.75, 0],
      [2.5 / 3, 0.25, 2.5 / 3, 0.25, 1],
      [0.5 / 3, 0.75, 0.5 / 3, 0.75, 1],
    ]);
  });

  it("honours a skip mask without merging separate runs", () => {
    const result = gridToStrokes(
      new Int16Array([0, 0, 0]),
      { cols: 3, rows: 1, cellW: 6, cellH: 6 },
      1,
      [0],
      (_color, _row, col) => col < 2,
    );
    expect(result.strokes).toEqual([[2.5 / 3, 0.5, 2.5 / 3, 0.5, 0]]);
  });
});

describe("canvas alignment", () => {
  it("contains the image and centres it", () => {
    const rect = alignRect({ left: 100, top: 50, width: 400, height: 200 }, 2, 2);
    expect(rect).toEqual({ x: 50, y: 25, w: 200, h: 100 });
  });

  it("handles invalid scale and aspect without producing NaN", () => {
    const rect = alignRect({ left: 0, top: 0, width: 100, height: 100 }, 0, 0);
    expect(Object.values(rect).every(Number.isFinite)).toBe(true);
  });
});
