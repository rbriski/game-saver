const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const path = require("node:path");
const fs = require("node:fs/promises");
const trace = require("../trace/session");
const { save } = require("../downloads/save");
const { DownloadQueue } = require("../downloads/queue");
let win,
  dir,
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
const queue = new DownloadQueue(async (id, signal) => {
  const game = games.find((g) => g.id === id);
  progress(id, "Starting…");
  try {
    await fs.mkdir(dir, { recursive: true });
    signal.throwIfAborted();
    return await save(game, dir, binary, trace.request, signal, (s) =>
      progress(id, s),
    );
  } catch (e) {
    if (signal.aborted) return "Stopped";
    if (e.code === "ENOSPC") return "Disk full";
    return e.message === "No accessible video" ? e.message : "Failed · retry";
  }
});
async function action(event, name, id) {
  if (
    event.sender !== win.webContents ||
    event.senderFrame !== win.webContents.mainFrame
  )
    return;
  if (name === "stop") {
    queue.stop();
    return;
  }
  if (name === "open") {
    await fs.mkdir(dir, { recursive: true });
    if (await shell.openPath(dir)) throw Error();
    return;
  }
  if (busy) return;
  if (name === "download") {
    if (!games.some((g) => g.id === id)) throw Error("Unknown game");
    return queue.add(id);
  }
  if (queue.busy) return;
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
    return { dir };
  } finally {
    busy = false;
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
    if (queue.busy) {
      e.preventDefault();
      dialog.showMessageBox(win, {
        message: "Stop the downloads before closing Game Saver.",
        buttons: ["OK"],
      });
    }
  });
  win.on("closed", () => app.quit());
  ipcMain.handle("action", (e, name, id) =>
    action(e, name, id).catch(() => ({
      error: ["refresh", "login"].includes(name)
        ? "Could not load games. Check your connection and sign in again."
        : "Check the folder and available disk space.",
    })),
  );
  win.loadFile(path.join(__dirname, "index.html"));
});
