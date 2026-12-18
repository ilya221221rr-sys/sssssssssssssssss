import type { Calibration, FitMode, Rect, Stroke, ViewMode } from "../types";
import { DEFAULT_COLORS, hexToRgb, isWhite, luminance, makeQuantizer, normalizeColors } from "./palette";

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
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Браузер не может создать canvas");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return { c, ctx };
}

/** Рисует исходник с одинаковой геометрией в трафарете и в штрихах. */
function drawFittedImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  sourceW: number,
  sourceH: number,
  width: number,
  height: number,
  fit: FitMode,
) {
  if (fit === "stretch") {
    ctx.drawImage(img, 0, 0, width, height);
    return;
  }
  const scale = fit === "fill"
    ? Math.max(width / sourceW, height / sourceH)
    : Math.min(width / sourceW, height / sourceH);
  const w = sourceW * scale;
  const h = sourceH * scale;
  ctx.drawImage(img, (width - w) / 2, (height - h) / 2, w, h);
}

/** Строит картинку для трафарета в выбранном режиме отображения. */
export function renderView(
  img: HTMLImageElement,
  mode: ViewMode,
  colors: string[],
  maxSide = 900,
  fit: FitMode = "contain",
  targetAspect?: number,
): string {
  const sourceW = Math.max(1, img.naturalWidth || img.width);
  const sourceH = Math.max(1, img.naturalHeight || img.height);
  const sourceAspect = sourceW / sourceH;
  const aspect = typeof targetAspect === "number" && Number.isFinite(targetAspect) && targetAspect > 0
    ? targetAspect
    : sourceAspect;
  const safeMaxSide = Number.isFinite(maxSide) && maxSide > 0 ? maxSide : 900;
  let w: number;
  let h: number;
  if (fit === "contain") {
    const k = Math.min(1, safeMaxSide / Math.max(sourceW, sourceH));
    w = Math.max(1, Math.round(sourceW * k));
    h = Math.max(1, Math.round(sourceH * k));
  } else {
    const maxDimension = Math.min(safeMaxSide, Math.max(sourceW, sourceH));
    if (aspect >= 1) {
      w = Math.max(1, Math.round(maxDimension));
      h = Math.max(1, Math.round(w / aspect));
    } else {
      h = Math.max(1, Math.round(maxDimension));
      w = Math.max(1, Math.round(h * aspect));
    }
  }
  const { c, ctx } = makeCanvas(w, h);

  // Всегда компонуем изображение на белом фоне. Иначе прозрачные PNG
  // превращаются в чёрные пиксели при чтении ImageData.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  drawFittedImage(ctx, img, sourceW, sourceH, c.width, c.height, fit);

  // JPEG здесь был плохим выбором: он добавлял артефакты вокруг линий и
  // цветовых границ. PNG не меняет цвета и хорошо работает в оверлее.
  if (mode === "original") return c.toDataURL("image/png");

  const data = ctx.getImageData(0, 0, c.width, c.height);
  const d = data.data;

  if (mode === "palette") {
    const palette = normalizeColors(colors, colors.length || DEFAULT_COLORS.length);
    const q = makeQuantizer(palette);
    const rgb = palette.map(hexToRgb);
    for (let i = 0; i < d.length; i += 4) {
      const [r, g, b] = rgb[q(d[i], d[i + 1], d[i + 2])] ?? [0, 0, 0];
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
    ctx.putImageData(data, 0, 0);
    return c.toDataURL("image/png");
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

/**
 * Прямоугольник трафарета в DIP. contain сохраняет пропорции исходника;
 * fill и stretch используют уже обрезанный/растянутый renderView и занимают
 * весь откалиброванный холст, поэтому preview и рисование не расходятся.
 */
export function alignRect(
  canvas: Calibration["canvas"],
  scale: number,
  aspect: number,
  fit: FitMode = "contain",
): Rect {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const cx = canvas.left / safeScale;
  const cy = canvas.top / safeScale;
  const cw = Math.max(1, canvas.width / safeScale);
  const ch = Math.max(1, canvas.height / safeScale);
  if (fit === "fill" || fit === "stretch") return { x: cx, y: cy, w: cw, h: ch };
  let w = cw;
  let h = cw / safeAspect;
  if (h > ch) {
    h = ch;
    w = ch * safeAspect;
  }
  return { x: cx + (cw - w) / 2, y: cy + (ch - h) / 2, w, h };
}

export interface BuildOptions {
  step: number;
  skipWhite: boolean;
  fit?: FitMode;
}

export interface GridLayout {
  cols: number;
  rows: number;
  cellW: number;
  cellH: number;
}

export interface BuildResult {
  strokes: Stroke[];
  perColor: number[];
  colorSwitches: number;
  totalLength: number;
  grid: GridLayout;
}

/**
 * Сетка холста. round(), а не ceil(): последняя ячейка не выходит за холст,
 * а её размер составляет примерно 0.8 выбранной толщины кисти для перекрытия.
 * Ограничение защищает от зависания при очень маленьком step на 4K-экране.
 */
export function getGridLayout(canvasWidth: number, canvasHeight: number, step: number): GridLayout {
  const cw = Number.isFinite(canvasWidth) ? Math.max(1, canvasWidth) : 1;
  const ch = Number.isFinite(canvasHeight) ? Math.max(1, canvasHeight) : 1;
  // Ячейка немного меньше диаметра кисти. Если сделать их ровно step,
  // round-cap линии соседних рядов могут оставлять белые просветы.
  const brush = Number.isFinite(step) ? Math.max(2, step) : 6;
  const requested = Math.max(2, brush * 0.8);
  const maxSide = 1200;
  const cols = Math.max(1, Math.min(maxSide, Math.round(cw / requested)));
  const rows = Math.max(1, Math.min(maxSide, Math.round(ch / requested)));
  return { cols, rows, cellW: cw / cols, cellH: ch / rows };
}

type RunOrientation = "horizontal" | "vertical";
type RunMode = RunOrientation | "adaptive";
interface GridRun { start: number; end: number }
interface RunLine { index: number; runs: GridRun[] }

function cellPosition(orientation: RunOrientation, outer: number, inner: number, cols: number) {
  return orientation === "horizontal"
    ? { p: outer * cols + inner, row: outer, col: inner }
    : { p: inner * cols + outer, row: inner, col: outer };
}

/** Собирает непрерывные runs вдоль строк или столбцов без изменения сетки. */
function collectRuns(
  grid: ArrayLike<number>,
  layout: GridLayout,
  color: number,
  shouldSkip: (color: number, row: number, col: number) => boolean,
  orientation: RunOrientation,
): RunLine[] {
  const { cols, rows } = layout;
  const outerCount = orientation === "horizontal" ? rows : cols;
  const innerCount = orientation === "horizontal" ? cols : rows;
  const lines: RunLine[] = [];
  for (let outer = 0; outer < outerCount; outer++) {
    const runs: GridRun[] = [];
    let inner = 0;
    while (inner < innerCount) {
      const at = cellPosition(orientation, outer, inner, cols);
      if (grid[at.p] !== color || shouldSkip(color, at.row, at.col)) {
        inner++;
        continue;
      }
      const start = inner;
      inner++;
      while (inner < innerCount) {
        const next = cellPosition(orientation, outer, inner, cols);
        if (grid[next.p] !== color || shouldSkip(color, next.row, next.col)) break;
        inner++;
      }
      runs.push({ start, end: inner - 1 });
    }
    lines.push({ index: outer, runs });
  }
  return lines;
}

function runsLength(lines: RunLine[], orientation: RunOrientation, layout: GridLayout): number {
  const { cellW, cellH } = layout;
  let length = 0;
  for (const line of lines) {
    for (const run of line.runs) {
      const cells = run.end - run.start;
      length += orientation === "horizontal"
        ? Math.max(cellW, cells * cellW)
        : Math.max(cellH, cells * cellH);
    }
  }
  return length;
}

function appendRuns(
  lines: RunLine[],
  orientation: RunOrientation,
  layout: GridLayout,
  color: number,
  strokes: Stroke[],
): number {
  const { cols, rows, cellW, cellH } = layout;
  let length = 0;
  for (const line of lines) {
    const reverse = line.index % 2 === 1;
    const runs = reverse ? [...line.runs].reverse() : line.runs;
    for (const run of runs) {
      const first = reverse ? run.end : run.start;
      const last = reverse ? run.start : run.end;
      if (orientation === "horizontal") {
        const x1 = (first + 0.5) / cols;
        const x2 = (last + 0.5) / cols;
        const y = (line.index + 0.5) / rows;
        strokes.push([x1, y, x2, y, color]);
        length += Math.max(cellW, Math.abs(last - first) * cellW);
      } else {
        const x = (line.index + 0.5) / cols;
        const y1 = (first + 0.5) / rows;
        const y2 = (last + 0.5) / rows;
        strokes.push([x, y1, x, y2, color]);
        length += Math.max(cellH, Math.abs(last - first) * cellH);
      }
    }
  }
  return length;
}

/**
 * Преобразует quantized-сетку в штрихи. Координаты — центры ячеек в
 * нормализованном холсте. По умолчанию используется привычный горизонтальный
 * режим; adaptive выбирает для каждого цвета менее раздробленную ориентацию.
 * Одна ячейка всегда остается точкой, а не растянутой линией.
 */
export function gridToStrokes(
  grid: ArrayLike<number>,
  layout: GridLayout,
  colorCount: number,
  order: number[],
  shouldSkip: (color: number, row: number, col: number) => boolean = () => false,
  mode: RunMode = "horizontal",
): BuildResult {
  const strokes: Stroke[] = [];
  const perColor = new Array(Math.max(1, colorCount)).fill(0) as number[];
  let colorSwitches = 0;
  let totalLength = 0;
  const present = new Uint8Array(Math.max(1, colorCount));
  for (let i = 0; i < grid.length; i++) {
    const color = grid[i];
    if (color >= 0 && color < colorCount) present[color] = 1;
  }

  for (const ci of order) {
    if (ci < 0 || ci >= colorCount || !present[ci]) continue;
    let orientation: RunOrientation = mode === "vertical" ? "vertical" : "horizontal";
    let lines: RunLine[];
    if (mode === "adaptive") {
      const horizontal = collectRuns(grid, layout, ci, shouldSkip, "horizontal");
      const vertical = collectRuns(grid, layout, ci, shouldSkip, "vertical");
      const horizontalCount = horizontal.reduce((n, line) => n + line.runs.length, 0);
      const verticalCount = vertical.reduce((n, line) => n + line.runs.length, 0);
      const horizontalLength = runsLength(horizontal, "horizontal", layout);
      const verticalLength = runsLength(vertical, "vertical", layout);
      orientation = verticalCount < horizontalCount ||
        (verticalCount === horizontalCount && verticalLength < horizontalLength)
        ? "vertical"
        : "horizontal";
      lines = orientation === "vertical" ? vertical : horizontal;
    } else {
      lines = collectRuns(grid, layout, ci, shouldSkip, orientation);
    }
    const before = strokes.length;
    totalLength += appendRuns(lines, orientation, layout, ci, strokes);
    perColor[ci] += strokes.length - before;
    if (strokes.length > before) colorSwitches++;
  }
  return { strokes, perColor, colorSwitches, totalLength, grid: layout };
}

/** Находит белые области, соединённые с краем холста. Их можно не рисовать. */
export function findSkippableWhite(grid: Int16Array, cols: number, rows: number, white: Set<number>): Uint8Array {
  const result = new Uint8Array(cols * rows);
  if (!white.size) return result;
  const queue = new Int32Array(cols * rows);
  let head = 0;
  let tail = 0;
  const enqueue = (p: number) => {
    if (result[p] || !white.has(grid[p])) return;
    result[p] = 1;
    queue[tail++] = p;
  };
  for (let c = 0; c < cols; c++) {
    enqueue(c);
    enqueue((rows - 1) * cols + c);
  }
  for (let r = 0; r < rows; r++) {
    enqueue(r * cols);
    enqueue(r * cols + cols - 1);
  }
  while (head < tail) {
    const p = queue[head++];
    const x = p % cols;
    const y = (p - x) / cols;
    if (x > 0) enqueue(p - 1);
    if (x + 1 < cols) enqueue(p + 1);
    if (y > 0) enqueue(p - cols);
    if (y + 1 < rows) enqueue(p + cols);
  }
  return result;
}

/**
 * Превращает картинку в штрихи по палитре.
 * Картинка размещается в холсте по выбранному fit, сетка чуть мельче кисти
 * для перекрытия рядов. Для каждой ячейки усредняются несколько samples
 * вместо одного пикселя — это уменьшает артефакты на деталях и диагоналях.
 */
export function buildStrokes(img: HTMLImageElement, cal: Calibration, opt: BuildOptions): BuildResult {
  const cw = Number.isFinite(cal.canvas.width) ? Math.max(1, cal.canvas.width) : 1;
  const ch = Number.isFinite(cal.canvas.height) ? Math.max(1, cal.canvas.height) : 1;
  const layout = getGridLayout(cw, ch, opt.step);
  const { cols, rows } = layout;
  const colorCount = Math.max(1, cal.palette.cols * cal.palette.rows);
  const palette = normalizeColors(cal.colors, colorCount);

  // Area averaging выполняется на подвыборке: 4×4 sample на ячейку для
  // обычного холста и 2×2/1×1 для очень большой сетки. Это сохраняет глаза,
  // тонкие волосы и диагонали, которые терялись при прежних 2×2 samples.
  const cellCount = cols * rows;
  const sampleScale = cellCount > 1_000_000 ? 1 : cellCount > 250_000 ? 2 : 4;
  const sampleW = cols * sampleScale;
  const sampleH = rows * sampleScale;
  const { ctx } = makeCanvas(sampleW, sampleH);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, sampleW, sampleH);

  const sourceW = Math.max(1, img.naturalWidth || img.width);
  const sourceH = Math.max(1, img.naturalHeight || img.height);
  drawFittedImage(ctx, img, sourceW, sourceH, sampleW, sampleH, opt.fit ?? "contain");
  const d = ctx.getImageData(0, 0, sampleW, sampleH).data;

  const q = makeQuantizer(palette);
  const grid = new Int16Array(cols * rows);
  const samples = sampleScale * sampleScale;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < sampleScale; sy++) {
        for (let sx = 0; sx < sampleScale; sx++) {
          const p = ((y * sampleScale + sy) * sampleW + x * sampleScale + sx) * 4;
          r += d[p];
          g += d[p + 1];
          b += d[p + 2];
        }
      }
      grid[y * cols + x] = q(r / samples, g / samples, b / samples);
    }
  }

  const whiteIdx = new Set<number>();
  palette.forEach((hex, i) => {
    if (isWhite(hex)) whiteIdx.add(i);
  });
  const skippable = opt.skipWhite ? findSkippableWhite(grid, cols, rows, whiteIdx) : new Uint8Array(cols * rows);

  // Рисуем от светлых цветов к тёмным: мелкие тёмные детали остаются сверху.
  const order = palette
    .map((hex, i) => ({ i, l: luminance(hex) }))
    .sort((a, b) => b.l - a.l || a.i - b.i)
    .map((v) => v.i);

  return gridToStrokes(
    grid,
    layout,
    palette.length,
    order,
    (ci, r, c) => whiteIdx.has(ci) && skippable[r * cols + c] === 1,
    "adaptive",
  );
}

export function estimateSeconds(
  res: BuildResult,
  p: { delay: number; stepPx: number; stepSleep: number; countdown: number },
) {
  const perStep = Math.max(1, p.stepSleep) * 1.2 + 0.4;
  const steps = res.totalLength / Math.max(1, p.stepPx);
  const ms = res.strokes.length * (p.delay + 12) + steps * perStep + res.colorSwitches * 300;
  return p.countdown + ms / 1000;
}

export function formatDuration(sec: number) {
  const s = Math.max(0, Math.round(sec));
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
  const palette = normalizeColors(colors, Math.max(1, cal.palette.cols * cal.palette.rows));
  const sx = w / Math.max(1, cal.canvas.width);
  const sy = h / Math.max(1, cal.canvas.height);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(1, step * ((sx + sy) / 2));
  const n = Math.max(0, Math.min(upto, strokes.length));
  for (let i = 0; i < n; i++) {
    const s = strokes[i];
    const color = palette[s[4]] ?? "#000";
    const x1 = s[0] * w;
    const y1 = s[1] * h;
    const x2 = s[2] * w;
    const y2 = s[3] * h;
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    if (Math.abs(x2 - x1) < 0.01 && Math.abs(y2 - y1) < 0.01) {
      // У нулевой линии некоторые canvas-реализации вообще не рисуют точку.
      ctx.beginPath();
      ctx.arc(x1, y1, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }
}
