import type { Calibration } from "../types";

export const DEFAULT_COLORS = [
  "#000000", "#7f7f7f", "#ffffff",
  "#ff0000", "#ff7f27", "#ffff00",
  "#22b14c", "#00a2e8", "#3f48cc",
  "#a349a4", "#ffaec9", "#b97a57",
  "#880015", "#c3c3c3", "#ffc90e",
  "#b5e61d", "#99d9ea", "#7092be",
];

export const DEFAULT_CAL: Calibration = {
  canvas: { left: 300, top: 120, width: 770, height: 578 },
  palette: { left: 80, top: 200, dx: 44, dy: 44, cols: 3, rows: 6 },
  brush: { enabled: false, y: 760, xs: [261, 323, 386, 448, 511] },
  colors: DEFAULT_COLORS,
  locked: { canvas: false, palette: false },
  source: "default",
  syncedAt: 0,
};

export type RGB = [number, number, number];

export function hexToRgb(hex: string): RGB {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  if (Number.isNaN(n)) return [0, 0, 0];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  return "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
}

export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Приводит список цветов к нужной длине, недостающие берёт из стандартной палитры. */
export function normalizeColors(colors: string[], count: number): string[] {
  const size = Number.isFinite(count) ? Math.max(1, Math.floor(count)) : DEFAULT_COLORS.length;
  const out: string[] = [];
  for (let i = 0; i < size; i++) {
    const c = colors[i];
    out.push(c && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : DEFAULT_COLORS[i % DEFAULT_COLORS.length]);
  }
  return out;
}

/** Быстрый подбор ближайшего цвета палитры (redmean-метрика + кэш по 5 бит на канал). */
export function makeQuantizer(colors: string[]) {
  // Пустая палитра не должна приводить к undefined при preview/render.
  const palette = normalizeColors(colors, colors.length || DEFAULT_COLORS.length);
  const rgbs = palette.map(hexToRgb);
  const cache = new Int16Array(32768).fill(-1);
  return (r: number, g: number, b: number): number => {
    // Кэшируем именно те значения, которые участвуют в расчёте. Раньше ключ
    // строился по исходному цвету, а расчёт — по округлённому, из-за чего
    // соседние оттенки могли получать ошибочный результат.
    const rr = (r & 248) | 4;
    const gg = (g & 248) | 4;
    const bb = (b & 248) | 4;
    const key = ((rr >> 3) << 10) | ((gg >> 3) << 5) | (bb >> 3);
    const cached = cache[key];
    if (cached >= 0) return cached;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < rgbs.length; i++) {
      const [pr, pg, pb] = rgbs[i];
      const rm = (rr + pr) / 2;
      const dr = rr - pr;
      const dg = gg - pg;
      const db = bb - pb;
      const d = (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    cache[key] = best;
    return best;
  };
}

export function isWhite(hex: string) {
  const [r, g, b] = hexToRgb(hex);
  return r > 240 && g > 240 && b > 240;
}
