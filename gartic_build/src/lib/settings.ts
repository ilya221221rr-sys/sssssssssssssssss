import { useCallback, useEffect, useRef, useState } from "react";
import type { Settings } from "../types";
import { DEFAULT_CAL } from "./palette";

const KEY = "gartic-assistant.v2";

export const DEFAULT_SETTINGS: Settings = {
  calibration: DEFAULT_CAL,
  opacity: 0.6,
  view: "original",
  visible: true,
  alwaysOnTop: true,
  showMarkers: false,
  step: 6,
  brushIndex: 1,
  skipWhite: true,
  speed: "normal",
  countdown: 3,
  autoSync: true,
};

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const s = JSON.parse(raw) as Partial<Settings>;
    const cal = { ...DEFAULT_CAL, ...(s.calibration ?? {}) };
    cal.canvas = { ...DEFAULT_CAL.canvas, ...cal.canvas };
    cal.palette = { ...DEFAULT_CAL.palette, ...cal.palette };
    cal.brush = { ...DEFAULT_CAL.brush, ...cal.brush };
    cal.locked = { ...DEFAULT_CAL.locked, ...cal.locked };
    return { ...DEFAULT_SETTINGS, ...s, calibration: cal };
  } catch {
    return DEFAULT_SETTINGS;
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
