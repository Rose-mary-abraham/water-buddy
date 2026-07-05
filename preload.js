const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("waterBuddy", {
  // Reminder popup
  onShow: (cb) => ipcRenderer.on("reminder:show", (_e, data) => cb(data)),
  onHide: (cb) => ipcRenderer.on("reminder:hide", () => cb()),
  onCelebrate: (cb) => ipcRenderer.on("reminder:celebrate", (_e, data) => cb(data)),
  action: (payload) => ipcRenderer.send("reminder:action", payload),

  // Settings window
  getData: () => ipcRenderer.invoke("app:getData"),
  saveSettings: (patch) => ipcRenderer.invoke("app:saveSettings", patch),
  onStateUpdate: (cb) => ipcRenderer.on("state:update", (_e, data) => cb(data)),
  pause: (minutes) => ipcRenderer.send("app:pause", minutes),
  resume: () => ipcRenderer.send("app:resume")
});
