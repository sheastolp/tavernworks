// preload for buddy.html, only a fixed set of messages
const { contextBridge, ipcRenderer } = require("electron");

const ASKS = new Set(["over", "out", "drag-start", "drag-end", "open", "menu", "talk", "full", "grow", "shrink"]);
const MUSIC = new Set(["prev", "toggle", "next", "like"]);
contextBridge.exposeInMainWorld("rosinBuddy", {
  send: (what) => {
    if (ASKS.has(what)) ipcRenderer.send("rosin-buddy", what);
  },
  drag: (dx, dy) => ipcRenderer.send("rosin-buddy-drag", Number(dx) || 0, Number(dy) || 0),
  onGaze: (fn) =>
    ipcRenderer.on("rosin-gaze", (_e, g) => {
      try {
        fn(g);
      } catch {}
    }),
  music: (cmd) => {
    if (MUSIC.has(cmd)) ipcRenderer.send("rosin-buddy-music", cmd);
  },
  // minimized: where the small orb sits in the window, and whether there's room for words
  onMiniLayout: (fn) =>
    ipcRenderer.on("rosin-mini-layout", (_e, l) => {
      try {
        fn(l || {});
      } catch {}
    }),
  onMusicBar: (fn) =>
    ipcRenderer.on("rosin-buddy-music-bar", (_e, off) => {
      try {
        fn(!!off);
      } catch {}
    }),
  onState: (fn) => {
    ipcRenderer.on("rosin-state", (_e, s) => {
      try {
        fn(s);
      } catch {}
    });
    ipcRenderer.send("rosin-buddy", "ready");
  },
});
