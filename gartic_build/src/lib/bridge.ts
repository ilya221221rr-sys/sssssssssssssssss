import type { AutoProgress, DisplayInfo, DrawPayload, OverlayPayload, Rect } from "../types";

type Unsub = () => void;

export interface ElectronAPI {
  isElectron: true;
  getInfo(): Promise<DisplayInfo>;
  captureCursor(delayMs: number): Promise<{ x: number; y: number }>;
  screenshot(): Promise<string>;
  updateOverlay(p: OverlayPayload): void;
  setEdit(v: boolean): void;
  editDone(): void;
  sendOverlayRect(r: Rect): void;
  onOverlayUpdate(cb: (p: OverlayPayload) => void): Unsub;
  onOverlayRect(cb: (r: Rect) => void): Unsub;
  onHotkey(cb: (name: string) => void): Unsub;
  onEditDone(cb: () => void): Unsub;
  onAutoProgress(cb: (p: AutoProgress) => void): Unsub;
  setAlwaysOnTop(v: boolean): void;
  quit(): void;
  startAutoDraw(payload: DrawPayload): Promise<{ ok: boolean; stopped?: boolean }>;
  pauseAutoDraw(paused: boolean): void;
  stopAutoDraw(): void;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

export const electron = (): ElectronAPI | undefined => window.electronAPI;

export function fallbackInfo(): DisplayInfo {
  const dpr = window.devicePixelRatio || 1;
  return {
    scale: dpr,
    sizePx: { width: Math.round(window.screen.width * dpr), height: Math.round(window.screen.height * dpr) },
    platform: "browser",
  };
}
