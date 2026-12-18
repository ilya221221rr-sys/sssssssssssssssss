import { useRef, useState } from "react";
import type { Calibration, DisplayInfo, Rect } from "../types";
import { electron } from "../lib/bridge";
import { applyPoint, type PointKey } from "../lib/detect";
import { normalizeColors } from "../lib/palette";
import { freshCalibration } from "../lib/settings";
import { Btn, Card, NumField, Toggle } from "./ui";

const STEPS: { key: PointKey; label: string; hint: string }[] = [
  { key: "canvasTL", label: "Холст — левый верхний угол", hint: "белое поле для рисования" },
  { key: "canvasBR", label: "Холст — правый нижний угол", hint: "противоположный угол поля" },
  { key: "palFirst", label: "Палитра — ПЕРВЫЙ цвет", hint: "центр верхней левой ячейки" },
  { key: "palLast", label: "Палитра — ПОСЛЕДНИЙ цвет", hint: "центр нижней правой ячейки" },
  { key: "brushFirst", label: "Кисть — самая тонкая", hint: "первая кнопка размера" },
  { key: "brushLast", label: "Кисть — самая толстая", hint: "последняя кнопка размера" },
];

interface Props {
  cal: Calibration;
  setCal: (c: Calibration) => void;
  info: DisplayInfo;
  stencil: Rect | null;
  syncing: boolean;
  onSync: () => void;
  notes: string[];
  showMarkers: boolean;
  setShowMarkers: (v: boolean) => void;
  autoSync: boolean;
  setAutoSync: (v: boolean) => void;
  onTour: () => void;
  busyDraw: boolean;
}

export default function LayoutTab(p: Props) {
  const api = electron();
  const { cal, info } = p;
  const [capturing, setCapturing] = useState<PointKey | null>(null);
  const [captureError, setCaptureError] = useState("");
  const [count, setCount] = useState(0);
  const calRef = useRef(cal);
  calRef.current = cal;
  const abort = useRef(false);

  const setCanvas = (k: keyof Calibration["canvas"], v: number) =>
    p.setCal({ ...cal, canvas: { ...cal.canvas, [k]: v }, locked: { ...cal.locked, canvas: true }, source: "manual", syncedAt: Date.now() });
  const setPalette = (k: keyof Calibration["palette"], v: number) => {
    const palette = { ...cal.palette, [k]: v };
    const colors = k === "cols" || k === "rows" ? normalizeColors(cal.colors, Math.max(1, palette.cols * palette.rows)) : cal.colors;
    p.setCal({ ...cal, palette, colors, locked: { ...cal.locked, palette: true }, source: "manual", syncedAt: Date.now() });
  };

  const captureOne = async (key: PointKey, seconds = 3, resetAbort = true) => {
    if (!api) return false;
    if (resetAbort) abort.current = false;
    if (abort.current) return false;
    setCaptureError("");
    setCapturing(key);
    let left = seconds;
    setCount(left);
    const timer = setInterval(() => setCount(--left), 1000);
    try {
      const pt = await api.captureCursor(seconds * 1000);
      if (abort.current) return false;
      const next = applyPoint(calRef.current, key, pt);
      calRef.current = next;
      p.setCal(next);
      return true;
    } catch (e) {
      setCaptureError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      clearInterval(timer);
      setCapturing(null);
    }
  };

  const captureAll = async () => {
    abort.current = false;
    for (const s of STEPS) {
      if (abort.current) break;
      const ok = await captureOne(s.key, 4, false);
      if (!ok) break;
    }
  };

  const sx = info.sizePx.width;
  const sy = info.sizePx.height;
  const fs = Math.max(10, sx / 70);

  return (
    <div className="space-y-3">
      <Card
        title="Автоопределение"
        right={
          <span className="text-[10px] text-slate-500">
            {cal.syncedAt ? `${cal.source === "screen" ? "с экрана" : cal.source === "manual" ? "вручную" : ""} · ${new Date(cal.syncedAt).toLocaleTimeString()}` : "не синхронизировано"}
          </span>
        }
      >
        <p className="mb-2 text-xs leading-snug text-slate-400">
          Откройте Gartic Phone на экране рисования и нажмите кнопку — программа сделает снимок экрана, найдёт холст и ячейки палитры и прочитает их реальные цвета.
        </p>
        <Btn variant="primary" className="w-full" disabled={!api || p.syncing || p.busyDraw} onClick={p.onSync}>
          {p.syncing ? "⏳ Анализирую экран…" : "🔍 Определить кнопки по экрану"}
        </Btn>
        {!api && <p className="mt-2 text-xs text-amber-400">Доступно только в приложении (Electron). В браузере можно править значения вручную.</p>}
        {p.notes.length > 0 && (
          <ul className="mt-2 space-y-0.5 rounded-lg bg-black/30 p-2 text-[11px] text-slate-300">
            {p.notes.map((n, i) => (
              <li key={i}>• {n}</li>
            ))}
          </ul>
        )}
        <div className="mt-2 border-t border-white/10 pt-2">
          <Toggle
            checked={p.autoSync}
            onChange={p.setAutoSync}
            label="Сверять с экраном перед рисованием"
            hint="Раскладка обновится сама, если окно/масштаб поменялись. Точки, показанные мышью, не перезаписываются."
          />
        </div>
      </Card>

      <Card title="Карта экрана" right={<Toggle checked={p.showMarkers} onChange={p.setShowMarkers} label="метки на экране" />}>
        <svg viewBox={`0 0 ${sx} ${sy}`} className="w-full rounded-lg border border-white/10 bg-[#12121f]">
          {p.stencil && (
            <rect x={p.stencil.x * info.scale} y={p.stencil.y * info.scale} width={p.stencil.w * info.scale} height={p.stencil.h * info.scale} fill="#a78bfa33" stroke="#a78bfa" strokeWidth={sx / 400} />
          )}
          <rect x={cal.canvas.left} y={cal.canvas.top} width={cal.canvas.width} height={cal.canvas.height} fill="#ffffff18" stroke="#22d3ee" strokeWidth={sx / 300} strokeDasharray={`${sx / 100} ${sx / 160}`} />
          <text x={cal.canvas.left + fs / 2} y={cal.canvas.top + fs * 1.3} fontSize={fs} fill="#22d3ee">
            холст
          </text>
          {Array.from({ length: cal.palette.cols * cal.palette.rows }, (_, i) => {
            const c = i % cal.palette.cols;
            const r = Math.floor(i / cal.palette.cols);
            return (
              <circle
                key={i}
                cx={cal.palette.left + c * cal.palette.dx}
                cy={cal.palette.top + r * cal.palette.dy}
                r={Math.max(4, Math.min(Math.abs(cal.palette.dx), Math.abs(cal.palette.dy)) * 0.36)}
                fill={cal.colors[i]}
                stroke="#fff"
                strokeWidth={sx / 500}
              />
            );
          })}
          {cal.brush.xs.map((x, i) => (
            <g key={i} opacity={cal.brush.enabled ? 1 : 0.35}>
              <circle cx={x} cy={cal.brush.y} r={fs * 0.9} fill="#0b0b14" stroke="#f59e0b" strokeWidth={sx / 400} />
              <text x={x} y={cal.brush.y + fs * 0.35} fontSize={fs} fill="#f59e0b" textAnchor="middle">
                {i + 1}
              </text>
            </g>
          ))}
        </svg>
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-slate-500">
          <span className="text-cyan-400">▭ холст</span>
          <span>● палитра</span>
          <span className="text-amber-400">① кисти{!cal.brush.enabled && " (не заданы — кисть не меняется)"}</span>
          <span className="text-violet-400">▭ трафарет</span>
        </div>
      </Card>

      <Card
        title="Показать кнопки мышью"
        right={
          <Btn small variant="success" disabled={!api || !!capturing || p.busyDraw} onClick={captureAll}>
            ▶ Все по очереди
          </Btn>
        }
      >
        <p className="mb-2 text-xs text-slate-400">
          Нажмите «Указать», в течение 3 секунд наведите курсор на нужное место в Gartic Phone — точка запомнится.
        </p>
        {captureError && <p className="mb-2 rounded-lg bg-rose-500/10 p-2 text-xs text-rose-300">{captureError}</p>}
        <div className="space-y-1.5">
          {STEPS.map((s, i) => (
            <div key={s.key} className="flex items-center gap-2 rounded-lg bg-black/25 px-2 py-1.5">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/10 text-[10px] font-bold">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs text-slate-200">{s.label}</div>
                <div className="truncate text-[10px] text-slate-500">{s.hint}</div>
              </div>
              <Btn small variant={capturing === s.key ? "warn" : "ghost"} disabled={!api || (!!capturing && capturing !== s.key) || p.busyDraw} onClick={() => (capturing ? (abort.current = true) : captureOne(s.key))}>
                {capturing === s.key ? `… ${Math.max(count, 0)}` : "Указать"}
              </Btn>
            </div>
          ))}
        </div>
        <div className="mt-2 flex gap-2">
          <Btn small className="flex-1" disabled={!api || p.busyDraw} onClick={p.onTour}>
            🖱️ Тест: обойти мышью
          </Btn>
          <Btn
            small
            onClick={() => p.setCal(freshCalibration())}
            title="Сбросить на значения по умолчанию"
          >
            ↺ Сброс
          </Btn>
        </div>
      </Card>

      <Card title="Значения (физические пиксели)">
        <div className="mb-2 text-[11px] font-semibold text-cyan-400">Холст</div>
        <div className="grid grid-cols-4 gap-2">
          <NumField label="Left" value={cal.canvas.left} onChange={(v) => setCanvas("left", v)} />
          <NumField label="Top" value={cal.canvas.top} onChange={(v) => setCanvas("top", v)} />
          <NumField label="Ширина" value={cal.canvas.width} onChange={(v) => setCanvas("width", Math.max(50, v))} />
          <NumField label="Высота" value={cal.canvas.height} onChange={(v) => setCanvas("height", Math.max(50, v))} />
        </div>
        <div className="mb-2 mt-3 text-[11px] font-semibold text-slate-300">Палитра (центр 1-й ячейки и шаг)</div>
        <div className="grid grid-cols-4 gap-2">
          <NumField label="Left" value={cal.palette.left} onChange={(v) => setPalette("left", v)} />
          <NumField label="Top" value={cal.palette.top} onChange={(v) => setPalette("top", v)} />
          <NumField label="Шаг X" value={cal.palette.dx} onChange={(v) => setPalette("dx", v)} step={0.5} />
          <NumField label="Шаг Y" value={cal.palette.dy} onChange={(v) => setPalette("dy", v)} step={0.5} />
          <NumField label="Колонок" value={cal.palette.cols} onChange={(v) => setPalette("cols", Math.max(1, Math.min(8, Math.round(v))))} />
          <NumField label="Рядов" value={cal.palette.rows} onChange={(v) => setPalette("rows", Math.max(1, Math.min(14, Math.round(v))))} />
        </div>
        <div className="mb-2 mt-3 flex items-center justify-between">
          <span className="text-[11px] font-semibold text-amber-400">Кисти</span>
          <Toggle checked={cal.brush.enabled} onChange={(v) => p.setCal({ ...cal, brush: { ...cal.brush, enabled: v } })} label="переключать" />
        </div>
        <div className="grid grid-cols-6 gap-2">
          <NumField label="Y" value={cal.brush.y} onChange={(v) => p.setCal({ ...cal, brush: { ...cal.brush, y: v } })} />
          {cal.brush.xs.map((x, i) => (
            <NumField
              key={i}
              label={`X${i + 1}`}
              value={x}
              onChange={(v) => {
                const xs = [...cal.brush.xs];
                xs[i] = v;
                p.setCal({ ...cal, brush: { ...cal.brush, xs } });
              }}
            />
          ))}
        </div>
        <div className="mt-3 flex gap-4">
          <Toggle checked={cal.locked.canvas} onChange={(v) => p.setCal({ ...cal, locked: { ...cal.locked, canvas: v } })} label="Закрепить холст" />
          <Toggle checked={cal.locked.palette} onChange={(v) => p.setCal({ ...cal, locked: { ...cal.locked, palette: v } })} label="Закрепить палитру" />
        </div>
      </Card>

      <Card title={`Цвета палитры (${cal.palette.cols * cal.palette.rows})`}>
        <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${Math.max(1, cal.palette.cols)}, minmax(0, 1fr))` }}>
          {cal.colors.slice(0, cal.palette.cols * cal.palette.rows).map((c, i) => (
            <label key={i} className="flex items-center gap-1.5 rounded-md bg-black/25 p-1 text-[10px] text-slate-400">
              <input
                type="color"
                value={c}
                onChange={(e) => {
                  const colors = [...cal.colors];
                  colors[i] = e.target.value;
                  p.setCal({ ...cal, colors });
                }}
                className="h-6 w-6 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
              />
              <span className="font-mono">
                {i + 1}. {c}
              </span>
            </label>
          ))}
        </div>
      </Card>
    </div>
  );
}
