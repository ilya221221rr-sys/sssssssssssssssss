import type { Calibration } from "../types";

// Стандартная палитра Gartic Phone в порядке обхода кнопок слева направо,
// сверху вниз (3 колонки × 6 рядов). Не заменяйте ее «похожими» цветами:
// индекс используется для клика по реальной кнопке игры.
export const DEFAULT_COLORS = [
  "#000000", "#666666", "#0050cd",
  "#ffffff", "#aaaaaa", "#26c9ff",
  "#017420", "#990000", "#964112",
  "#11b03c", "#ff0013", "#ff7829",
  "#b0701c", "#99004e", "#cb5a57",
  "#ffc126", "#ff008f", "#feafa8",
];

// Версия 1.0.0 содержала другую палитру. Сохраняем ее только для
// миграции старых настроек, чтобы не перезаписывать пользовательские цвета.
export const LEGACY_DEFAULT_COLORS = [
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
  const source = Array.isArray(colors) ? colors : [];
  const out: string[] = [];
  for (let i = 0; i < size; i++) {
    const c = source[i];
    out.push(c && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : DEFAULT_COLORS[i % DEFAULT_COLORS.length]);
  }
  return out;
}

/** Расстояние redmean без потери точности исходного цвета. */
export function colorDistance(r: number, g: number, b: number, pr: number, pg: number, pb: number): number {
  const rm = (r + pr) / 2;
  const dr = r - pr;
  const dg = g - pg;
  const db = b - pb;
  return (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
}

/**
 * Ближайший цвет палитры. Кэшируется точный RGB (с округлением до целого),
 * а не 5-битный ключ: прежнее квантование могло отправлять соседний оттенок
 * в другой цвет еще до сравнения с палитрой.
 */
export function makeQuantizer(colors: string[]) {
  // Пустая палитра не должна приводить к undefined при preview/render.
  const source = Array.isArray(colors) ? colors : [];
  const palette = normalizeColors(source, source.length || DEFAULT_COLORS.length);
  const rgbs = palette.map(hexToRgb);
  const cache = new Map<number, number>();
  return (r: number, g: number, b: number): number => {
    const rr = Math.max(0, Math.min(255, Math.round(Number.isFinite(r) ? r : 0)));
    const gg = Math.max(0, Math.min(255, Math.round(Number.isFinite(g) ? g : 0)));
    const bb = Math.max(0, Math.min(255, Math.round(Number.isFinite(b) ? b : 0)));
    const key = ((rr << 16) | (gg << 8) | bb) >>> 0;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < rgbs.length; i++) {
      const [pr, pg, pb] = rgbs[i];
      const d = colorDistance(rr, gg, bb, pr, pg, pb);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    // Не даем кэшу бесконечно расти на изображениях с миллионами оттенков.
    if (cache.size >= 65_536) cache.clear();
    cache.set(key, best);
    return best;
  };
}

export function isWhite(hex: string) {
  const [r, g, b] = hexToRgb(hex);
  return r > 240 && g > 240 && b > 240;
}
