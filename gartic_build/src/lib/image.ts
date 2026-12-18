import type { Calibration, Rect, Stroke, ViewMode } from "../types";
import { isWhite, luminance, makeQuantizer } from "./palette";

export function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Не удалось загрузить изображение"));
    img.src = src;
  });
}

function makeCanvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  return { c, ctx };
}

/** Строит картинку для трафарета в выбранном режиме отображения. */
export function renderView(img: HTMLImageElement, mode: ViewMode, colors: string[], maxSide = 900): string {
  const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const w = img.naturalWidth * k;
  const h = img.naturalHeight * k;
  const { c, ctx } = makeCanvas(w, h);
  ctx.imageSmoothingQuality = "high";

  if (mode === "original") {
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.92);
  }

  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const data = ctx.getImageData(0, 0, c.width, c.height);
  const d = data.data;

  if (mode === "palette") {
    const q = makeQuantizer(colors);
    const rgb = colors.map((hex) => {
      const n = parseInt(hex.slice(1), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    });
    for (let i = 0; i < d.length; i += 4) {
      const [r, g, b] = rgb[q(d[i], d[i + 1], d[i + 2])];
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
    ctx.putImageData(data, 0, 0);
    return c.toDataURL("image/jpeg", 0.92);
  }

  // contour — оператор Собеля, линии на прозрачном фоне
  const W = c.width;
  const H = c.height;
  const gray = new Float32Array(W * H);
  for (let i = 0, p = 0; i < d.length; i += 4, p++) gray[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  const out = ctx.createImageData(W, H);
  const o = out.data;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const p = y * W + x;
      const gx =
        -gray[p - W - 1] - 2 * gray[p - 1] - gray[p + W - 1] + gray[p - W + 1] + 2 * gray[p + 1] + gray[p + W + 1];
      const gy =
        -gray[p - W - 1] - 2 * gray[p - W] - gray[p - W + 1] + gray[p + W - 1] + 2 * gray[p + W] + gray[p + W + 1];
      const mag = Math.sqrt(gx * gx + gy * gy);
      const a = Math.max(0, Math.min(255, (mag - 40) * 2.2));
      const q = p * 4;
      o[q] = 37;
      o[q + 1] = 99;
      o[q + 2] = 235;
      o[q + 3] = a;
    }
  }
  ctx.putImageData(out, 0, 0);
  return c.toDataURL("image/png");
}

/** Прямоугольник (в DIP) для трафарета: вписывается в холст по центру. */
export function alignRect(canvas: Calibration["canvas"], scale: number, aspect: number): Rect {
  const cx = canvas.left / scale;
  const cy = canvas.top / scale;
  const cw = canvas.width / scale;
  const ch = canvas.height / scale;
  let w = cw;
  let h = cw / aspect;
  if (h > ch) {
    h = ch;
    w = ch * aspect;
  }
  return { x: cx + (cw - w) / 2, y: cy + (ch - h) / 2, w, h };
}

export interface BuildOptions {
  step: number;
  skipWhite: boolean;
}

export interface BuildResult {
  strokes: Stroke[];
  perColor: number[];
  colorSwitches: number;
  totalLength: number;
}

/**
 * Превращает картинку в горизонтальные штрихи по палитре.
 * Картинка вписывается в холст (contain), сетка = размер кисти в пикселях экрана.
 */
export function buildStrokes(img: HTMLImageElement, cal: Calibration, opt: BuildOptions): BuildResult {
  const { width: cw, height: ch } = cal.canvas;
  const step = Math.max(2, opt.step);
  const cols = Math.max(1, Math.ceil(cw / step));
  const rows = Math.max(1, Math.ceil(ch / step));

  const aspect = img.naturalWidth / img.naturalHeight;
  let fw = cols;
  let fh = cols / aspect;
  if (fh > rows) {
    fh = rows;
    fw = rows * aspect;
  }
  const fx = (cols - fw) / 2;
  const fy = (rows - fh) / 2;

  const { ctx } = makeCanvas(cols, rows);
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, cols, rows);
  ctx.drawImage(img, fx, fy, fw, fh);
  const d = ctx.getImageData(0, 0, cols, rows).data;

  const q = makeQuantizer(cal.colors);
  const whiteIdx = new Set<number>();
  cal.colors.forEach((hex, i) => {
    if (isWhite(hex)) whiteIdx.add(i);
  });

  const grid = new Int16Array(cols * rows);
  for (let i = 0, p = 0; i < d.length; i += 4, p++) grid[p] = q(d[i], d[i + 1], d[i + 2]);

  // Рисуем от светлых цветов к тёмным: мелкие тёмные детали остаются сверху.
  const order = cal.colors
    .map((hex, i) => ({ i, l: luminance(hex) }))
    .sort((a, b) => b.l - a.l)
    .map((v) => v.i);

  const strokes: Stroke[] = [];
  const perColor = new Array(cal.colors.length).fill(0);
  let colorSwitches = 0;
  let totalLength = 0;

  for (const ci of order) {
    if (opt.skipWhite && whiteIdx.has(ci)) continue;
    let used = false;
    for (let r = 0; r < rows; r++) {
      const y = ((r + 0.5) * step) / ch;
      if (y > 1) continue;
      let c = 0;
      while (c < cols) {
        if (grid[r * cols + c] !== ci) {
          c++;
          continue;
        }
        let e = c;
        while (e + 1 < cols && grid[r * cols + e + 1] === ci) e++;
        let x1 = (c + 0.5) * step;
        let x2 = (e + 0.5) * step;
        if (e === c) {
          x1 -= step * 0.25;
          x2 += step * 0.25;
        }
        x1 = Math.max(0, Math.min(cw, x1));
        x2 = Math.max(0, Math.min(cw, x2));
        strokes.push([x1 / cw, y, x2 / cw, y, ci]);
        perColor[ci]++;
        totalLength += x2 - x1;
        used = true;
        c = e + 1;
      }
    }
    if (used) colorSwitches++;
  }
  return { strokes, perColor, colorSwitches, totalLength };
}

export function estimateSeconds(
  res: BuildResult,
  p: { delay: number; stepPx: number; stepSleep: number; countdown: number },
) {
  const perStep = Math.max(1, p.stepSleep) * 1.2 + 0.4;
  const steps = res.totalLength / Math.max(1, p.stepPx);
  const ms = res.strokes.length * (p.delay + 8) + steps * perStep + res.colorSwitches * 300;
  return p.countdown + ms / 1000;
}

export function formatDuration(sec: number) {
  const s = Math.round(sec);
  if (s < 60) return `${s} с`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} мин ${s % 60} с`;
  return `${Math.floor(m / 60)} ч ${m % 60} мин`;
}

export function paintPreview(
  canvas: HTMLCanvasElement,
  strokes: Stroke[],
  colors: string[],
  cal: Calibration,
  step: number,
  upto: number,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const k = w / cal.canvas.width;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.lineCap = "round";
  ctx.lineWidth = Math.max(1, step * k);
  const n = Math.min(upto, strokes.length);
  for (let i = 0; i < n; i++) {
    const s = strokes[i];
    ctx.strokeStyle = colors[s[4]] ?? "#000";
    ctx.beginPath();
    ctx.moveTo(s[0] * w, s[1] * h);
    ctx.lineTo(s[2] * w, s[3] * h);
    ctx.stroke();
  }
}
