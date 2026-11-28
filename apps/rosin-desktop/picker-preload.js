// The window picker (picker.html) can only list the windows and hand back the one Sheamus taps.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("picker", {
  list: () => ipcRenderer.invoke("rosin-picker-list"),
  pick: (id) => ipcRenderer.send("rosin-picker-pick", String(id || "")),
});
