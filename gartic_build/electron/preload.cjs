const { contextBridge, ipcRenderer } = require("electron");

// Подписка, которая возвращает функцию отписки (иначе слушатели дублируются).
const on = (channel, cb) => {
  const handler = (_e, ...args) => cb(...args);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld("electronAPI", {
  isElectron: true,

  // информация об экране и «глаза» программы
  getInfo: () => ipcRenderer.invoke("app:info"),
  captureCursor: (delayMs) => ipcRenderer.invoke("calib:capture", delayMs),
  screenshot: () => ipcRenderer.invoke("calib:screenshot"),

  // оверлей (трафарет, метки)
  updateOverlay: (p) => ipcRenderer.send("overlay:update", p),
  setEdit: (v) => ipcRenderer.send("overlay:edit", v),
  editDone: () => ipcRenderer.send("overlay:edit-done"),
  sendOverlayRect: (r) => ipcRenderer.send("overlay:rect", r),
  onOverlayUpdate: (cb) => on("overlay:update", cb),
  onOverlayRect: (cb) => on("overlay-rect", cb),

  // события панели
  onHotkey: (cb) => on("hotkey", cb),
  onEditDone: (cb) => on("edit-done", cb),
  onAutoProgress: (cb) => on("autodraw:progress", cb),
  setAlwaysOnTop: (v) => ipcRenderer.send("panel:always-on-top", v),
  quit: () => ipcRenderer.send("app:quit"),

  // автоматическое рисование мышью
  startAutoDraw: (payload) => ipcRenderer.invoke("autodraw:start", payload),
  pauseAutoDraw: (paused) => ipcRenderer.send("autodraw:pause", paused),
  stopAutoDraw: () => ipcRenderer.send("autodraw:stop"),
});
