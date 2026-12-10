// preload for the window picker
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("picker", {
  list: () => ipcRenderer.invoke("rosin-picker-list"),
  pick: (id) => ipcRenderer.send("rosin-picker-pick", String(id || "")),
});
