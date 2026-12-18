import type { Calibration } from "../types";
import { loadImage } from "./image";
import { DEFAULT_COLORS, normalizeColors, rgbToHex } from "./palette";

export interface Detection {
  canvas?: Calibration["canvas"];
  palette?: Calibration["palette"];
  colors?: string[];
  notes: string[];
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Самый большой белый прямоугольник = холст рисования. */
export function findCanvas(data: Uint8ClampedArray, W: number, H: number): Box | null {
  const f = 4;
  const gw = Math.floor(W / f);
  const gh = Math.floor(H / f);
  const white = (x: number, y: number) => {
    const i = (y * W + x) * 4;
    return data[i] >= 244 && data[i + 1] >= 244 && data[i + 2] >= 244;
  };
  const mask = new Uint8Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const x = gx * f;
      const y = gy * f;
      const n = +white(x + 1, y + 1) + +white(x + 3, y + 1) + +white(x + 1, y + 3) + +white(x + 3, y + 3);
      mask[gy * gw + gx] = n >= 3 ? 1 : 0;
    }
  }
  const hist = new Int32Array(gw + 1);
  let best = { area: 0, x: 0, y: 0, w: 0, h: 0 };
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) hist[x] = mask[y * gw + x] ? hist[x] + 1 : 0;
    hist[gw] = 0;
    const st: number[] = [];
    for (let x = 0; x <= gw; x++) {
      const cur = hist[x];
      while (st.length && hist[st[st.length - 1]] >= cur) {
        const top = st.pop()!;
        const height = hist[top];
        const left = st.length ? st[st.length - 1] + 1 : 0;
        const width = x - left;
        const area = height * width;
        if (area > best.area) best = { area, x: left, y: y - height + 1, w: width, h: height };
      }
      st.push(x);
    }
  }
  if (!best.area) return null;

  // Рисунок на холсте «рвёт» белый прямоугольник — расширяем границы, пока
  // в новой полосе остаётся больше половины белого.
  let { x: gx0, y: gy0, w: gwid, h: ghei } = best;
  const frac = (xa: number, ya: number, xb: number, yb: number) => {
    let n = 0;
    let t = 0;
    for (let yy = ya; yy <= yb; yy++) for (let xx = xa; xx <= xb; xx++) (t++, (n += mask[yy * gw + xx]));
    return t ? n / t : 0;
  };
  for (let changed = true; changed; ) {
    changed = false;
    if (gx0 > 0 && frac(gx0 - 1, gy0, gx0 - 1, gy0 + ghei - 1) > 0.5) (gx0--, gwid++, (changed = true));
    if (gx0 + gwid < gw && frac(gx0 + gwid, gy0, gx0 + gwid, gy0 + ghei - 1) > 0.5) (gwid++, (changed = true));
    if (gy0 > 0 && frac(gx0, gy0 - 1, gx0 + gwid - 1, gy0 - 1) > 0.5) (gy0--, ghei++, (changed = true));
    if (gy0 + ghei < gh && frac(gx0, gy0 + ghei, gx0 + gwid - 1, gy0 + ghei) > 0.5) (ghei++, (changed = true));
  }
  // Сетка 4×4 даёт быстрый поиск, но оставляет края на несколько пикселей
  // уже реального холста. Уточняем только небольшую окрестность найденного
  // прямоугольника, чтобы не захватить соседнее белое окно.
  let left = gx0 * f;
  let top = gy0 * f;
  let right = left + gwid * f;
  let bottom = top + ghei * f;
  const columnWhite = (x: number, y0: number, y1: number) => {
    let n = 0;
    let total = 0;
    for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) {
      total++;
      if (white(x, y)) n++;
    }
    return total ? n / total : 0;
  };
  const rowWhite = (y: number, x0: number, x1: number) => {
    let n = 0;
    let total = 0;
    for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) {
      total++;
      if (white(x, y)) n++;
    }
    return total ? n / total : 0;
  };
  for (let i = 0; i < f * 2; i++) {
    if (left > 0 && columnWhite(left - 1, top, bottom - 1) > 0.5) left--;
    if (right < W && columnWhite(right, top, bottom - 1) > 0.5) right++;
    if (top > 0 && rowWhite(top - 1, left, right - 1) > 0.5) top--;
    if (bottom < H && rowWhite(bottom, left, right - 1) > 0.5) bottom++;
  }
  const box = { x: left, y: top, w: right - left, h: bottom - top };
  if (box.w * box.h < W * H * 0.04) return null;
  const aspect = box.w / box.h;
  if (aspect < 0.8 || aspect > 2.6) return null;
  return box;
}

interface Swatch {
  cx: number;
  cy: number;
  size: number;
  color: string;
}

/** Ищем «плашки» одного цвета квадратной/круглой формы — это ячейки палитры. */
export function findSwatches(data: Uint8ClampedArray, W: number, H: number, exclude: Box | null): Swatch[] {
  const px = new Uint32Array(data.buffer, data.byteOffset, W * H);
  const visited = new Uint8Array(W * H);
  const stack = new Int32Array(W * H);
  const found: Swatch[] = [];

  for (let start = 0; start < W * H; start++) {
    if (visited[start]) continue;
    const color = px[start];
    let sp = 0;
    stack[sp++] = start;
    visited[start] = 1;
    let minX = W;
    let maxX = 0;
    let minY = H;
    let maxY = 0;
    let count = 0;
    while (sp) {
      const p = stack[--sp];
      const x = p % W;
      const y = (p - x) / W;
      count++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x > 0 && !visited[p - 1] && px[p - 1] === color) (visited[p - 1] = 1), (stack[sp++] = p - 1);
      if (x < W - 1 && !visited[p + 1] && px[p + 1] === color) (visited[p + 1] = 1), (stack[sp++] = p + 1);
      if (y > 0 && !visited[p - W] && px[p - W] === color) (visited[p - W] = 1), (stack[sp++] = p - W);
      if (y < H - 1 && !visited[p + W] && px[p + W] === color) (visited[p + W] = 1), (stack[sp++] = p + W);
    }
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (bw < 12 || bh < 12 || bw > 110 || bh > 110) continue;
    if (Math.abs(bw - bh) > 3) continue;
    if (count / (bw * bh) < 0.65) continue;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    if (exclude && cx > exclude.x && cx < exclude.x + exclude.w && cy > exclude.y && cy < exclude.y + exclude.h) continue;
    found.push({
      cx,
      cy,
      size: (bw + bh) / 2,
      color: rgbToHex(color & 255, (color >> 8) & 255, (color >> 16) & 255),
    });
  }
  return found;
}

function cluster(values: number[], gap: number): number[] {
  const s = [...values].sort((a, b) => a - b);
  const groups: number[][] = [];
  for (const v of s) {
    const g = groups[groups.length - 1];
    if (g && v - g[g.length - 1] <= gap) g.push(v);
    else groups.push([v]);
  }
  return groups.map((g) => g.reduce((a, b) => a + b, 0) / g.length);
}

export function findPalette(swatches: Swatch[], data?: Uint8ClampedArray, W = 0, H = 0) {
  let bestGroup: Swatch[] = [];
  for (const a of swatches) {
    // Допуск пропорциональный размеру: при разном DPI ячейки могут
    // отличаться на несколько пикселей, но не быть разными элементами UI.
    const tolerance = Math.max(4, a.size * 0.12);
    const g = swatches.filter((b) => Math.abs(b.size - a.size) <= tolerance);
    if (g.length > bestGroup.length) bestGroup = g;
  }
  if (bestGroup.length < 6) return null;
  const size = bestGroup.reduce((s, v) => s + v.size, 0) / bestGroup.length;
  const xs = cluster(bestGroup.map((s) => s.cx), size * 0.5);
  const ys = cluster(bestGroup.map((s) => s.cy), size * 0.5);
  if (xs.length < 2 || ys.length < 2 || xs.length > 8 || ys.length > 14 || xs.length * ys.length < 6) return null;
  const dx = xs.length > 1 ? (xs[xs.length - 1] - xs[0]) / (xs.length - 1) : size + 4;
  const dy = ys.length > 1 ? (ys[ys.length - 1] - ys[0]) / (ys.length - 1) : size + 4;
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.abs(dx) < 2 || Math.abs(dy) < 2) return null;

  const sample = (x: number, y: number): string => {
    if (!data || W < 1 || H < 1) return "";
    const px = Math.max(0, Math.min(W - 1, Math.round(x)));
    const py = Math.max(0, Math.min(H - 1, Math.round(y)));
    const i = (py * W + px) * 4;
    return rgbToHex(data[i], data[i + 1], data[i + 2]);
  };
  const colors: string[] = [];
  let filled = 0;
  for (const y of ys) {
    for (const x of xs) {
      const m = bestGroup.find((s) => Math.abs(s.cx - x) < size * 0.5 && Math.abs(s.cy - y) < size * 0.5);
      // Белая плашка часто сливается с фоном и не образует отдельный
      // компонент. В этом случае читаем цвет из центра найденной сетки,
      // не подставляя случайный цвет из DEFAULT_COLORS.
      colors.push(m ? m.color : sample(x, y));
      if (m) filled++;
    }
  }
  return {
    palette: { left: xs[0], top: ys[0], dx, dy, cols: xs.length, rows: ys.length },
    colors,
    filled,
  };
}

export async function detectLayout(dataUrl: string): Promise<Detection> {
  const img = await loadImage(dataUrl);
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, W, H).data;
  const notes: string[] = [`Скриншот экрана: ${W}×${H}`];
  const out: Detection = { notes };

  const box = findCanvas(data, W, H);
  if (box) {
    out.canvas = { left: box.x, top: box.y, width: box.w, height: box.h };
    notes.push(`Холст найден: ${box.w}×${box.h} в точке (${box.x}, ${box.y})`);
  } else {
    notes.push("Холст не найден — откройте экран рисования Gartic Phone на видном месте.");
  }

  const sw = findSwatches(data, W, H, box);
  const pal = findPalette(sw, data, W, H);
  const paletteCount = pal ? pal.palette.cols * pal.palette.rows : 0;
  const enoughSwatches = !!pal && pal.filled >= Math.max(6, Math.ceil(paletteCount * 0.5));
  const completeColors = !!pal && pal.colors.every((c) => /^#[0-9a-f]{6}$/i.test(c));
  if (pal && enoughSwatches && completeColors) {
    out.palette = pal.palette;
    out.colors = pal.colors;
    notes.push(
      `Палитра найдена: ${pal.palette.cols}×${pal.palette.rows} (${pal.filled} из ${paletteCount} плашек), шаг ${pal.palette.dx.toFixed(0)}×${pal.palette.dy.toFixed(0)} px`,
    );
    if (pal.filled < paletteCount) notes.push("Некоторые цвета прочитаны из центра ячейки, потому что плашка сливалась с фоном.");
  } else {
    notes.push("Палитра не найдена надёжно — задайте её мышью во вкладке «Кнопки».");
  }
  return out;
}

export function applyDetection(cal: Calibration, det: Detection): { cal: Calibration; changed: string[] } {
  const next: Calibration = {
    ...cal,
    canvas: { ...cal.canvas },
    palette: { ...cal.palette },
    brush: { ...cal.brush, xs: [...cal.brush.xs] },
    colors: [...cal.colors],
    locked: { ...cal.locked },
  };
  const changed: string[] = [];
  if (det.canvas && !cal.locked.canvas) {
    next.canvas = det.canvas;
    changed.push("холст");
  }
  if (det.palette) {
    const geometryMayChange = !cal.locked.palette;
    if (geometryMayChange) {
      next.palette = det.palette;
      changed.push("палитра");
    }
    // Закреплённые координаты не должны закреплять и старый список HEX:
    // иначе программа продолжает выбирать индексы по неправильной палитре.
    // Цвета обновляем только при совпадении раскладки, чтобы не перепутать кнопки.
    const sameLayout = det.palette.cols === cal.palette.cols && det.palette.rows === cal.palette.rows;
    if (geometryMayChange || sameLayout) {
      const count = next.palette.cols * next.palette.rows;
      const fromScreen = det.colors ?? [];
      const colors = normalizeColors(
        Array.from({ length: count }, (_, i) => fromScreen[i] || cal.colors[i] || DEFAULT_COLORS[i % DEFAULT_COLORS.length]),
        count,
      );
      if (colors.some((color, i) => color !== next.colors[i])) {
        next.colors = colors;
        if (!geometryMayChange) changed.push("цвета палитры");
      }
    }
  }
  if (changed.length) {
    next.source = "screen";
    next.syncedAt = Date.now();
  }
  return { cal: next, changed };
}

export type PointKey = "canvasTL" | "canvasBR" | "palFirst" | "palLast" | "brushFirst" | "brushLast";

/** Применяет одну точку, которую пользователь показал мышью. */
export function applyPoint(cal: Calibration, key: PointKey, p: { x: number; y: number }): Calibration {
  const n: Calibration = {
    ...cal,
    canvas: { ...cal.canvas },
    palette: { ...cal.palette },
    brush: { ...cal.brush, xs: [...cal.brush.xs] },
    locked: { ...cal.locked },
    source: "manual",
    syncedAt: Date.now(),
  };
  const x = Math.round(p.x);
  const y = Math.round(p.y);
  switch (key) {
    case "canvasTL": {
      const r = n.canvas.left + n.canvas.width;
      const b = n.canvas.top + n.canvas.height;
      n.canvas.left = x;
      n.canvas.top = y;
      n.canvas.width = Math.max(50, r - x);
      n.canvas.height = Math.max(50, b - y);
      n.locked.canvas = true;
      break;
    }
    case "canvasBR":
      n.canvas.width = Math.max(50, x - n.canvas.left);
      n.canvas.height = Math.max(50, y - n.canvas.top);
      n.locked.canvas = true;
      break;
    case "palFirst":
      n.palette.left = x;
      n.palette.top = y;
      n.locked.palette = true;
      break;
    case "palLast":
      n.palette.dx = n.palette.cols > 1 ? (x - n.palette.left) / (n.palette.cols - 1) : n.palette.dx;
      n.palette.dy = n.palette.rows > 1 ? (y - n.palette.top) / (n.palette.rows - 1) : n.palette.dy;
      n.locked.palette = true;
      break;
    case "brushFirst":
      n.brush.xs[0] = x;
      n.brush.y = y;
      n.brush.enabled = true;
      break;
    case "brushLast": {
      const first = n.brush.xs[0] ?? x;
      const cnt = n.brush.xs.length;
      n.brush.xs = cnt > 1
        ? n.brush.xs.map((_, i) => Math.round(first + ((x - first) * i) / (cnt - 1)))
        : [x];
      n.brush.enabled = true;
      break;
    }
  }
  return n;
}
