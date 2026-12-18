export type Rect = { x: number; y: number; w: number; h: number };

export type ViewMode = "original" | "contour" | "palette";
export type FitMode = "contain" | "fill" | "stretch";
export type Speed = "safe" | "normal" | "fast";

/** Все координаты калибровки — в ФИЗИЧЕСКИХ пикселях экрана Windows. */
export interface Calibration {
  canvas: { left: number; top: number; width: number; height: number };
  palette: { left: number; top: number; dx: number; dy: number; cols: number; rows: number };
  brush: { enabled: boolean; y: number; xs: number[] };
  colors: string[];
  locked: { canvas: boolean; palette: boolean };
  source: "default" | "screen" | "manual";
  syncedAt: number;
}

export interface Settings {
  calibration: Calibration;
  opacity: number;
  view: ViewMode;
  fit: FitMode;
  visible: boolean;
  alwaysOnTop: boolean;
  showMarkers: boolean;
  step: number;
  brushIndex: number;
  skipWhite: boolean;
  speed: Speed;
  countdown: number;
  autoSync: boolean;
}

export interface DisplayInfo {
  scale: number;
  sizePx: { width: number; height: number };
  platform: string;
}

export interface Markers {
  rects: { rect: Rect; label?: string; color?: string }[];
  points: { x: number; y: number; label: string; color?: string }[];
}

export interface OverlayPayload {
  src?: string;
  visible?: boolean;
  rect?: Rect | null;
  opacity?: number;
  editing?: boolean;
  markers?: Markers | null;
}

/**
 * [x1, y1, x2, y2, colorIndex, brushIndex?, path?].
 * Координаты нормализованы 0..1 внутри холста. Шестой элемент — необязательный
 * номер кнопки кисти (0 — самая тонкая); он нужен для мелких деталей.
 * Седьмой элемент — необязательный непрерывный путь для контура. Он позволяет
 * вести мышь по всей линии одним drag, без round-cap на каждом коротком отрезке.
 */
export type StrokePath = [number, number][];
export type Stroke = [number, number, number, number, number, number?, StrokePath?];

export interface DrawPayload {
  mode: "draw" | "tour";
  strokes: Stroke[];
  coords: {
    left: number;
    top: number;
    width: number;
    height: number;
    paletteLeft: number;
    paletteTop: number;
    paletteDx: number;
    paletteDy: number;
    paletteCols: number;
    paletteRows: number;
    brushEnabled: boolean;
    brushIndex: number;
    brushX: number;
    brushY: number;
    brushXs: number[];
  };
  delay: number;
  stepPx: number;
  stepSleep: number;
  countdown: number;
}

export interface AutoProgress {
  state: "idle" | "countdown" | "running" | "paused" | "done" | "stopped" | "error";
  done: number;
  total: number;
  message?: string;
}
