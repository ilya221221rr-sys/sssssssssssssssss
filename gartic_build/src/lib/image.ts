import type { Calibration, FitMode, Rect, Stroke, ViewMode } from "../types";
import { contourPathsToStrokes, extractContourPaths, simplifyContourPath, type ContourClip } from "./contour";
import { colorDistance, DEFAULT_COLORS, hexToRgb, isWhite, luminance, makeQuantizer, normalizeColors } from "./palette";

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

/** Область настоящей картинки, а не белые поля contain-режима. */
function fittedClip(sourceW: number, sourceH: number, width: number, height: number, fit: FitMode): ContourClip {
  if (fit === "fill" || fit === "stretch") return { x: 0, y: 0, width, height };
  const scale = Math.min(width / sourceW, height / sourceH);
  const w = sourceW * scale;
  const h = sourceH * scale;
  // Canvas может смешать край drawImage с белым фоном. Не даём этой
  // антialiased-кромке превратиться в искусственную вертикальную рамку.
  const inset = Math.min(1, w / 4, h / 4);
  return { x: (width - w) / 2 + inset, y: (height - h) / 2 + inset, width: Math.max(1, w - inset * 2), height: Math.max(1, h - inset * 2) };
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

  // Контур — тёмные тонкие линии на прозрачном фоне. Не синий Sobel-
  // preview: этот же детальный растр используется для авторисования.
  const W = c.width;
  const H = c.height;
  const clip = fittedClip(sourceW, sourceH, W, H, fit);
  const paths = extractContourPaths(d, W, H, { clip, palette: colors, detail: 1 });
  ctx.clearRect(0, 0, W, H);
  ctx.strokeStyle = "#202020";
  ctx.lineWidth = 1;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const rawPath of paths) {
    const path = simplifyContourPath(rawPath, 0.7);
    if (path.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(path[0][0] + 0.5, path[0][1] + 0.5);
    for (let i = 1; i < path.length; i++) ctx.lineTo(path[i][0] + 0.5, path[i][1] + 0.5);
    ctx.stroke();
  }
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
  /** Рисовать только тёмный контур, без цветовой заливки. */
  contourOnly?: boolean;
  /** Выбранная кнопка кисти для длинных участков. */
  brushIndex?: number;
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
  brushSwitches: number;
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

/** Параметры автоматического выбора кисти для коротких и длинных runs. */
export interface BrushPlan {
  selected: number;
  count: number;
}

function normalizeBrushPlan(brush?: BrushPlan): BrushPlan | undefined {
  if (!brush) return undefined;
  const count = Number.isFinite(brush.count) ? Math.max(1, Math.floor(brush.count)) : 1;
  const selected = Number.isFinite(brush.selected) ? Math.round(brush.selected) : 0;
  return { selected: Math.max(0, Math.min(count - 1, selected)), count };
}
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
  brush?: BrushPlan,
): number {
  const { cols, rows, cellW, cellH } = layout;
  const normalizedBrush = normalizeBrushPlan(brush);
  const selected = normalizedBrush?.selected;
  let length = 0;
  for (const line of lines) {
    const reverse = line.index % 2 === 1;
    const runs = reverse ? [...line.runs].reverse() : line.runs;
    for (const run of runs) {
      const first = reverse ? run.end : run.start;
      const last = reverse ? run.start : run.end;
      const single = run.start === run.end;
      let x1: number;
      let y1: number;
      let x2: number;
      let y2: number;
      if (orientation === "horizontal") {
        // Не оставляем нулевую линию: она в браузере превращается в клик.
        // Для одиночной ячейки проходим по всей её ширине, а не ставим точку.
        x1 = single ? first / cols : (first + 0.5) / cols;
        x2 = single ? (last + 1) / cols : (last + 0.5) / cols;
        y1 = y2 = (line.index + 0.5) / rows;
        length += Math.max(cellW, Math.abs(last - first) * cellW);
      } else {
        x1 = x2 = (line.index + 0.5) / cols;
        y1 = single ? first / rows : (first + 0.5) / rows;
        y2 = single ? (last + 1) / rows : (last + 0.5) / rows;
        length += Math.max(cellH, Math.abs(last - first) * cellH);
      }
      // Одиночная ячейка — деталь, поэтому используем самую тонкую
      // доступную кисть. Длинные участки остаются на выбранной пользователем.
      const brushIndex = normalizedBrush && single && normalizedBrush.count > 1 ? 0 : selected;
      strokes.push(brushIndex === undefined
        ? [x1, y1, x2, y2, color]
        : [x1, y1, x2, y2, color, brushIndex]);
    }
  }
  return length;
}

/**
 * Преобразует quantized-сетку в штрихи. Координаты — центры ячеек в
 * нормализованном холсте. По умолчанию используется привычный горизонтальный
 * режим; adaptive выбирает для каждого цвета менее раздробленную ориентацию.
 * Одна ячейка становится короткой линией, а не нулевым штрихом-точкой.
 */
export function gridToStrokes(
  grid: ArrayLike<number>,
  layout: GridLayout,
  colorCount: number,
  order: number[],
  shouldSkip: (color: number, row: number, col: number) => boolean = () => false,
  mode: RunMode = "horizontal",
  brush?: BrushPlan,
): BuildResult {
  const strokes: Stroke[] = [];
  const perColor = new Array(Math.max(1, colorCount)).fill(0) as number[];
  const normalizedBrush = normalizeBrushPlan(brush);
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
    totalLength += appendRuns(lines, orientation, layout, ci, strokes, normalizedBrush);
    if (normalizedBrush) {
      // Порядок внутри одного цвета не меняет результат, а группировка
      // избавляет PowerShell от постоянных переключений между кистями.
      const colorStrokes = strokes.splice(before);
      colorStrokes.sort((a, b) => (a[5] ?? normalizedBrush.selected) - (b[5] ?? normalizedBrush.selected));
      strokes.push(...colorStrokes);
    }
    perColor[ci] += strokes.length - before;
    if (strokes.length > before) colorSwitches++;
  }

  let brushSwitches = 0;
  if (normalizedBrush) {
    let previous = normalizedBrush.selected;
    for (const stroke of strokes) {
      const current = stroke[5] ?? normalizedBrush.selected;
      if (current !== previous) {
        brushSwitches++;
        previous = current;
      }
    }
  }
  return { strokes, perColor, colorSwitches, brushSwitches, totalLength, grid: layout };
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

/** Сэмплирует сетку. Для графики используется голосование, иначе RGB-среднее. */
function sampleGrid(
  img: HTMLImageElement,
  layout: GridLayout,
  palette: string[],
  fit: FitMode,
  majority: boolean,
): Int16Array {
  const { cols, rows } = layout;
  const cellCount = cols * rows;
  const sampleScale = cellCount > 1_000_000 ? 1 : cellCount > 250_000 ? 2 : 4;
  const sampleW = cols * sampleScale;
  const sampleH = rows * sampleScale;
  const { ctx } = makeCanvas(sampleW, sampleH);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, sampleW, sampleH);
  const sourceW = Math.max(1, img.naturalWidth || img.width);
  const sourceH = Math.max(1, img.naturalHeight || img.height);
  drawFittedImage(ctx, img, sourceW, sourceH, sampleW, sampleH, fit);
  const d = ctx.getImageData(0, 0, sampleW, sampleH).data;
  const q = makeQuantizer(palette);
  const grid = new Int16Array(cols * rows);
  const samples = sampleScale * sampleScale;
  const votes = majority ? new Uint32Array(palette.length) : null;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      if (votes) votes.fill(0);
      for (let sy = 0; sy < sampleScale; sy++) {
        for (let sx = 0; sx < sampleScale; sx++) {
          const p = ((y * sampleScale + sy) * sampleW + x * sampleScale + sx) * 4;
          r += d[p];
          g += d[p + 1];
          b += d[p + 2];
          if (votes) votes[q(d[p], d[p + 1], d[p + 2])]++;
        }
      }
      const average = q(r / samples, g / samples, b / samples);
      if (!votes) {
        grid[y * cols + x] = average;
        continue;
      }
      let maxVotes = 0;
      for (const count of votes) maxVotes = Math.max(maxVotes, count);
      let best = average;
      if (votes[average] !== maxVotes) {
        for (let i = 0; i < votes.length; i++) {
          if (votes[i] === maxVotes) {
            best = i;
            break;
          }
        }
      }
      grid[y * cols + x] = best;
    }
  }
  return grid;
}

/** Находит площади цветовых компонент, касающихся края холста. */
function analyzeGridColors(grid: Int16Array, cols: number, rows: number, colorCount: number) {
  const cells = new Array(colorCount).fill(0) as number[];
  const edgeCells = new Array(colorCount).fill(0) as number[];
  for (const color of grid) {
    if (color >= 0 && color < colorCount) cells[color]++;
  }
  const visited = new Uint8Array(cols * rows);
  const queue = new Int32Array(cols * rows);
  for (let start = 0; start < grid.length; start++) {
    if (visited[start]) continue;
    const color = grid[start];
    if (color < 0 || color >= colorCount) {
      visited[start] = 1;
      continue;
    }
    let head = 0;
    let tail = 0;
    let touchesEdge = false;
    queue[tail++] = start;
    visited[start] = 1;
    while (head < tail) {
      const p = queue[head++];
      const x = p % cols;
      const y = (p - x) / cols;
      if (x === 0 || y === 0 || x === cols - 1 || y === rows - 1) touchesEdge = true;
      if (x > 0) {
        const n = p - 1;
        if (!visited[n] && grid[n] === color) { visited[n] = 1; queue[tail++] = n; }
      }
      if (x + 1 < cols) {
        const n = p + 1;
        if (!visited[n] && grid[n] === color) { visited[n] = 1; queue[tail++] = n; }
      }
      if (y > 0) {
        const n = p - cols;
        if (!visited[n] && grid[n] === color) { visited[n] = 1; queue[tail++] = n; }
      }
      if (y + 1 < rows) {
        const n = p + cols;
        if (!visited[n] && grid[n] === color) { visited[n] = 1; queue[tail++] = n; }
      }
    }
    if (touchesEdge) edgeCells[color] += tail;
  }
  return { cells, edgeCells };
}

function luminanceOrder(palette: string[]): number[] {
  return palette
    .map((hex, i) => ({ i, l: luminance(hex) }))
    .sort((a, b) => b.l - a.l || a.i - b.i)
    .map((v) => v.i);
}

/**
 * Сначала крупные краевые области (фон), затем детали по расстоянию до фона.
 * Так светлая надпись на цветном фоне не перекрывается этим фоном.
 */
export function orderColorsByBackground(grid: Int16Array, layout: GridLayout, palette: string[]): number[] {
  const { cols, rows } = layout;
  const { cells, edgeCells } = analyzeGridColors(grid, cols, rows, palette.length);
  const total = Math.max(1, grid.length);
  const background = new Set<number>();
  for (let i = 0; i < palette.length; i++) {
    if (edgeCells[i] >= total * 0.1) background.add(i);
  }
  const present = palette.map((_, i) => i).filter((i) => cells[i] > 0);
  if (!background.size) return luminanceOrder(palette).filter((i) => cells[i] > 0);
  const rgbs = palette.map(hexToRgb);
  const distance = (i: number) => {
    let best = Infinity;
    const [r, g, b] = rgbs[i];
    for (const bg of background) {
      const [pr, pg, pb] = rgbs[bg];
      best = Math.min(best, colorDistance(r, g, b, pr, pg, pb));
    }
    return best;
  };
  return present.sort((a, b) => {
    const aBackground = background.has(a);
    const bBackground = background.has(b);
    if (aBackground !== bBackground) return aBackground ? -1 : 1;
    if (aBackground) return cells[b] - cells[a] || a - b;
    return distance(a) - distance(b) || cells[b] - cells[a] || a - b;
  });
}

/** Чёрный предпочтительнее синего; если его нет, берём самый тёмный цвет. */
export function contourColorIndex(palette: string[]): number {
  const black = palette.findIndex((color) => color.toLowerCase() === "#000000");
  if (black >= 0) return black;
  let best = 0;
  let bestLuminance = Infinity;
  palette.forEach((color, i) => {
    const value = luminance(color);
    if (value < bestLuminance) {
      best = i;
      bestLuminance = value;
    }
  });
  return best;
}

/**
 * Контур строится по исходному RGB через границы цветовых областей, а не по
 * coarse-сетке заливки. Поэтому волосы, глаза, складки и мелкие цветовые
 * границы остаются в линии. Растр делается до двойного разрешения холста,
 * а пути упрощаются только на доли пикселя, без лишнего утолщения и светотени.
 */
export function buildContourStrokes(img: HTMLImageElement, cal: Calibration, opt: BuildOptions): BuildResult {
  const cw = Number.isFinite(cal.canvas.width) ? Math.max(1, cal.canvas.width) : 1;
  const ch = Number.isFinite(cal.canvas.height) ? Math.max(1, cal.canvas.height) : 1;
  const colorCount = Math.max(1, cal.palette.cols * cal.palette.rows);
  const palette = normalizeColors(cal.colors, colorCount);
  const colorIndex = contourColorIndex(palette);
  const brushCount = cal.brush.enabled ? cal.brush.xs.length : 0;
  const brushIndex = brushCount > 0 ? 0 : undefined;
  const sourceW = Math.max(1, img.naturalWidth || img.width);
  const sourceH = Math.max(1, img.naturalHeight || img.height);
  const fit = opt.fit ?? "contain";

  // Не даём большому 4K-холсту забить браузер. Двойное разрешение сохраняет
  // ступеньки и мелкие детали; непрерывный path не даёт round-cap на каждом
  // коротком отрезке утолщать линию.
  const maxSide = 1600;
  const maxPixels = 2_000_000;
  const scale = Math.max(0.2, Math.min(2, maxSide / Math.max(cw, ch), Math.sqrt(maxPixels / (cw * ch))));
  const renderW = Math.max(3, Math.round(cw * scale));
  const renderH = Math.max(3, Math.round(ch * scale));
  const { ctx } = makeCanvas(renderW, renderH);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, renderW, renderH);
  drawFittedImage(ctx, img, sourceW, sourceH, renderW, renderH, fit);
  const pixels = ctx.getImageData(0, 0, renderW, renderH).data;
  const clip = fittedClip(sourceW, sourceH, renderW, renderH, fit);
  const paths = extractContourPaths(pixels, renderW, renderH, { clip, palette, detail: 1 });
  const converted = contourPathsToStrokes(paths, renderW, renderH, {
    colorIndex,
    brushIndex,
    canvasWidth: cw,
    canvasHeight: ch,
    // Допуск около пикселя холста: углы сохраняются, ступеньки сглаживаются.
    simplifyTolerance: Math.max(0.8, scale * 1.1),
    maxStrokes: 20_000,
  });
  const perColor = new Array(colorCount).fill(0) as number[];
  for (const stroke of converted.strokes) perColor[stroke[4]]++;
  const selectedBrush = brushCount > 0 ? Math.max(0, Math.min(brushCount - 1, Math.round(opt.brushIndex ?? 0))) : 0;
  return {
    strokes: converted.strokes,
    perColor,
    colorSwitches: converted.strokes.length ? 1 : 0,
    brushSwitches: brushCount > 0 && selectedBrush !== 0 ? 1 : 0,
    totalLength: converted.totalLength,
    grid: { cols: renderW, rows: renderH, cellW: cw / renderW, cellH: ch / renderH },
  };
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
  const colorCount = Math.max(1, cal.palette.cols * cal.palette.rows);
  const palette = normalizeColors(cal.colors, colorCount);
  if (opt.contourOnly) return buildContourStrokes(img, cal, opt);
  let layout = getGridLayout(cw, ch, opt.step);
  let grid = sampleGrid(img, layout, palette, opt.fit ?? "contain", false);

  // Большой одноцветный фон обычно означает логотип/надпись, а не фото.
  // Для такой графики мелкие линии нужно сэмплировать отдельно, иначе
  // area-sреднее превращает белый текст в розовый или жёлтый.
  const initialCounts = new Array(colorCount).fill(0) as number[];
  for (const color of grid) initialCounts[color]++;
  const dominant = Math.max(0, ...initialCounts) / Math.max(1, grid.length);
  const simpleGraphic = dominant >= 0.65;
  if (simpleGraphic) {
    layout = getGridLayout(cw, ch, Math.max(3, Math.round(opt.step / 2)));
    grid = sampleGrid(img, layout, palette, opt.fit ?? "contain", true);
  }
  const { cols, rows } = layout;

  const whiteIdx = new Set<number>();
  palette.forEach((hex, i) => {
    if (isWhite(hex)) whiteIdx.add(i);
  });
  const skippable = opt.skipWhite ? findSkippableWhite(grid, cols, rows, whiteIdx) : new Uint8Array(cols * rows);

  // Для графики фон идёт первым, детали — последними. Для фотографий
  // сохраняем прежний порядок: тёмные детали остаются сверху.
  const order = simpleGraphic ? orderColorsByBackground(grid, layout, palette) : luminanceOrder(palette);

  const brushCount = cal.brush.enabled ? cal.brush.xs.length : 0;
  const brush = normalizeBrushPlan(brushCount > 1
    ? { selected: opt.brushIndex ?? 0, count: brushCount }
    : undefined);
  return gridToStrokes(
    grid,
    layout,
    palette.length,
    order,
    (ci, r, c) => whiteIdx.has(ci) && skippable[r * cols + c] === 1,
    "adaptive",
    brush,
  );
}

export function estimateSeconds(
  res: BuildResult,
  p: { delay: number; stepPx: number; stepSleep: number; countdown: number },
) {
  const perStep = Math.max(1, p.stepSleep) * 1.2 + 0.4;
  const steps = res.totalLength / Math.max(1, p.stepPx);
  const ms = res.strokes.length * (p.delay + 12) + steps * perStep +
    res.colorSwitches * 300 + (res.brushSwitches ?? 0) * 180;
  return p.countdown + ms / 1000;
}

export function formatDuration(sec: number) {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s} с`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} мин ${s % 60} с`;
  return `${Math.floor(m / 60)} ч ${m % 60} мин`;
}

/**
 * Примерные физические диаметры кистей только для превью. Во время рисования
 * всегда нажимается откалиброванная кнопка, поэтому измерять размер не нужно.
 * `step` — ширина выбранной кисти.
 */
const PREVIEW_BRUSH_WIDTHS = [3, 6, 9, 13, 18];

export function previewBrushWidth(step: number, index: number, selectedIndex: number, count: number): number {
  const safeStep = Number.isFinite(step) && step > 0 ? step : 6;
  const size = Math.max(1, Math.floor(Number.isFinite(count) ? count : 1));
  if (size <= 1) return safeStep;
  const selected = normalizeBrushPlan({ selected: selectedIndex, count: size })!.selected;
  const current = normalizeBrushPlan({
    selected: Number.isFinite(index) ? index : selected,
    count: size,
  })!.selected;
  const widthAt = (i: number) => size === PREVIEW_BRUSH_WIDTHS.length ? PREVIEW_BRUSH_WIDTHS[i] : i + 1;
  return Math.max(0.5, safeStep * widthAt(current) / widthAt(selected));
}

export function paintPreview(
  canvas: HTMLCanvasElement,
  strokes: Stroke[],
  colors: string[],
  cal: Calibration,
  step: number,
  upto: number,
  brushIndex = 0,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const palette = normalizeColors(colors, Math.max(1, cal.palette.cols * cal.palette.rows));
  const sx = w / Math.max(1, cal.canvas.width);
  const sy = h / Math.max(1, cal.canvas.height);
  const brushCount = cal.brush.enabled ? cal.brush.xs.length : 0;
  const selectedBrush = normalizeBrushPlan({ selected: brushIndex, count: Math.max(1, brushCount) })!.selected;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const n = Math.max(0, Math.min(upto, strokes.length));
  for (let i = 0; i < n; i++) {
    const s = strokes[i];
    const color = palette[s[4]] ?? "#000";
    const x1 = s[0] * w;
    const y1 = s[1] * h;
    const x2 = s[2] * w;
    const y2 = s[3] * h;
    const currentBrush = brushCount > 1 && s.length > 5 ? s[5]! : selectedBrush;
    const width = brushCount > 1
      ? previewBrushWidth(step, currentBrush, selectedBrush, brushCount)
      : step;
    ctx.lineWidth = Math.max(1, width * ((sx + sy) / 2));
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    const path = s[6];
    if (path && path.length > 1) {
      // Контурный путь рисуется целиком: round-cap появляется только на его
      // концах, а не на каждом коротком отрезке и не заполняет мелкие детали.
      ctx.beginPath();
      ctx.moveTo(path[0][0] * w, path[0][1] * h);
      for (let j = 1; j < path.length; j++) ctx.lineTo(path[j][0] * w, path[j][1] * h);
      ctx.stroke();
    } else if (Math.abs(x2 - x1) < 0.01 && Math.abs(y2 - y1) < 0.01) {
      // Для старых данных сохраняем совместимость, но новые штрихи
      // всегда имеют ненулевую длину.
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
