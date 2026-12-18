import { describe, expect, it } from "vitest";
import { applyDetection, findCanvas, findPalette } from "../src/lib/detect";
import { DEFAULT_CAL, DEFAULT_COLORS } from "../src/lib/palette";

function rgba(width: number, height: number, color = [0, 0, 0, 255]): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(color, i);
  return data;
}

function pixel(data: Uint8ClampedArray, width: number, x: number, y: number, color: number[]) {
  data.set(color, (y * width + x) * 4);
}

describe("screen detection", () => {
  it("finds the large white canvas", () => {
    const width = 200;
    const height = 120;
    const data = rgba(width, height);
    for (let y = 20; y < 100; y++) {
      for (let x = 30; x < 170; x++) pixel(data, width, x, y, [255, 255, 255, 255]);
    }
    const box = findCanvas(data, width, height);
    expect(box).toMatchObject({ x: 30, y: 20, w: 140, h: 80 });
  });

  it("refreshes colors even when palette coordinates are locked", () => {
    const colors = [...DEFAULT_COLORS];
    colors[0] = "#123456";
    const cal = { ...DEFAULT_CAL, locked: { ...DEFAULT_CAL.locked, palette: true } };
    const result = applyDetection(cal, { palette: { ...DEFAULT_CAL.palette }, colors, notes: [] });
    expect(result.cal.colors[0]).toBe("#123456");
    expect(result.changed).toContain("цвета палитры");
  });

  it("reads a regular palette and samples a missing white swatch", () => {
    const width = 120;
    const height = 100;
    const data = rgba(width, height, [240, 240, 240, 255]);
    const swatches = [];
    const colors = [
      [0, 0, 0, 255],
      [255, 0, 0, 255],
      [0, 255, 0, 255],
      [0, 0, 255, 255],
      [255, 255, 0, 255],
      [255, 255, 255, 255],
    ];
    let n = 0;
    for (const y of [20, 50, 80]) {
      for (const x of [20, 50, 80]) {
        const color = colors[n++] ?? [123, 45, 67, 255];
        // Leave the last cell without a connected component: it must be
        // recovered by sampling the centre of the inferred grid.
        if (n === 9) {
          pixel(data, width, x, y, color);
          continue;
        }
        for (let yy = y - 5; yy <= y + 5; yy++) {
          for (let xx = x - 5; xx <= x + 5; xx++) pixel(data, width, xx, yy, color);
        }
        swatches.push({ cx: x, cy: y, size: 11, color: "#000000" });
      }
    }
    const palette = findPalette(swatches, data, width, height);
    expect(palette?.palette).toMatchObject({ left: 20, top: 20, dx: 30, dy: 30, cols: 3, rows: 3 });
    expect(palette?.filled).toBe(8);
    expect(palette?.colors[8]).toBe("#7b2d43");
  });
});
