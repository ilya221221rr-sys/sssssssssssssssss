import { useCallback, useEffect, useRef, useState } from "react";
import type { Calibration, FitMode, Settings } from "../types";
import { DEFAULT_CAL, DEFAULT_COLORS, LEGACY_DEFAULT_COLORS, normalizeColors } from "./palette";

const KEY = "gartic-assistant.v2";

export const DEFAULT_SETTINGS: Settings = {
  calibration: DEFAULT_CAL,
  opacity: 0.6,
  view: "original",
  fit: "contain",
  visible: true,
  alwaysOnTop: true,
  showMarkers: false,
  step: 6,
  brushIndex: 1,
  skipWhite: true,
  // По умолчанию выбираем надёжный режим: быстрые режимы полезны только
  // после проверки калибровки на конкретном Gartic Phone.
  speed: "safe",
  countdown: 3,
  autoSync: true,
};

function clamp(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, n));
}

export function freshCalibration(saved?: Partial<Calibration>): Calibration {
  const canvas = { ...DEFAULT_CAL.canvas, ...(saved?.canvas ?? {}) };
  const palette = { ...DEFAULT_CAL.palette, ...(saved?.palette ?? {}) };
  const brush = { ...DEFAULT_CAL.brush, ...(saved?.brush ?? {}) };
  const xs = Array.isArray(brush.xs) && brush.xs.length ? brush.xs.map((x) => (Number.isFinite(x) ? x : 0)) : [...DEFAULT_CAL.brush.xs];
  const cols = Math.round(clamp(palette.cols, 3, 1, 8));
  const rows = Math.round(clamp(palette.rows, 6, 1, 14));
  const colorCount = Math.max(1, cols * rows);
  const savedColors = Array.isArray(saved?.colors) ? saved.colors : DEFAULT_COLORS;
  // Первая версия сохраняла неверную стандартную палитру. Мигрируем только
  // точное ее совпадение: ручные цвета и уже откалиброванная палитра не трогаем.
  const hasLegacyColors = savedColors.length === LEGACY_DEFAULT_COLORS.length &&
    savedColors.every((c, i) => typeof c === "string" && c.toLowerCase() === LEGACY_DEFAULT_COLORS[i]);
  const colors = hasLegacyColors ? DEFAULT_COLORS : savedColors;
  return {
    canvas: {
      left: Number.isFinite(canvas.left) ? canvas.left : DEFAULT_CAL.canvas.left,
      top: Number.isFinite(canvas.top) ? canvas.top : DEFAULT_CAL.canvas.top,
      width: clamp(canvas.width, DEFAULT_CAL.canvas.width, 1, 100_000),
      height: clamp(canvas.height, DEFAULT_CAL.canvas.height, 1, 100_000),
    },
    palette: {
      left: Number.isFinite(palette.left) ? palette.left : DEFAULT_CAL.palette.left,
      top: Number.isFinite(palette.top) ? palette.top : DEFAULT_CAL.palette.top,
      dx: clamp(palette.dx, DEFAULT_CAL.palette.dx, 0.1, 10_000),
      dy: clamp(palette.dy, DEFAULT_CAL.palette.dy, 0.1, 10_000),
      cols,
      rows,
    },
    brush: { enabled: !!brush.enabled, y: Number.isFinite(brush.y) ? brush.y : DEFAULT_CAL.brush.y, xs },
    colors: normalizeColors(colors, colorCount),
    locked: { canvas: !!saved?.locked?.canvas, palette: !!saved?.locked?.palette },
    source: saved?.source === "screen" ? "screen" : saved?.source === "manual" ? "manual" : "default",
    syncedAt: Number.isFinite(saved?.syncedAt) ? Number(saved?.syncedAt) : 0,
  };
}

export function freshSettings(): Settings {
  return {
    ...DEFAULT_SETTINGS,
    calibration: freshCalibration(),
    opacity: DEFAULT_SETTINGS.opacity,
    step: DEFAULT_SETTINGS.step,
    brushIndex: DEFAULT_SETTINGS.brushIndex,
  };
}

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return freshSettings();
    const parsed = JSON.parse(raw) as Partial<Settings> | null;
    if (!parsed || typeof parsed !== "object") return freshSettings();
    const calibration = freshCalibration(parsed.calibration);
    const views = ["original", "contour", "palette"];
    const fits = ["contain", "fill", "stretch"];
    const speeds = ["safe", "normal", "fast"];
    return {
      ...freshSettings(),
      ...parsed,
      calibration,
      opacity: clamp(parsed.opacity, DEFAULT_SETTINGS.opacity, 0.05, 1),
      view: views.includes(parsed.view ?? "") ? (parsed.view as Settings["view"]) : DEFAULT_SETTINGS.view,
      fit: fits.includes(parsed.fit ?? "") ? (parsed.fit as FitMode) : DEFAULT_SETTINGS.fit,
      visible: typeof parsed.visible === "boolean" ? parsed.visible : DEFAULT_SETTINGS.visible,
      alwaysOnTop: typeof parsed.alwaysOnTop === "boolean" ? parsed.alwaysOnTop : DEFAULT_SETTINGS.alwaysOnTop,
      showMarkers: typeof parsed.showMarkers === "boolean" ? parsed.showMarkers : DEFAULT_SETTINGS.showMarkers,
      step: clamp(parsed.step, DEFAULT_SETTINGS.step, 3, 24),
      brushIndex: Math.round(clamp(parsed.brushIndex, DEFAULT_SETTINGS.brushIndex, 0, 4)),
      skipWhite: typeof parsed.skipWhite === "boolean" ? parsed.skipWhite : DEFAULT_SETTINGS.skipWhite,
      speed: speeds.includes(parsed.speed ?? "") ? (parsed.speed as Settings["speed"]) : DEFAULT_SETTINGS.speed,
      countdown: Math.round(clamp(parsed.countdown, DEFAULT_SETTINGS.countdown, 1, 10)),
      autoSync: typeof parsed.autoSync === "boolean" ? parsed.autoSync : DEFAULT_SETTINGS.autoSync,
    };
  } catch {
    return freshSettings();
  }
}

/** Настройки сохраняются в localStorage и всегда доступны через ref (без «устаревших» замыканий). */
export function useSettings() {
  const [settings, setSettings] = useState<Settings>(load);
  const ref = useRef(settings);
  ref.current = settings;

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {
      /* ignore */
    }
  }, [settings]);

  const update = useCallback((p: Partial<Settings>) => {
    setSettings((s) => {
      const n = { ...s, ...p };
      ref.current = n;
      return n;
    });
  }, []);

  return { settings, update, ref };
}
