const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("saver", {
  action: (name, id) => ipcRenderer.invoke("action", name, id),
  onStatus: (callback) =>
    ipcRenderer.on("status", (_, id, status) => callback(id, status)),
});
