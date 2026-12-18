const { app, BrowserWindow, ipcMain, globalShortcut, screen, Menu, desktopCapturer, dialog } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { spawn } = require("child_process");
const AUTODRAW_PS = require("./autodraw.cjs");

let panel = null;
let overlay = null;
let overlayState = {}; // последнее состояние оверлея (сливается, а не заменяется)
let editing = false;
let auto = null; // { child, dir, pauseFile, stopFile }
let pauseRequested = false;

const preload = path.join(__dirname, "preload.cjs");

// Ищем собранный интерфейс (dist/index.html) во всех возможных расположениях.
const indexFile = () => {
  const candidates = [
    path.join(process.resourcesPath || "", "app", "index.html"),
    path.join(app.getAppPath(), "dist", "index.html"),
    path.join(__dirname, "dist", "index.html"),
    path.join(__dirname, "..", "dist", "index.html"),
  ];
  return candidates.find((f) => fs.existsSync(f)) || candidates[1];
};

const primary = () => screen.getPrimaryDisplay();

// Электрон работает в DIP, мышь Windows — в физических пикселях.
function toPhysical(pt) {
  if (process.platform === "win32" && typeof screen.dipToScreenPoint === "function") {
    return screen.dipToScreenPoint(pt);
  }
  const sf = primary().scaleFactor;
  return { x: pt.x * sf, y: pt.y * sf };
}

function createOverlay() {
  const b = primary().bounds;
  overlay = new BrowserWindow({
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    show: false,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  overlay.setAlwaysOnTop(true, "screen-saver");
  overlay.setIgnoreMouseEvents(true, { forward: true });
  overlay.loadFile(indexFile(), { hash: "overlay" }).catch((err) => console.error("[Gartic] Overlay load failed:", err));
  overlay.webContents.on("did-finish-load", () => {
    overlay.webContents.send("overlay:update", overlayState);
  });
  overlay.once("ready-to-show", () => overlay.showInactive());
  overlay.on("closed", () => (overlay = null));
}

function createPanel() {
  const wa = primary().workArea;
  const width = 470;
  panel = new BrowserWindow({
    width,
    height: Math.min(900, wa.height),
    x: wa.x + wa.width - width,
    y: wa.y,
    minWidth: 400,
    minHeight: 520,
    title: "Gartic Assistant",
    backgroundColor: "#0b0b14",
    autoHideMenuBar: true,
    alwaysOnTop: true,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  panel.setMenu(null);
  const file = indexFile();
  panel.loadFile(file).catch((err) => {
    dialog.showErrorBox("Gartic Assistant — ошибка загрузки", `Не удалось загрузить интерфейс.\nФайл: ${file}\n\n${String(err)}`);
  });
  panel.webContents.on("render-process-gone", (_e, d) => console.error("[Gartic] Renderer crashed:", d));
  panel.on("closed", () => {
    panel = null;
    stopAuto(true);
    app.quit();
  });
}

const toPanel = (channel, payload) => {
  if (panel && !panel.isDestroyed()) panel.webContents.send(channel, payload);
};

function registerHotkeys() {
  const map = {
    "Alt+Z": "prev",
    "Alt+X": "next",
    "Alt+C": "view",
    "Alt+H": "toggle",
    "Alt+A": "align",
    "Alt+E": "edit",
    "Alt+Up": "opacity+",
    "Alt+Down": "opacity-",
    "Alt+P": "pause", // глобально: работает, даже когда активен Chrome
    "Alt+S": "stop",
  };
  for (const [acc, name] of Object.entries(map)) {
    try {
      globalShortcut.register(acc, () => toPanel("hotkey", name));
    } catch (e) {
      /* сочетание занято другой программой */
    }
  }
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  createOverlay();
  createPanel();
  registerHotkeys();
});
app.on("will-quit", () => {
  stopAuto(true);
  releaseMouse();
  globalShortcut.unregisterAll();
});
app.on("window-all-closed", () => app.quit());

/* ---------------- оверлей ---------------- */

ipcMain.on("overlay:update", (_e, payload) => {
  overlayState = { ...overlayState, ...payload };
  if (overlay && !overlay.isDestroyed()) overlay.webContents.send("overlay:update", payload);
});

function setEditing(value) {
  editing = !!value;
  if (!overlay || overlay.isDestroyed()) return;
  if (editing) {
    overlay.setFocusable(true);
    overlay.setIgnoreMouseEvents(false);
    overlay.setAlwaysOnTop(true, "screen-saver");
    overlay.focus();
  } else {
    overlay.setIgnoreMouseEvents(true, { forward: true });
    overlay.setFocusable(false);
  }
}
ipcMain.on("overlay:edit", (_e, v) => setEditing(v));
ipcMain.on("overlay:edit-done", () => {
  setEditing(false);
  toPanel("edit-done");
});
ipcMain.on("overlay:rect", (_e, r) => {
  overlayState = { ...overlayState, rect: r };
  toPanel("overlay-rect", r);
});

ipcMain.on("panel:always-on-top", (_e, v) => {
  if (panel && !panel.isDestroyed()) panel.setAlwaysOnTop(!!v, "floating");
});
ipcMain.on("app:quit", () => app.quit());

/* ---------------- «глаза» программы ---------------- */

ipcMain.handle("app:info", () => {
  const d = primary();
  return {
    scale: d.scaleFactor,
    sizePx: { width: Math.round(d.bounds.width * d.scaleFactor), height: Math.round(d.bounds.height * d.scaleFactor) },
    platform: process.platform,
  };
});

// Пользователь наводит курсор на кнопку — через delayMs запоминаем позицию (в физических пикселях).
ipcMain.handle("calib:capture", async (_e, delayMs) => {
  await new Promise((r) => setTimeout(r, Math.max(0, Number(delayMs) || 0)));
  const p = toPhysical(screen.getCursorScreenPoint());
  return { x: Math.round(p.x), y: Math.round(p.y) };
});

// Снимок экрана без наших окон — для автоопределения холста и палитры.
ipcMain.handle("calib:screenshot", async () => {
  const d = primary();
  const size = { width: Math.round(d.bounds.width * d.scaleFactor), height: Math.round(d.bounds.height * d.scaleFactor) };
  const hadOverlay = overlay && !overlay.isDestroyed() && overlay.isVisible();
  const hadPanel = panel && !panel.isDestroyed() && panel.isVisible();
  try {
    if (hadOverlay) overlay.hide();
    if (hadPanel) panel.hide();
    await new Promise((r) => setTimeout(r, 350));
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size });
    const src = sources.find((s) => String(s.display_id) === String(d.id)) || sources[0];
    if (!src) throw new Error("Не удалось получить снимок экрана");
    return src.thumbnail.toDataURL();
  } finally {
    if (hadPanel && panel && !panel.isDestroyed()) panel.show();
    if (hadOverlay && overlay && !overlay.isDestroyed()) overlay.showInactive();
  }
});

/* ---------------- автоматическое рисование ---------------- */

function releaseMouse() {
  if (process.platform !== "win32") return;
  const cmd =
    "Add-Type -MemberDefinition '[DllImport(\"user32.dll\")] public static extern void mouse_event(uint f,int x,int y,uint d,UIntPtr e);' -Name M -Namespace G; [G.M]::mouse_event(4,0,0,0,[UIntPtr]::Zero)";
  try {
    const child = spawn("powershell.exe", ["-NoProfile", "-WindowStyle", "Hidden", "-Command", cmd], { windowsHide: true, stdio: "ignore" });
    // spawn может сообщить об отсутствии powershell асинхронно через error;
    // обработчик нужен, иначе это становится необработанным событием Node.
    child.on("error", () => undefined);
  } catch (e) {
    /* ignore */
  }
}

function cleanupAuto(cur = auto) {
  if (!cur) return;
  try {
    fs.rmSync(cur.dir, { recursive: true, force: true });
  } catch (e) {
    /* ignore */
  }
  if (auto === cur) auto = null;
}

function stopAuto(force) {
  pauseRequested = false;
  if (!auto) return;
  const cur = auto;
  cur.stopRequested = true;
  try {
    fs.writeFileSync(cur.stopFile, "stop");
    fs.rmSync(cur.pauseFile, { force: true });
  } catch (e) {
    /* ignore */
  }
  // Скрипт сам отпустит кнопку мыши и завершится; если завис — убиваем.
  const kill = () => {
    if (auto !== cur) return;
    try {
      cur.child.kill();
    } catch (e) {
      /* ignore */
    }
    releaseMouse();
  };
  const t = setTimeout(kill, force ? 0 : 2500);
  cur.child.once("close", () => clearTimeout(t));
  if (force) kill();
}

ipcMain.handle("autodraw:start", async (_event, payload) => {
  if (process.platform !== "win32") throw new Error("Автоматическое рисование доступно только в Windows.");
  if (auto) throw new Error("Автоматическое рисование уже запущено.");
  const strokes = payload && payload.strokes;
  const mode = (payload && payload.mode) || "draw";
  const c = payload && payload.coords;
  if (!payload || !c || (mode === "draw" && (!Array.isArray(strokes) || !strokes.length))) {
    throw new Error("Нет данных для рисования.");
  }
  const numeric = ["left", "top", "width", "height", "paletteLeft", "paletteTop", "paletteDx", "paletteDy", "brushX", "brushY"];
  if (numeric.some((key) => !Number.isFinite(c[key])) || !Number.isInteger(c.paletteCols) || !Number.isInteger(c.paletteRows) || c.paletteCols < 1 || c.paletteRows < 1 ||
    (c.brushIndex !== undefined && !Number.isInteger(c.brushIndex))) {
    throw new Error("Некорректные координаты калибровки.");
  }
  const colorCount = c.paletteCols * c.paletteRows;
  const brushCount = Array.isArray(c.brushXs) ? c.brushXs.length : 0;
  if (mode === "draw" && strokes.some((s) => {
    if (!Array.isArray(s) || s.length < 5 || s.length > 7 || s.slice(0, 4).some((v) => !Number.isFinite(v))) return true;
    if (!Number.isInteger(s[4]) || s[4] < 0 || s[4] >= colorCount) return true;
    if (s.length > 5 && s[5] !== undefined && (!Number.isInteger(s[5]) || s[5] < 0 || (c.brushEnabled && s[5] >= brushCount))) return true;
    if (s.length > 6 && s[6] !== undefined) {
      const path = s[6];
      if (!Array.isArray(path) || path.length < 2 || path.some((point) =>
        !Array.isArray(point) || point.length < 2 || !Number.isFinite(point[0]) || !Number.isFinite(point[1])
      )) return true;
    }
    return false;
  })) {
    throw new Error("В данных есть некорректный штрих, номер цвета, кисти или контурный путь.");
  }

  // Скрипт и данные передаются файлами: у командной строки Windows лимит ~32 КБ,
  // большие рисунки (тысячи штрихов) через -EncodedCommand не помещались.
  let dir;
  let pauseFile;
  let stopFile;
  let scriptPath;
  let dataPath;
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "gartic-autodraw-"));
    scriptPath = path.join(dir, "autodraw.ps1");
    dataPath = path.join(dir, "payload.json");
    pauseFile = path.join(dir, "pause.flag");
    stopFile = path.join(dir, "stop.flag");
    fs.writeFileSync(scriptPath, "\uFEFF" + AUTODRAW_PS, "utf8"); // BOM — для PowerShell 5
    fs.writeFileSync(dataPath, JSON.stringify(payload), "utf8");
  } catch (err) {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }

  const initialPause = pauseRequested;
  pauseRequested = false;
  return await new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(
        "powershell.exe",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath, "-PayloadFile", dataPath, "-PauseFile", pauseFile, "-StopFile", stopFile],
        { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
      );
    } catch (err) {
      fs.rmSync(dir, { recursive: true, force: true });
      releaseMouse();
      reject(err);
      return;
    }
    const cur = { child, dir, pauseFile, stopFile, stopRequested: false };
    auto = cur;
    if (initialPause) {
      try { fs.writeFileSync(pauseFile, "pause"); } catch (e) { /* ignore */ }
    }
    const total = Array.isArray(strokes) ? strokes.length : 0;
    let stderr = "";
    let buf = "";
    let stopped = false;
    let lastSent = 0;
    let lastDone = 0;

    const progress = (state, done) => toPanel("autodraw:progress", { state, done, total });
    child.stdout.on("data", (d) => {
      buf += d.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || "";
      for (const line of lines) {
        if (line.startsWith("S ")) {
          progress("running", 0);
        } else if (line.startsWith("P ")) {
          const done = parseInt(line.slice(2), 10) || 0;
          lastDone = done;
          const now = Date.now();
          if (now - lastSent > 120 || done === total) {
            lastSent = now;
            progress("running", done);
          }
        } else if (line === "PAUSED") {
          progress("paused", lastDone);
        } else if (line === "RESUMED") {
          progress("running", lastDone);
        } else if (line.startsWith("STOPPED")) {
          stopped = true;
        }
      }
    });
    child.stderr.on("data", (d) => {
      if (stderr.length < 65536) stderr += d.toString();
    });
    child.on("error", (err) => {
      cleanupAuto(cur);
      releaseMouse();
      reject(err);
    });
    child.on("close", (code) => {
      cleanupAuto(cur);
      pauseRequested = false;
      if (code === 0 || cur.stopRequested) {
        const wasStopped = stopped || cur.stopRequested;
        progress(wasStopped ? "stopped" : "done", wasStopped ? lastDone : total);
        resolve({ ok: true, stopped: wasStopped });
      } else {
        releaseMouse();
        reject(new Error(stderr.trim() || `PowerShell завершился с кодом ${code}`));
      }
    });
  });
});

ipcMain.on("autodraw:pause", (_e, paused) => {
  pauseRequested = !!paused;
  if (!auto) return;
  try {
    if (paused) fs.writeFileSync(auto.pauseFile, "pause");
    else fs.rmSync(auto.pauseFile, { force: true });
  } catch (e) {
    /* ignore */
  }
});
ipcMain.on("autodraw:stop", () => stopAuto(false));
