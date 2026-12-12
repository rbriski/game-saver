const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("saver", {
  action: (name, ids) => ipcRenderer.invoke("action", name, ids),
  onStatus: (callback) =>
    ipcRenderer.on("status", (_, id, status) => callback(id, status)),
});
