import { useEffect, useRef, useState } from "react";
import type { OverlayPayload, Rect } from "../types";

type Mode = { kind: "move" } | { kind: "resize"; sx: number; sy: number };

/** Прозрачное окно поверх экрана: трафарет, метки кнопок и режим перемещения. */
export default function Overlay() {
  const api = window.electronAPI;
  const [st, setSt] = useState<OverlayPayload>({ visible: false, opacity: 0.6, rect: null });
  const [local, setLocal] = useState<Rect | null>(null);
  const drag = useRef<{ mode: Mode; sx: number; sy: number; r: Rect } | null>(null);

  useEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    document.body.style.margin = "0";
    return api?.onOverlayUpdate((p) => setSt((s) => ({ ...s, ...p })));
  }, [api]);

  useEffect(() => {
    if (!st.editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === "Escape") api?.editDone();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [st.editing, api]);

  const rect = local ?? st.rect ?? null;

  const begin = (e: React.PointerEvent, mode: Mode) => {
    if (!rect) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { mode, sx: e.clientX, sy: e.clientY, r: rect };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    let r: Rect;
    if (d.mode.kind === "move") {
      r = { ...d.r, x: d.r.x + dx, y: d.r.y + dy };
    } else {
      const { sx, sy } = d.mode;
      const aspect = d.r.w / d.r.h;
      const delta = Math.abs(dx) > Math.abs(dy) * aspect ? dx * sx : dy * sy * aspect;
      const w = Math.max(40, d.r.w + delta);
      const h = w / aspect;
      r = { w, h, x: sx > 0 ? d.r.x : d.r.x + d.r.w - w, y: sy > 0 ? d.r.y : d.r.y + d.r.h - h };
    }
    setLocal(r);
    api?.sendOverlayRect(r);
  };
  const end = () => {
    drag.current = null;
    setLocal(null);
  };

  if (!api) {
    return <div className="p-4 text-sm text-slate-500">Оверлей работает только внутри приложения Gartic Assistant.</div>;
  }

  const handles: { sx: number; sy: number; style: React.CSSProperties; cursor: string }[] = [
    { sx: -1, sy: -1, style: { left: -7, top: -7 }, cursor: "nwse-resize" },
    { sx: 1, sy: -1, style: { right: -7, top: -7 }, cursor: "nesw-resize" },
    { sx: -1, sy: 1, style: { left: -7, bottom: -7 }, cursor: "nesw-resize" },
    { sx: 1, sy: 1, style: { right: -7, bottom: -7 }, cursor: "nwse-resize" },
  ];

  return (
    <div className="fixed inset-0 select-none overflow-hidden" style={{ background: st.editing ? "rgba(15,10,40,0.22)" : "transparent" }}>
      {st.src && st.visible && rect && (
        <img
          src={st.src}
          alt=""
          draggable={false}
          style={{ position: "absolute", left: rect.x, top: rect.y, width: rect.w, height: rect.h, opacity: st.opacity ?? 0.6, pointerEvents: "none" }}
        />
      )}

      {st.visible && st.markers?.rects.map((m, i) => (
        <div
          key={i}
          style={{
            position: "absolute",
            left: m.rect.x,
            top: m.rect.y,
            width: m.rect.w,
            height: m.rect.h,
            border: `2px dashed ${m.color ?? "#22d3ee"}`,
            pointerEvents: "none",
          }}
        >
          {m.label && (
            <span className="absolute -top-5 left-0 rounded bg-black/70 px-1.5 text-[11px] font-semibold" style={{ color: m.color ?? "#22d3ee" }}>
              {m.label}
            </span>
          )}
        </div>
      ))}
      {st.visible && st.markers?.points.map((p, i) => (
        <div key={i} style={{ position: "absolute", left: p.x - 11, top: p.y - 11, pointerEvents: "none" }}>
          <div
            className="flex h-[22px] w-[22px] items-center justify-center rounded-full border-2 text-[10px] font-bold"
            style={{ borderColor: p.color ?? "#f43f5e", background: "rgba(0,0,0,0.55)", color: "#fff" }}
          >
            {p.label}
          </div>
        </div>
      ))}

      {st.editing && rect && (
        <>
          <div
            onPointerDown={(e) => begin(e, { kind: "move" })}
            onPointerMove={move}
            onPointerUp={end}
            style={{
              position: "absolute",
              left: rect.x,
              top: rect.y,
              width: rect.w,
              height: rect.h,
              border: "2px dashed #a78bfa",
              cursor: "move",
              background: "rgba(167,139,250,0.06)",
            }}
          >
            {handles.map((h, i) => (
              <div
                key={i}
                onPointerDown={(e) => begin(e, { kind: "resize", sx: h.sx, sy: h.sy })}
                onPointerMove={move}
                onPointerUp={end}
                style={{ position: "absolute", width: 14, height: 14, background: "#a78bfa", borderRadius: 3, border: "2px solid #fff", cursor: h.cursor, ...h.style }}
              />
            ))}
          </div>
          <div className="absolute left-1/2 top-4 -translate-x-1/2 rounded-xl bg-black/80 px-4 py-2 text-sm text-white shadow-xl">
            Перетащите трафарет или потяните за угол · <b>Enter</b> / <b>Esc</b> — готово
          </div>
        </>
      )}
    </div>
  );
}
