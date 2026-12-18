import { useEffect, useRef } from "react";
import type { AutoProgress, Calibration, Settings, Speed } from "../types";
import { estimateSeconds, formatDuration, paintPreview, type BuildResult } from "../lib/image";
import { Btn, Card, Kbd, Seg, Slider, Toggle } from "./ui";

export const SPEEDS: Record<Speed, { stepPx: number; stepSleep: number; delay: number; label: string }> = {
  safe: { stepPx: 4, stepSleep: 3, delay: 35, label: "Надёжно" },
  normal: { stepPx: 7, stepSleep: 2, delay: 18, label: "Обычно" },
  fast: { stepPx: 12, stepSleep: 1, delay: 8, label: "Быстро" },
};

interface Props {
  settings: Settings;
  update: (p: Partial<Settings>) => void;
  cal: Calibration;
  built: BuildResult | null;
  hasImage: boolean;
  progress: AutoProgress;
  isElectron: boolean;
  onStart: () => void;
  onPause: () => void;
  onStop: () => void;
}

export default function DrawTab(p: Props) {
  const { settings: s, update, cal, built, progress } = p;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const active = progress.state === "running" || progress.state === "paused" || progress.state === "countdown";
  const sp = SPEEDS[s.speed];

  const pw = 520;
  const ph = Math.max(60, Math.round((pw * cal.canvas.height) / Math.max(1, cal.canvas.width)));

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    if (!built) {
      const ctx = c.getContext("2d");
      ctx?.clearRect(0, 0, c.width, c.height);
      return;
    }
    // Во время отсчёта показываем полный результат, а не пустой холст.
    const showAll = !active || progress.state === "countdown" || progress.state === "error";
    paintPreview(c, built.strokes, cal.colors, cal, s.step, showAll ? built.strokes.length : progress.done, s.brushIndex);
  }, [built, cal, s.step, s.brushIndex, progress.done, progress.state, active]);

  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  const stateText: Record<AutoProgress["state"], string> = {
    idle: "Готово к запуску",
    countdown: "Обратный отсчёт… переключитесь на Chrome",
    running: "Рисую…",
    paused: "Пауза",
    done: s.view === "contour" ? "Контур готов — теперь закрасьте его сами" : "Готово! Проверьте рисунок и нажмите «Готово» в игре",
    stopped: "Остановлено",
    error: "Ошибка",
  };

  return (
    <div className="space-y-3">
      <Card title="Предпросмотр рисунка" right={built && <span className="text-[10px] text-slate-500">{built.strokes.length.toLocaleString("ru")} штрихов</span>}>
        {!p.hasImage ? (
          <p className="py-6 text-center text-sm text-slate-500">Сначала загрузите изображение во вкладке «Трафарет».</p>
        ) : (
          <>
            <canvas ref={canvasRef} width={pw} height={ph} className="w-full rounded-lg border border-white/10 bg-white" />
            {built && (
              <div className="mt-2 grid grid-cols-3 gap-2 text-center text-[11px]">
                <div className="rounded-lg bg-black/30 p-1.5">
                  <div className="text-sm font-semibold text-slate-100">{built.strokes.length.toLocaleString("ru")}</div>
                  <div className="text-slate-500">штрихов</div>
                </div>
                <div className="rounded-lg bg-black/30 p-1.5">
                  <div className="text-sm font-semibold text-slate-100">{built.perColor.filter((n) => n > 0).length}</div>
                  <div className="text-slate-500">цветов</div>
                </div>
                <div className="rounded-lg bg-black/30 p-1.5">
                  <div className="text-sm font-semibold text-slate-100">
                    ~{formatDuration(estimateSeconds(built, { delay: sp.delay, stepPx: sp.stepPx, stepSleep: sp.stepSleep, countdown: s.countdown }))}
                  </div>
                  <div className="text-slate-500">времени</div>
                </div>
              </div>
            )}
          </>
        )}
      </Card>

      <Card title="Настройки рисования">
        <div className="space-y-3">
          <Toggle
            checked={s.view === "contour"}
            onChange={(v) => update({ view: v ? "contour" : "original" })}
            label="Только контур — для раскраски"
            hint="Тёмные линии без заливки, с мелкими деталями исходника. Цвета добавите сами после рисования."
          />
          {s.view === "contour" ? (
            <p className="rounded-lg bg-black/20 p-2 text-[11px] leading-snug text-slate-400">
              Контур строится по исходному изображению, а не по крупной сетке заливки. Белый фон и заливка не рисуются; используется самая тонкая кисть.
            </p>
          ) : (
            <>
              <Slider
                label="Размер сетки (≈ толщина кисти, px экрана)"
                value={s.step}
                min={3}
                max={24}
                onChange={(v) => update({ step: v })}
                format={(v) => `${v} px`}
              />
              <p className="-mt-1 text-[11px] text-slate-500">Сетка автоматически чуть мельче кисти, чтобы ряды перекрывались. Для логотипов с большим фоном режим деталей включается сам; меньше — детальнее, но дольше.</p>
            </>
          )}
          {s.view === "contour" ? (
            <div className="rounded-lg bg-black/20 p-2">
              <div className="mb-1 text-xs text-slate-400">Кисть для контура</div>
              <p className="text-[11px] leading-snug text-slate-400">Автоматически используется самая тонкая доступная кисть (первая кнопка).</p>
              {!cal.brush.enabled && <p className="mt-1 text-[11px] text-amber-400">Включите «переключать» и укажите кнопки кистей во вкладке «Кнопки», иначе толщина зависит от текущей кисти в игре.</p>}
            </div>
          ) : (
            <div>
              <div className="mb-1 text-xs text-slate-400">Кисть для длинных штрихов</div>
              <Seg
                value={String(s.brushIndex)}
                onChange={(v) => update({ brushIndex: parseInt(v) })}
                options={[0, 1, 2, 3, 4].map((i) => ({ value: String(i), label: String(i + 1) }))}
              />
              {cal.brush.enabled && cal.brush.xs.length > 1
                ? <p className="mt-1 text-[11px] text-slate-500">Мелкие детали автоматически рисуются самой тонкой доступной кистью, без «тычков» толстой кистью.</p>
                : <p className="mt-1 text-[11px] text-amber-400">Для тонких деталей включите «переключать» и укажите кнопки кистей во вкладке «Кнопки».</p>}
            </div>
          )}
          <div>
            <div className="mb-1 text-xs text-slate-400">Скорость</div>
            <Seg<Speed>
              value={s.speed}
              onChange={(v) => update({ speed: v })}
              options={(Object.keys(SPEEDS) as Speed[]).map((k) => ({ value: k, label: SPEEDS[k].label }))}
            />
          </div>
          <Slider label="Задержка перед стартом" value={s.countdown} min={1} max={10} onChange={(v) => update({ countdown: v })} format={(v) => `${v} с`} />
          {s.view !== "contour" && <Toggle checked={s.skipWhite} onChange={(v) => update({ skipWhite: v })} label="Не рисовать белый фон" hint="Белые детали внутри рисунка сохраняются" />}
        </div>
      </Card>

      <Card title="Запуск">
        <div className="mb-2 flex items-center justify-between text-xs">
          <span className={progress.state === "error" ? "text-rose-400" : "text-slate-300"}>{stateText[progress.state]}</span>
          <span className="font-mono text-slate-400">
            {progress.done}/{progress.total} · {pct}%
          </span>
        </div>
        <div className="mb-3 h-2 overflow-hidden rounded-full bg-black/40">
          <div className="h-full rounded-full bg-gradient-to-r from-violet-500 to-fuchsia-500 transition-all" style={{ width: `${pct}%` }} />
        </div>
        {progress.message && <p className="mb-2 rounded-lg bg-rose-500/10 p-2 text-xs text-rose-300">{progress.message}</p>}
        <div className="grid grid-cols-3 gap-2">
          <Btn variant="success" disabled={!p.hasImage || active} onClick={p.onStart} className="col-span-3 py-2.5 text-base">
            {s.view === "contour" ? "🖌️ Нарисовать только контур" : "🖌️ Начать рисование"}
          </Btn>
          <Btn variant="warn" disabled={!active} onClick={p.onPause} className="col-span-2">
            {progress.state === "paused" ? "▶ Продолжить" : "⏸ Пауза"} <Kbd>Alt+P</Kbd>
          </Btn>
          <Btn variant="danger" disabled={!active} onClick={p.onStop}>
            ⏹ Стоп <Kbd>Alt+S</Kbd>
          </Btn>
        </div>
        <ul className="mt-3 space-y-1 text-[11px] leading-snug text-slate-500">
          <li>• Откройте Gartic Phone в Chrome на экране рисования и не двигайте мышь во время работы.</li>
          <li>• <Kbd>Alt+S</Kbd> и <Kbd>Alt+P</Kbd> работают глобально — даже когда окно Chrome в фокусе.</li>
          <li>• Кнопку «Готово» в игре программа не нажимает — отправляете вы.</li>
          {!p.isElectron && <li className="text-amber-400">• Вы в браузере: запуск — это симуляция. Реальная мышь управляется только в приложении под Windows.</li>}
        </ul>
      </Card>
    </div>
  );
}
