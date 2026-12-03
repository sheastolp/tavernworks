// The hidden recorder window (recorder.html, replay.js): hands its pieces of recording to the app, and nothing else.
const { ipcRenderer, contextBridge } = require("electron");
contextBridge.exposeInMainWorld("RosinRec", {
  state: (s) => ipcRenderer.send("rosin-rec-state", s),
  piece: (p) => ipcRenderer.send("rosin-rec-piece", p),
  failed: (why) => ipcRenderer.send("rosin-rec-failed", String(why || "")),
  onRoll: (fn) => ipcRenderer.on("rosin-rec-roll", () => fn()),
});
