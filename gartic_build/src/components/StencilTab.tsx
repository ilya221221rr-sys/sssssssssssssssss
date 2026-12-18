import { useRef, useState } from "react";
import type { FitMode, Rect, Settings, ViewMode } from "../types";
import { cn } from "../utils/cn";
import { Btn, Card, Kbd, NumField, Seg, Slider, Toggle } from "./ui";

export interface ImageItem {
  id: number;
  name: string;
  src: string;
}

interface Props {
  images: ImageItem[];
  idx: number;
  setIdx: (i: number) => void;
  addFiles: (files: FileList | File[]) => void;
  removeImage: (i: number) => void;
  settings: Settings;
  update: (p: Partial<Settings>) => void;
  viewSrc: string | null;
  rect: Rect | null;
  setRect: (r: Rect) => void;
  manual: boolean;
  align: () => void;
  editing: boolean;
  toggleEdit: () => void;
  isElectron: boolean;
}

export default function StencilTab(p: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const { settings: s, update } = p;

  return (
    <div className="space-y-3">
      <Card
        title="Изображения"
        right={
          <Btn small variant="primary" onClick={() => input.current?.click()}>
            + Добавить
          </Btn>
        }
      >
        <input
          ref={input}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) p.addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        {p.images.length === 0 ? (
          <div
            onClick={() => input.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              p.addFiles(e.dataTransfer.files);
            }}
            className={cn(
              "flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-4 py-8 text-center transition",
              drag ? "border-violet-400 bg-violet-500/10" : "border-white/15 hover:border-white/30",
            )}
          >
            <span className="text-3xl">🖼️</span>
            <span className="text-sm text-slate-300">Перетащите картинку сюда или нажмите</span>
            <span className="text-[11px] text-slate-500">
              Можно вставить из буфера: <Kbd>Ctrl</Kbd>+<Kbd>V</Kbd>
            </span>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex gap-2 overflow-x-auto pb-1">
              {p.images.map((im, i) => (
                <div key={im.id} className="group relative shrink-0">
                  <button
                    onClick={() => p.setIdx(i)}
                    className={cn("h-16 w-16 overflow-hidden rounded-lg border-2", i === p.idx ? "border-violet-400" : "border-transparent opacity-70 hover:opacity-100")}
                    title={im.name}
                  >
                    <img src={im.src} alt={im.name} className="h-full w-full object-cover" />
                  </button>
                  <button
                    onClick={() => p.removeImage(i)}
                    className="absolute -right-1 -top-1 hidden h-5 w-5 items-center justify-center rounded-full bg-rose-600 text-[10px] text-white group-hover:flex"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span className="truncate">{p.images[p.idx]?.name}</span>
              <span className="flex gap-1">
                <Btn small onClick={() => p.setIdx((p.idx - 1 + p.images.length) % p.images.length)}>
                  ◀ <Kbd>Alt+Z</Kbd>
                </Btn>
                <Btn small onClick={() => p.setIdx((p.idx + 1) % p.images.length)}>
                  <Kbd>Alt+X</Kbd> ▶
                </Btn>
              </span>
            </div>
          </div>
        )}
      </Card>

      {p.viewSrc && (
        <Card title="Вид трафарета" right={<Kbd>Alt+C</Kbd>}>
          <Seg<ViewMode>
            value={s.view}
            onChange={(v) => update({ view: v })}
            options={[
              { value: "original", label: "Оригинал" },
              { value: "contour", label: "Контуры для раскраски" },
              { value: "palette", label: "По палитре" },
            ]}
          />
          {s.view === "contour" && (
            <p className="mt-2 rounded-lg bg-black/20 p-2 text-[11px] leading-snug text-slate-400">
              При запуске будет нарисован только тёмный контур со всеми деталями. Заливку можно добавить вручную.
            </p>
          )}
          <div className="mt-3">
            <div className="mb-1 text-xs text-slate-400">Размещение на холсте</div>
            <Seg<FitMode>
              value={s.fit}
              onChange={(v) => update({ fit: v })}
              options={[
                { value: "contain", label: "Вписать" },
                { value: "fill", label: "Заполнить" },
                { value: "stretch", label: "Растянуть" },
              ]}
            />
            <p className="mt-1 text-[11px] leading-snug text-slate-500">
              «Вписать» сохраняет пропорции, «Заполнить» обрезает по центру, «Растянуть» заполняет весь холст.
            </p>
          </div>
          <div
            className="mt-2 flex h-40 items-center justify-center rounded-lg border border-white/10"
            style={{ background: "repeating-conic-gradient(#fff 0% 25%, #e5e7eb 0% 50%) 50% / 16px 16px" }}
          >
            <img src={p.viewSrc} alt="" className="max-h-full max-w-full object-contain" />
          </div>
          <div className="mt-3 space-y-2">
            <Slider label="Прозрачность" value={s.opacity} min={0.05} max={1} step={0.05} onChange={(v) => update({ opacity: v })} format={(v) => `${Math.round(v * 100)}%`} />
            <Toggle checked={s.visible} onChange={(v) => update({ visible: v })} label="Показывать трафарет на экране" hint="Alt+H" />
          </div>
        </Card>
      )}

      <Card title="Положение на экране">
        <div className="mb-2 flex flex-wrap gap-2">
          <Btn small onClick={p.align} disabled={!p.viewSrc}>
            🎯 По холсту <Kbd>Alt+A</Kbd>
          </Btn>
          <Btn small variant={p.editing ? "warn" : "ghost"} onClick={p.toggleEdit} disabled={!p.viewSrc || !p.isElectron}>
            ✋ {p.editing ? "Готово" : "Двигать мышью"} <Kbd>Alt+E</Kbd>
          </Btn>
        </div>
        {p.rect ? (
          <div className="grid grid-cols-4 gap-2">
            <NumField label="X" value={p.rect.x} onChange={(v) => p.setRect({ ...p.rect!, x: v })} />
            <NumField label="Y" value={p.rect.y} onChange={(v) => p.setRect({ ...p.rect!, y: v })} />
            <NumField label="Ширина" value={p.rect.w} onChange={(v) => p.setRect({ ...p.rect!, w: Math.max(20, v) })} />
            <NumField label="Высота" value={p.rect.h} onChange={(v) => p.setRect({ ...p.rect!, h: Math.max(20, v) })} />
          </div>
        ) : (
          <p className="text-xs text-slate-500">Загрузите изображение.</p>
        )}
        <p className="mt-2 text-[11px] leading-snug text-slate-500">
          {p.manual
            ? "Положение задано вручную. «По холсту» вернёт автоматическое выравнивание."
            : "Трафарет автоматически следует за найденным холстом — меняйте калибровку, и он сам подстроится."}
        </p>
      </Card>

      <Card title="Окно программы">
        <Toggle checked={s.alwaysOnTop} onChange={(v) => update({ alwaysOnTop: v })} label="Поверх всех окон" />
      </Card>
    </div>
  );
}
