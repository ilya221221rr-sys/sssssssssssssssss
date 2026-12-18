import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import DrawTab, { SPEEDS } from "./components/DrawTab";
import LayoutTab from "./components/LayoutTab";
import StencilTab, { type ImageItem } from "./components/StencilTab";
import { Kbd } from "./components/ui";
import { electron, fallbackInfo } from "./lib/bridge";
import { applyDetection, detectLayout } from "./lib/detect";
import { alignRect, buildStrokes, fileToDataUrl, loadImage, renderView, type BuildResult } from "./lib/image";
import { useSettings } from "./lib/settings";
import type { AutoProgress, Calibration, DisplayInfo, DrawPayload, Markers, Rect, ViewMode } from "./types";
import { cn } from "./utils/cn";

type Tab = "stencil" | "layout" | "draw";
const VIEWS: ViewMode[] = ["original", "contour", "palette"];

export default function Panel() {
  const api = electron();
  const { settings, update, ref } = useSettings();
  const cal = settings.calibration;
  const setCal = useCallback((c: Calibration) => update({ calibration: c }), [update]);

  const [tab, setTab] = useState<Tab>("stencil");
  const [images, setImages] = useState<ImageItem[]>([]);
  const [idx, setIdxRaw] = useState(0);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [viewSrc, setViewSrc] = useState<string | null>(null);
  const [info, setInfo] = useState<DisplayInfo>(fallbackInfo);
  const [manualRect, setManualRect] = useState<Rect | null>(null);
  const [editing, setEditing] = useState(false);
  const [progress, setProgress] = useState<AutoProgress>({ state: "idle", done: 0, total: 0 });
  const [notes, setNotes] = useState<string[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [built, setBuilt] = useState<BuildResult | null>(null);
  const [toast, setToast] = useState("");

  const idc = useRef(0);
  const imagesRef = useRef(images);
  imagesRef.current = images;
  const progressRef = useRef(progress);
  progressRef.current = progress;
  const sim = useRef<{ t?: number; timeout?: number; paused: boolean; run: number }>({ paused: false, run: 0 });
  const drawRun = useRef(0);
  const pauseCountdown = useRef(false);
  const toastTimer = useRef<number>(0);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 3500);
  }, []);

  const setIdx = useCallback((i: number) => {
    setIdxRaw(i);
    setManualRect(null);
  }, []);

  useEffect(() => {
    return () => {
      drawRun.current++;
      window.clearInterval(sim.current.t);
      window.clearTimeout(sim.current.timeout);
      window.clearTimeout(toastTimer.current);
    };
  }, []);

  /* ---------- информация об экране ---------- */
  useEffect(() => {
    api?.getInfo().then(setInfo).catch(() => undefined);
  }, [api]);

  /* ---------- изображения ---------- */
  const addFiles = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files).filter((f) => f.type.startsWith("image/"));
      if (!list.length) return;
      try {
        const items: ImageItem[] = await Promise.all(
          list.map(async (f) => ({ id: ++idc.current, name: f.name || "вставлено", src: await fileToDataUrl(f) })),
        );
        const start = imagesRef.current.length;
        const next = [...imagesRef.current, ...items];
        imagesRef.current = next;
        setImages(next);
        setIdx(start);
      } catch {
        notify("Не удалось прочитать одно из изображений");
      }
    },
    [notify, setIdx],
  );

  const removeImage = (i: number) => {
    const next = imagesRef.current.filter((_, k) => k !== i);
    imagesRef.current = next;
    setImages(next);
    setIdxRaw((old) => {
      if (!next.length) return 0;
      if (i < old) return old - 1;
      return Math.min(old, next.length - 1);
    });
    setManualRect(null);
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length) addFiles(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [addFiles]);

  const current = images[idx];
  useEffect(() => {
    let alive = true;
    if (!current) {
      setImg(null);
      return;
    }
    loadImage(current.src)
      .then((i) => alive && setImg(i))
      .catch(() => notify("Не удалось открыть изображение"));
    return () => {
      alive = false;
    };
  }, [current, notify]);

  const colorsKey = settings.view === "palette" || settings.view === "contour" ? cal.colors.join() : "";
  useEffect(() => {
    if (!img) {
      setViewSrc(null);
      return;
    }
    try {
      setViewSrc(renderView(
        img,
        settings.view,
        ref.current.calibration.colors,
        900,
        settings.fit,
        cal.canvas.width / Math.max(1, cal.canvas.height),
      ));
    } catch {
      setViewSrc(null);
      notify("Не удалось подготовить трафарет");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [img, settings.view, settings.fit, cal.canvas.width, cal.canvas.height, colorsKey, notify]);

  /* ---------- положение трафарета ---------- */
  const aligned = useMemo(
    () => (img ? alignRect(cal.canvas, info.scale, img.naturalWidth / img.naturalHeight, settings.fit) : null),
    [img, cal.canvas, info.scale, settings.fit],
  );
  const rect = manualRect ?? aligned;

  /* ---------- штрихи для предпросмотра ---------- */
  useEffect(() => {
    if (!img) {
      setBuilt(null);
      return;
    }
    setBuilt(null);
    const t = window.setTimeout(() => {
      try {
        setBuilt(buildStrokes(img, cal, {
          step: settings.step,
          skipWhite: settings.skipWhite,
          fit: settings.fit,
          brushIndex: settings.brushIndex,
          contourOnly: settings.view === "contour",
        }));
      } catch {
        setBuilt(null);
        notify("Не удалось построить штрихи для этой картинки");
      }
    }, 200);
    return () => window.clearTimeout(t);
  }, [img, cal, settings.step, settings.skipWhite, settings.fit, settings.brushIndex, settings.view, notify]);

  /* ---------- синхронизация с оверлеем ---------- */
  useEffect(() => {
    api?.updateOverlay({ src: viewSrc ?? "" });
  }, [api, viewSrc]);

  const markers = useMemo<Markers | null>(() => {
    if (!settings.showMarkers) return null;
    const k = 1 / info.scale;
    const pts: Markers["points"] = [];
    for (let i = 0; i < cal.palette.cols * cal.palette.rows; i++) {
      const c = i % cal.palette.cols;
      const r = Math.floor(i / cal.palette.cols);
      pts.push({ x: (cal.palette.left + c * cal.palette.dx) * k, y: (cal.palette.top + r * cal.palette.dy) * k, label: String(i + 1), color: cal.colors[i] });
    }
    if (cal.brush.enabled) cal.brush.xs.forEach((x, i) => pts.push({ x: x * k, y: cal.brush.y * k, label: `К${i + 1}`, color: "#f59e0b" }));
    return {
      rects: [{ rect: { x: cal.canvas.left * k, y: cal.canvas.top * k, w: cal.canvas.width * k, h: cal.canvas.height * k }, label: "холст", color: "#22d3ee" }],
      points: pts,
    };
  }, [settings.showMarkers, cal, info.scale]);

  useEffect(() => {
    api?.updateOverlay({ visible: settings.visible, rect, opacity: settings.opacity, editing, markers });
  }, [api, settings.visible, rect, settings.opacity, editing, markers]);

  useEffect(() => {
    api?.setAlwaysOnTop(settings.alwaysOnTop);
  }, [api, settings.alwaysOnTop]);

  useEffect(() => {
    if (!api) return;
    const offs = [
      api.onOverlayRect((r) => setManualRect(r)),
      api.onEditDone(() => {
        setEditing(false);
        api.setEdit(false);
      }),
      api.onAutoProgress((p) => {
        if (p.state === "paused" && progressRef.current.state === "countdown") pauseCountdown.current = true;
        if (p.state === "running") pauseCountdown.current = false;
        setProgress((prev) => {
          // Игнорируем запоздавшие события «running» после паузы, остановки
          // или завершения. Иначе они могли отменять пользовательское действие.
          if (p.state === "running" && (prev.state === "paused" || prev.state === "stopped" || prev.state === "done")) return prev;
          return p;
        });
      }),
    ];
    return () => offs.forEach((o) => o());
  }, [api]);

  /* ---------- сопоставление кнопок с экраном ---------- */
  const syncLayout = useCallback(
    async (silent = false): Promise<Calibration | null> => {
      if (!api) {
        notify("Автоопределение работает только в приложении");
        return null;
      }
      setSyncing(true);
      try {
        const shot = await api.screenshot();
        const det = await detectLayout(shot);
        const before = ref.current.calibration;
        const res = applyDetection(before, det);
        const canvasReady = !!det.canvas || before.locked.canvas;
        const paletteReady = !!det.palette || before.locked.palette;
        const complete = canvasReady && paletteReady;
        const applyChanges = complete || !silent;
        setNotes([
          ...det.notes,
          res.changed.length && applyChanges
            ? `Обновлено: ${res.changed.join(", ")}`
            : complete
              ? "Калибровка уже актуальна"
              : "Не хватает данных для безопасного запуска — проверьте холст и палитру",
        ]);
        if (res.changed.length && applyChanges) update({ calibration: res.cal });
        if (!silent) {
          notify(
            res.changed.length && applyChanges
              ? complete
                ? "Раскладка синхронизирована с экраном ✓"
                : "Частично обновлено — проверьте оставшиеся элементы"
              : complete
                ? "Калибровка уже актуальна"
                : "Элементы не найдены",
          );
        }
        // При автоподготовке нельзя рисовать на старой палитре, если окно
        // переехало и canvas уже изменился. Возвращаем калибровку только
        // когда оба нужных блока известны или закреплены вручную.
        return complete ? res.cal : null;
      } catch (e) {
        setNotes([`Ошибка: ${e instanceof Error ? e.message : String(e)}`]);
        return null;
      } finally {
        setSyncing(false);
      }
    },
    [api, notify, ref, update],
  );

  /* ---------- рисование ---------- */
  const stopSim = () => {
    window.clearInterval(sim.current.t);
    window.clearTimeout(sim.current.timeout);
    sim.current.t = undefined;
    sim.current.timeout = undefined;
    sim.current.run++;
  };

  const startDraw = async (mode: "draw" | "tour") => {
    if (mode === "tour" && !api) return notify("Обход мышью работает только в приложении");
    if (mode === "draw" && !img) return;
    const run = ++drawRun.current;
    stopSim();
    pauseCountdown.current = false;
    setProgress({ state: "countdown", done: 0, total: 0 });
    let c = ref.current.calibration;
    if (api && mode === "draw" && ref.current.autoSync) {
      const synced = await syncLayout(true);
      if (run !== drawRun.current) return;
      if (!synced) {
        setProgress({
          state: "error",
          done: 0,
          total: 0,
          message: "Автоопределение не нашло холст и палитру. Настройте их во вкладке «Кнопки» или отключите автопроверку.",
        });
        return;
      }
      c = synced;
    }
    const s = ref.current;
    const sp = SPEEDS[s.speed];
    let strokes: DrawPayload["strokes"] = [];
    if (mode === "draw" && img) {
      const contourOnly = s.view === "contour";
      const res = buildStrokes(img, c, {
        step: s.step,
        skipWhite: s.skipWhite,
        fit: s.fit,
        brushIndex: s.brushIndex,
        contourOnly,
      });
      strokes = res.strokes;
      if (run !== drawRun.current) return;
      if (!strokes.length) {
        setProgress({
          state: "error",
          done: 0,
          total: 0,
          message: contourOnly
            ? "Контуры не найдены. Попробуйте другое изображение или уменьшите размер холста."
            : "Нечего рисовать: на картинке нет цветов, кроме белого фона.",
        });
        return;
      }
    }
    const brushX = c.brush.xs[s.brushIndex] ?? c.brush.xs[0];
    if (c.brush.enabled && !Number.isFinite(brushX)) {
      setProgress({ state: "error", done: 0, total: 0, message: "Настройте положение кнопок кистей во вкладке «Кнопки»." });
      return;
    }
    const payload: DrawPayload = {
      mode,
      strokes,
      coords: {
        left: c.canvas.left,
        top: c.canvas.top,
        width: c.canvas.width,
        height: c.canvas.height,
        paletteLeft: c.palette.left,
        paletteTop: c.palette.top,
        paletteDx: c.palette.dx,
        paletteDy: c.palette.dy,
        paletteCols: c.palette.cols,
        paletteRows: c.palette.rows,
        brushEnabled: c.brush.enabled,
        brushIndex: s.brushIndex,
        brushX: brushX ?? c.palette.left,
        brushY: c.brush.y,
        brushXs: c.brush.xs,
      },
      delay: sp.delay,
      stepPx: sp.stepPx,
      stepSleep: sp.stepSleep,
      countdown: s.countdown,
    };
    setProgress({ state: "countdown", done: 0, total: strokes.length });

    if (!api) {
      // Симуляция в браузере. Timeout и interval отменяются и во время
      // обратного отсчёта, иначе «Стоп» не останавливал запущенную симуляцию.
      const total = strokes.length;
      const simRun = sim.current.run;
      let done = 0;
      sim.current.paused = false;
      sim.current.timeout = window.setTimeout(() => {
        if (simRun !== sim.current.run || run !== drawRun.current) return;
        sim.current.t = window.setInterval(() => {
          if (sim.current.paused || simRun !== sim.current.run || run !== drawRun.current) return;
          done = Math.min(total, done + Math.max(1, Math.ceil(total / 160)));
          const finished = done >= total;
          setProgress({ state: finished ? "done" : "running", done, total });
          if (finished) {
            window.clearInterval(sim.current.t);
            sim.current.t = undefined;
          }
        }, 40);
      }, Math.max(0, s.countdown) * 1000);
      return;
    }

    try {
      const r = await api.startAutoDraw(payload);
      if (run !== drawRun.current) return;
      if (mode === "tour") setProgress({ state: "idle", done: 0, total: 0 });
      else setProgress((p) => ({ ...p, state: r.stopped ? "stopped" : "done", done: r.stopped ? p.done : p.total }));
    } catch (e) {
      if (run !== drawRun.current) return;
      setProgress({ state: "error", done: 0, total: 0, message: e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(e) });
    }
  };

  const togglePause = () => {
    const st = progressRef.current.state;
    if (st !== "running" && st !== "paused" && st !== "countdown") return;
    const pause = st !== "paused";
    if (st === "countdown") pauseCountdown.current = true;
    if (st === "running") pauseCountdown.current = false;
    const resumeCountdown = !pause && pauseCountdown.current;
    if (api) api.pauseAutoDraw(pause);
    else sim.current.paused = pause;
    setProgress((p) => ({ ...p, state: pause ? "paused" : resumeCountdown ? "countdown" : "running" }));
    if (!pause) pauseCountdown.current = false;
  };

  const stopDraw = () => {
    const st = progressRef.current.state;
    if (st === "idle" || st === "done" || st === "stopped" || st === "error") return;
    // Отменяем также запуск, который ещё ожидает синхронизацию или строит штрихи.
    drawRun.current++;
    stopSim();
    if (api) api.stopAutoDraw();
    setProgress((p) => ({ ...p, state: "stopped" }));
  };

  /* ---------- горячие клавиши ---------- */
  const toggleEdit = () => {
    if (!api || !viewSrc) return;
    const v = !editing;
    setEditing(v);
    api.setEdit(v);
  };
  const actions: Record<string, () => void> = {
    prev: () => images.length && setIdx((idx - 1 + images.length) % images.length),
    next: () => images.length && setIdx((idx + 1) % images.length),
    view: () => update({ view: VIEWS[(VIEWS.indexOf(settings.view) + 1) % VIEWS.length] }),
    toggle: () => update({ visible: !settings.visible }),
    align: () => setManualRect(null),
    "opacity+": () => update({ opacity: Math.min(1, +(settings.opacity + 0.05).toFixed(2)) }),
    "opacity-": () => update({ opacity: Math.max(0.05, +(settings.opacity - 0.05).toFixed(2)) }),
    pause: togglePause,
    stop: stopDraw,
    edit: toggleEdit,
  };
  const actRef = useRef(actions);
  actRef.current = actions;

  useEffect(() => {
    const off = api?.onHotkey((n) => actRef.current[n]?.());
    const map: Record<string, string> = {
      KeyZ: "prev", KeyX: "next", KeyC: "view", KeyH: "toggle", KeyA: "align",
      ArrowUp: "opacity+", ArrowDown: "opacity-", KeyP: "pause", KeyS: "stop", KeyE: "edit",
    };
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || api) return;
      const n = map[e.code];
      if (n) {
        e.preventDefault();
        actRef.current[n]?.();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      off?.();
      window.removeEventListener("keydown", onKey);
    };
  }, [api]);

  const drawing = progress.state === "running" || progress.state === "paused" || progress.state === "countdown";
  const tabs: { id: Tab; label: string; icon: string }[] = [
    { id: "stencil", label: "Трафарет", icon: "🖼️" },
    { id: "layout", label: "Кнопки", icon: "🎛️" },
    { id: "draw", label: "Рисование", icon: "🖌️" },
  ];

  return (
    <div
      className="flex h-screen flex-col bg-[#0b0b14] text-slate-200"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files.length) {
          addFiles(e.dataTransfer.files);
          setTab("stencil");
        }
      }}
    >
      <header className="border-b border-white/10 bg-gradient-to-r from-violet-900/40 to-fuchsia-900/20 px-4 pb-2 pt-3">
        <div className="flex items-center justify-between">
          <h1 className="text-base font-bold tracking-tight">
            Gartic <span className="text-violet-400">Assistant</span>
          </h1>
          <div className="flex items-center gap-1.5 text-[10px]">
            <span className={cn("rounded-full px-2 py-0.5 font-medium", api ? "bg-emerald-500/20 text-emerald-300" : "bg-amber-500/20 text-amber-300")}>
              {api ? "● приложение" : "● браузер"}
            </span>
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-slate-300">
              {info.sizePx.width}×{info.sizePx.height} · ×{info.scale}
            </span>
          </div>
        </div>
        <nav className="mt-2.5 flex gap-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                "flex-1 rounded-lg px-2 py-1.5 text-xs font-medium transition",
                tab === t.id ? "bg-violet-600 text-white shadow" : "bg-white/5 text-slate-400 hover:bg-white/10 hover:text-slate-200",
              )}
            >
              {t.icon} {t.label}
              {t.id === "draw" && drawing && <span className="ml-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />}
            </button>
          ))}
        </nav>
      </header>

      <main className="flex-1 overflow-y-auto p-3">
        {tab === "stencil" && (
          <StencilTab
            images={images}
            idx={idx}
            setIdx={setIdx}
            addFiles={addFiles}
            removeImage={removeImage}
            settings={settings}
            update={update}
            viewSrc={viewSrc}
            rect={rect}
            setRect={setManualRect}
            manual={!!manualRect}
            align={() => setManualRect(null)}
            editing={editing}
            toggleEdit={toggleEdit}
            isElectron={!!api}
          />
        )}
        {tab === "layout" && (
          <LayoutTab
            cal={cal}
            setCal={setCal}
            info={info}
            stencil={rect}
            syncing={syncing}
            onSync={() => syncLayout(false)}
            notes={notes}
            showMarkers={settings.showMarkers}
            setShowMarkers={(v) => update({ showMarkers: v })}
            autoSync={settings.autoSync}
            setAutoSync={(v) => update({ autoSync: v })}
            onTour={() => startDraw("tour")}
            busyDraw={drawing}
          />
        )}
        {tab === "draw" && (
          <DrawTab
            settings={settings}
            update={update}
            cal={cal}
            built={built}
            hasImage={!!img}
            progress={progress}
            isElectron={!!api}
            onStart={() => startDraw("draw")}
            onPause={togglePause}
            onStop={stopDraw}
          />
        )}
      </main>

      <footer className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-white/10 bg-black/30 px-3 py-1.5 text-[10px] text-slate-500">
        <span><Kbd>Alt+H</Kbd> скрыть</span>
        <span><Kbd>Alt+↑↓</Kbd> прозрачность</span>
        <span><Kbd>Alt+C</Kbd> вид</span>
        <span><Kbd>Alt+P</Kbd> пауза</span>
        <span><Kbd>Alt+S</Kbd> стоп</span>
      </footer>

      {toast && (
        <div className="pointer-events-none fixed bottom-10 left-1/2 -translate-x-1/2 rounded-full bg-slate-100 px-4 py-2 text-xs font-medium text-slate-900 shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
