import type { Stroke } from "../types";
import { DEFAULT_COLORS, luminance, makeQuantizer, normalizeColors } from "./palette";

/** Точка в координатах растра или его сетки границ. */
export type ContourPoint = [number, number];

export interface ContourClip {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ContourOptions {
  /** Палитра, по которой строятся области. Для фото можно добавить оттенки. */
  palette?: string[];
  /** 1 — только цвета палитры; 2/4 — дополнительные светотеневые границы.
   * По умолчанию простая графика остаётся чистой, а фото получает детали. */
  detail?: number;
  /** Область исходника; за её пределами не появляется искусственная рамка. */
  clip?: ContourClip;
  /** Допуск упрощения линии в пикселях растра. */
  simplifyTolerance?: number;
}

export interface ContourStrokeOptions extends ContourOptions {
  colorIndex: number;
  brushIndex?: number;
  canvasWidth: number;
  canvasHeight: number;
  maxStrokes?: number;
}

export interface ContourStrokeResult {
  strokes: Stroke[];
  totalLength: number;
  pathCount: number;
  truncated: boolean;
}

interface Segment {
  a: number;
  b: number;
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function pixelBounds(width: number, height: number, clip?: ContourClip) {
  if (!clip) return { left: 0, top: 0, right: width - 1, bottom: height - 1 };
  return {
    left: clamp(Math.floor(clip.x), 0, width - 1),
    top: clamp(Math.floor(clip.y), 0, height - 1),
    right: clamp(Math.ceil(clip.x + clip.width) - 1, 0, width - 1),
    bottom: clamp(Math.ceil(clip.y + clip.height) - 1, 0, height - 1),
  };
}

/**
 * Квантует RGB в области палитры. Для фотографий добавляются два светотеневых
 * интервала внутри каждого цвета: это сохраняет глаза, волосы и складки,
 * но не превращает каждый пиксель в отдельный контур.
 */
function regionLabels(
  data: ArrayLike<number>,
  width: number,
  height: number,
  palette: string[],
  detail: number | undefined,
  bounds: ReturnType<typeof pixelBounds>,
) {
  const colors = normalizeColors(palette.length ? palette : DEFAULT_COLORS, palette.length || DEFAULT_COLORS.length);
  const quantize = makeQuantizer(colors);
  const base = new Uint16Array(width * height);
  const counts = new Uint32Array(colors.length);
  let total = 0;
  for (let y = bounds.top; y <= bounds.bottom; y++) {
    for (let x = bounds.left; x <= bounds.right; x++) {
      const p = y * width + x;
      const q = p * 4;
      const color = quantize(data[q], data[q + 1], data[q + 2]);
      base[p] = color;
      counts[color]++;
      total++;
    }
  }
  if (!total) return { labels: new Uint32Array(width * height), colors, bins: 1 };
  let dominant = 0;
  for (const count of counts) dominant = Math.max(dominant, count);
  const automaticBins = dominant / total >= 0.65 ? 1 : 2;
  const requestedDetail = Number.isFinite(detail) ? Math.round(detail!) : automaticBins;
  const bins = clamp(requestedDetail, 1, 4);
  const labels = new Uint32Array(width * height);
  const baseLuminance = colors.map(luminance);
  for (let y = bounds.top; y <= bounds.bottom; y++) {
    for (let x = bounds.left; x <= bounds.right; x++) {
      const p = y * width + x;
      const q = p * 4;
      const color = base[p];
      if (bins === 1) {
        labels[p] = color;
        continue;
      }
      const value = 0.299 * data[q] + 0.587 * data[q + 1] + 0.114 * data[q + 2];
      // Диапазон ±64 вокруг цвета палитры делится на несколько интервалов.
      // Разные palette-индексы никогда не схлопываются в один label.
      const shade = clamp(Math.floor(((value - baseLuminance[color] + 64) / 128) * bins), 0, bins - 1);
      labels[p] = color * bins + shade;
    }
  }
  return { labels, colors, bins };
}

function distanceToSegment(point: ContourPoint, a: ContourPoint, b: ContourPoint) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(point[0] - a[0], point[1] - a[1]);
  const t = clamp(((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSq, 0, 1);
  return Math.hypot(point[0] - (a[0] + t * dx), point[1] - (a[1] + t * dy));
}

function simplifyOpenPath(path: ContourPoint[], tolerance: number): ContourPoint[] {
  if (path.length <= 2 || tolerance <= 0) return path;
  const keep = new Uint8Array(path.length);
  keep[0] = 1;
  keep[path.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, path.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!;
    let maxDistance = tolerance;
    let split = -1;
    for (let i = first + 1; i < last; i++) {
      const distance = distanceToSegment(path[i], path[first], path[last]);
      if (distance > maxDistance) {
        maxDistance = distance;
        split = i;
      }
    }
    if (split >= 0) {
      keep[split] = 1;
      stack.push([first, split], [split, last]);
    }
  }
  return path.filter((_, i) => keep[i] === 1);
}

/** Рamer–Douglas–Peucker; замкнутый контур сохраняет свою последнюю сторону. */
export function simplifyContourPath(path: ContourPoint[], tolerance = 1): ContourPoint[] {
  if (path.length <= 2 || tolerance <= 0) return path;
  const first = path[0];
  const last = path[path.length - 1];
  const closed = first[0] === last[0] && first[1] === last[1];
  if (!closed) return simplifyOpenPath(path, tolerance);
  const open = path.slice(0, -1);
  const simplified = simplifyOpenPath(open, tolerance);
  if (simplified.length) simplified.push(simplified[0]);
  return simplified;
}

/**
 * Строит контуры границ цветовых областей. Каждая граница — отрезок сетки,
 * поэтому линии замкнуты и не распадаются на точки, как при пороге Sobel.
 * Затем отрезки объединяются в пути и упрощаются без потери углов.
 */
export function extractContourPaths(
  data: ArrayLike<number>,
  width: number,
  height: number,
  options: ContourOptions = {},
): ContourPoint[][] {
  width = Math.max(1, Math.floor(width));
  height = Math.max(1, Math.floor(height));
  if (width < 2 || height < 2 || data.length < width * height * 4) return [];
  const bounds = pixelBounds(width, height, options.clip);
  if (bounds.right < bounds.left || bounds.bottom < bounds.top) return [];
  const { labels } = regionLabels(data, width, height, options.palette ?? DEFAULT_COLORS, options.detail, bounds);
  const stride = width + 1;
  const segments: Segment[] = [];
  const addSegment = (x1: number, y1: number, x2: number, y2: number) => {
    segments.push({ a: y1 * stride + x1, b: y2 * stride + x2 });
  };

  for (let y = bounds.top; y <= bounds.bottom; y++) {
    for (let x = bounds.left; x <= bounds.right; x++) {
      const p = y * width + x;
      // Не сравниваем пиксели с белым полем contain: только внутренняя
      // область картинки даёт контур, без лишней прямоугольной рамки.
      if (x < bounds.right && labels[p] !== labels[p + 1]) addSegment(x + 1, y, x + 1, y + 1);
      if (y < bounds.bottom && labels[p] !== labels[p + width]) addSegment(x, y + 1, x + 1, y + 1);
    }
  }
  if (!segments.length) return [];

  const adjacency = new Map<number, number[]>();
  const connect = (vertex: number, segment: number) => {
    const list = adjacency.get(vertex);
    if (list) list.push(segment);
    else adjacency.set(vertex, [segment]);
  };
  segments.forEach((segment, i) => {
    connect(segment.a, i);
    connect(segment.b, i);
  });
  const used = new Uint8Array(segments.length);
  const pointAt = (vertex: number): ContourPoint => [vertex % stride, Math.floor(vertex / stride)];
  const paths: ContourPoint[][] = [];

  const trace = (start: number) => {
    let current = start;
    let previous = -1;
    const points: ContourPoint[] = [pointAt(start)];
    while (true) {
      const candidates = (adjacency.get(current) ?? []).filter((id) => !used[id]);
      if (!candidates.length) break;
      let selected = candidates[0];
      if (previous >= 0 && candidates.length > 1) {
        const x = current % stride;
        const y = Math.floor(current / stride);
        const oldX = previous % stride;
        const oldY = Math.floor(previous / stride);
        const dx = x - oldX;
        const dy = y - oldY;
        let bestScore = -Infinity;
        for (const id of candidates) {
          const segment = segments[id];
          const next = segment.a === current ? segment.b : segment.a;
          const nx = next % stride;
          const ny = Math.floor(next / stride);
          const score = dx * (nx - x) + dy * (ny - y);
          if (score > bestScore) {
            bestScore = score;
            selected = id;
          }
        }
      }
      used[selected] = 1;
      const segment = segments[selected];
      const next = segment.a === current ? segment.b : segment.a;
      points.push(pointAt(next));
      previous = current;
      current = next;
    }
    if (points.length > 1) paths.push(points);
  };

  // Сначала концы и развилки, затем оставшиеся замкнутые области.
  for (const [vertex, list] of adjacency) {
    if (list.length !== 2) trace(vertex);
  }
  for (const vertex of adjacency.keys()) trace(vertex);
  return paths;
}

/**
 * Превращает контурные пути в обычные drag-строки приложения. Каждый отрезок
 * имеет ненулевую длину и общий конец с соседним, поэтому round-cap кисти
 * склеивает линию, а не оставляет отдельные точки.
 */
export function contourPathsToStrokes(
  paths: ContourPoint[][],
  pixelWidth: number,
  pixelHeight: number,
  options: ContourStrokeOptions,
): ContourStrokeResult {
  const strokes: Stroke[] = [];
  const maxStrokes = Number.isFinite(options.maxStrokes) ? Math.max(1, Math.floor(options.maxStrokes!)) : 20_000;
  const tolerance = Number.isFinite(options.simplifyTolerance) ? Math.max(0.1, options.simplifyTolerance!) : 1;
  const pw = Math.max(1, pixelWidth);
  const ph = Math.max(1, pixelHeight);
  const scaleX = options.canvasWidth / pw;
  const scaleY = options.canvasHeight / ph;
  let totalLength = 0;
  let truncated = false;

  for (const rawPath of paths) {
    const simplified = simplifyContourPath(rawPath, tolerance);
    const path: ContourPoint[] = [];
    for (const point of simplified) {
      const previous = path[path.length - 1];
      if (!previous || previous[0] !== point[0] || previous[1] !== point[1]) path.push(point);
    }
    if (path.length < 2) continue;
    let length = 0;
    for (let i = 1; i < path.length; i++) {
      length += Math.hypot((path[i][0] - path[i - 1][0]) * scaleX, (path[i][1] - path[i - 1][1]) * scaleY);
    }
    if (length < 0.25) continue;
    if (strokes.length >= maxStrokes) {
      truncated = true;
      break;
    }
    const normalized = path.map(([x, y]): [number, number] => [
      clamp(x / pw, 0, 1),
      clamp(y / ph, 0, 1),
    ]);
    const first = normalized[0];
    const last = normalized[normalized.length - 1];
    // Начало и конец дублируют path только для совместимости со старыми
    // данными; Windows-скрипт использует path и ведёт по нему непрерывно.
    strokes.push([first[0], first[1], last[0], last[1], options.colorIndex, options.brushIndex ?? 0, normalized]);
    totalLength += length;
  }
  return { strokes, totalLength, pathCount: strokes.length, truncated };
}
