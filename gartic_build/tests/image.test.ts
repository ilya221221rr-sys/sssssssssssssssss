import { describe, expect, it } from "vitest";
import { alignRect, findSkippableWhite, getGridLayout, gridToStrokes } from "../src/lib/image";

describe("stroke geometry", () => {
  it("keeps the last grid cell inside the canvas", () => {
    const layout = getGridLayout(770, 578, 6);
    expect(layout.cols).toBeGreaterThan(0);
    expect(layout.rows).toBeGreaterThan(0);
    expect(layout.cellW * layout.cols).toBeCloseTo(770);
    expect(layout.cellH * layout.rows).toBeCloseTo(578);
    // Небольшое перекрытие кисти исключает белые просветы между рядами.
    expect(layout.cellW).toBeLessThanOrEqual(6);
    expect(layout.cellH).toBeLessThanOrEqual(6);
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

  it("chooses vertical runs for a tall region in adaptive mode", () => {
    const grid = new Int16Array(12).fill(1);
    for (let row = 0; row < 4; row++) grid[row * 3] = 0;
    const result = gridToStrokes(
      grid,
      { cols: 3, rows: 4, cellW: 6, cellH: 6 },
      2,
      [0],
      undefined,
      "adaptive",
    );
    expect(result.strokes).toEqual([[1 / 6, 0.125, 1 / 6, 0.875, 0]]);
  });

  it("skips only white background connected to the canvas edge", () => {
    expect(findSkippableWhite(new Int16Array(12), 3, 4, new Set([0])).every((v) => v === 1)).toBe(true);
    // Use a 5×5 grid so the centre white detail is fully enclosed.
    const enclosed = new Int16Array([
      0, 0, 0, 0, 0,
      0, 1, 1, 1, 0,
      0, 1, 0, 1, 0,
      0, 1, 1, 1, 0,
      0, 0, 0, 0, 0,
    ]);
    const skippable = findSkippableWhite(enclosed, 5, 5, new Set([0]));
    expect(skippable[12]).toBe(0);
    expect(skippable[0]).toBe(1);
  });
});

describe("canvas alignment", () => {
  it("contains the image and centres it", () => {
    const rect = alignRect({ left: 100, top: 50, width: 400, height: 200 }, 2, 2);
    expect(rect).toEqual({ x: 50, y: 25, w: 200, h: 100 });
  });

  it("uses the full canvas for fill and stretch modes", () => {
    const canvas = { left: 100, top: 50, width: 400, height: 200 };
    expect(alignRect(canvas, 2, 1, "fill")).toEqual({ x: 50, y: 25, w: 200, h: 100 });
    expect(alignRect(canvas, 2, 1, "stretch")).toEqual({ x: 50, y: 25, w: 200, h: 100 });
  });

  it("handles invalid scale and aspect without producing NaN", () => {
    const rect = alignRect({ left: 0, top: 0, width: 100, height: 100 }, 0, 0);
    expect(Object.values(rect).every(Number.isFinite)).toBe(true);
  });
});
