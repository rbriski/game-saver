const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const path = require("node:path");
const fs = require("node:fs/promises");
const trace = require("../trace/session");
const { reason } = require("../downloads/recovery");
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
const diagnostics = [];
const labels = new Map();
const queue = new DownloadQueue(async (id, signal) => {
  const game = games.find((g) => g.id === id);
  if (!labels.has(id)) labels.set(id, labels.size + 1);
  const log = (message) => {
    diagnostics.push(
      new Date().toISOString() + " game " + labels.get(id) + " " + message,
    );
    if (diagnostics.length > 2000) diagnostics.shift();
  };
  log("Starting");
  progress(id, "Starting…");
  try {
    await fs.mkdir(dir, { recursive: true });
    signal.throwIfAborted();
    const result = await save(
      game,
      dir,
      binary,
      trace.request,
      signal,
      (s) => progress(id, s),
      { log },
    );
    log(result);
    return result;
  } catch (e) {
    const result = signal.aborted ? "Stopped" : reason(e);
    log(result);
    return result;
  }
});
async function action(event, name, id) {
  if (
    event.sender !== win.webContents ||
    event.senderFrame !== win.webContents.mainFrame
  )
    return;
  if (name === "diagnostics") {
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: "Save download diagnostics",
      defaultPath: "Game-Saver-diagnostics.txt",
      filters: [{ name: "Text", extensions: ["txt"] }],
    });
    if (canceled) return;
    const header = [
      "Game Saver",
      app.getVersion(),
      process.platform,
      process.arch,
    ].join(" ");
    await fs.writeFile(filePath, [header, ...diagnostics, ""].join("\n"));
    return { saved: true };
  }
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
      diagnostics.length = 0;
      labels.clear();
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
