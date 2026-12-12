const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const path = require("node:path");
const fs = require("node:fs/promises");
const trace = require("../trace/session");
const { save, pool } = require("../downloads/save");
let win,
  dir,
  controller,
  busy = false,
  games = [];
const exe = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
const binary = path.join(
  app.isPackaged
    ? process.resourcesPath
    : path.resolve(
        "node_modules/@ffmpeg-installer/" +
          process.platform +
          "-" +
          process.arch,
      ),
  exe,
);
function progress(id, status) {
  if (!win.isDestroyed()) win.webContents.send("status", id, status);
}
async function action(event, name, ids) {
  if (
    event.sender !== win.webContents ||
    event.senderFrame !== win.webContents.mainFrame
  )
    return;
  if (name === "stop") {
    controller?.abort();
    return;
  }
  if (name === "open") {
    await fs.mkdir(dir, { recursive: true });
    if (await shell.openPath(dir)) throw Error();
    return;
  }
  if (busy) return;
  busy = true;
  try {
    if (name === "login" && !(await trace.login(win)))
      return { error: "Sign-in closed. Try again when ready." };
    if (name === "login" || name === "refresh") {
      const data = await trace.load((message) => progress(null, message));
      games = data.games;
      return {
        games: games.map(({ base, ...row }) => row),
        failed: data.failed,
        teamCount: data.teamCount,
        unavailable: data.unavailable,
        dir,
      };
    }
    if (name === "logout") {
      games = [];
      await trace.logout();
      return { signedOut: true };
    }
    if (name === "choose") {
      const res = await dialog.showOpenDialog(win, {
        properties: ["openDirectory", "createDirectory"],
      });
      if (!res.canceled) dir = res.filePaths[0];
    }
    if (name === "download") {
      await fs.mkdir(dir, { recursive: true });
      controller = new AbortController();
      const { signal } = controller;
      const selected = new Set(ids);
      const results = {};
      function finish(id, status) {
        results[id] = status;
      }
      await pool(
        games.filter((g) => selected.has(g.id)),
        2,
        async (g) => {
          if (signal.aborted) return finish(g.id, "Stopped");
          try {
            finish(
              g.id,
              await save(g, dir, binary, trace.request, signal, (s) =>
                progress(g.id, s),
              ),
            );
          } catch (e) {
            finish(
              g.id,
              signal.aborted
                ? "Stopped"
                : e.code === "ENOSPC"
                  ? "Disk full"
                  : e.message === "No accessible video"
                    ? e.message
                    : "Failed · retry",
            );
          }
        },
      );
      return { results, dir };
    }
    return { dir };
  } finally {
    busy = false;
    controller = null;
  }
}
app.whenReady().then(() => {
  dir = path.join(app.getPath("downloads"), "Trace Games");
  win = new BrowserWindow({
    width: 1020,
    height: 760,
    minWidth: 780,
    minHeight: 580,
    autoHideMenuBar: true,
    webPreferences: {
      sandbox: true,
      preload: path.join(__dirname, "preload.js"),
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("close", (e) => {
    if (controller) {
      e.preventDefault();
      dialog.showMessageBox(win, {
        message: "Stop the downloads before closing Game Saver.",
        buttons: ["OK"],
      });
    }
  });
  win.on("closed", () => app.quit());
  ipcMain.handle("action", (e, name, ids) =>
    action(e, name, ids).catch(() => ({
      error: ["refresh", "login"].includes(name)
        ? "Could not load games. Check your connection and sign in again."
        : "Check the folder and available disk space.",
    })),
  );
  win.loadFile(path.join(__dirname, "index.html"));
});
