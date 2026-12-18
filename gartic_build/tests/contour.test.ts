import { describe, expect, it } from "vitest";
import { contourPathsToStrokes, extractContourPaths, simplifyContourPath, type ContourPoint } from "../src/lib/contour";
import { contourColorIndex } from "../src/lib/image";

function canvasWithSquare(size = 12) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let p = 0; p < size * size; p++) {
    data[p * 4] = 255;
    data[p * 4 + 1] = 255;
    data[p * 4 + 2] = 255;
    data[p * 4 + 3] = 255;
  }
  for (let y = 3; y <= size - 4; y++) {
    for (let x = 3; x <= size - 4; x++) {
      const p = (y * size + x) * 4;
      data[p] = 0;
      data[p + 1] = 0;
      data[p + 2] = 0;
    }
  }
  return data;
}

describe("contour-only drawing", () => {
  it("turns region boundaries into continuous, non-zero paths", () => {
    const size = 12;
    const paths = extractContourPaths(canvasWithSquare(size), size, size, {
      palette: ["#000000", "#ffffff"],
      detail: 1,
    });
    expect(paths.length).toBeGreaterThan(0);
    const result = contourPathsToStrokes(paths, size, size, {
      colorIndex: 0,
      brushIndex: 0,
      canvasWidth: 120,
      canvasHeight: 120,
      simplifyTolerance: 0.6,
    });
    expect(result.strokes.length).toBeGreaterThan(0);
    expect(result.totalLength).toBeGreaterThan(0);
    for (const stroke of result.strokes) {
      expect(stroke[4]).toBe(0);
      expect(stroke[5]).toBe(0);
      const path = stroke[6];
      expect(path).toBeDefined();
      expect(path!.length).toBeGreaterThan(1);
      for (const point of path!) {
        expect(Number.isFinite(point[0])).toBe(true);
        expect(Number.isFinite(point[1])).toBe(true);
        expect(point[0]).toBeGreaterThanOrEqual(0);
        expect(point[0]).toBeLessThanOrEqual(1);
        expect(point[1]).toBeGreaterThanOrEqual(0);
        expect(point[1]).toBeLessThanOrEqual(1);
      }
      for (let i = 1; i < path!.length; i++) {
        expect(path![i][0] !== path![i - 1][0] || path![i][1] !== path![i - 1][1]).toBe(true);
      }
    }
  });

  it("keeps a closed contour closed after simplification", () => {
    const square: ContourPoint[] = [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]];
    const simplified = simplifyContourPath(square, 0.1);
    expect(simplified[0]).toEqual(simplified[simplified.length - 1]);
    expect(simplified.length).toBe(5);
  });

  it("prefers black instead of the blue palette button", () => {
    expect(contourColorIndex(["#0050cd", "#ffffff", "#000000"])).toBe(2);
  });

  it("does not invent contours for a uniform image", () => {
    const data = new Uint8ClampedArray(8 * 8 * 4).fill(255);
    expect(extractContourPaths(data, 8, 8, { palette: ["#ffffff"], detail: 1 })).toEqual([]);
  });
});
