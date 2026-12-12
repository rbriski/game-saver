const { BrowserWindow, session } = require("electron");
const { library } = require("./library");
const site = "https://go.traceup.com";
let popup;
const account = () => session.fromPartition("trace-account");
function request(url, opts) {
  return account().fetch(url, {
    ...opts,
    credentials: "include",
    cache: "no-store",
  });
}
async function get(path) {
  const query = /\/(games|teams)$/.test(path) ? "?sport_type=any" : "";
  const r = await request("https://teams.traceup.com/webapp/" + path + query, {
    signal: AbortSignal.timeout(20000),
    headers: { Origin: site },
  });
  const result = await r.json();
  if (!r.ok || !result.success || !result.data) throw Error("Sign in again");
  return result.data;
}
async function login(parent) {
  const win = (popup = new BrowserWindow({
    parent,
    width: 1000,
    height: 800,
    autoHideMenuBar: true,
    webPreferences: {
      session: account(),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
    },
  }));
  account().setPermissionRequestHandler((wc, permission, callback) =>
    callback(false),
  );
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e, url) => {
    const u = new URL(url);
    if (u.protocol !== "https:" || !u.hostname.endsWith(".traceup.com"))
      e.preventDefault();
  });
  await win.loadURL(site).catch(() => {});
  while (!win.isDestroyed()) {
    const user = await get("users/self").catch(() => null);
    if (user?.user_id) {
      if (!win.isDestroyed()) win.destroy();
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 2500));
  }
  return false;
}
async function logout() {
  if (popup && !popup.isDestroyed()) popup.destroy();
  await account().clearStorageData();
  await account().clearCache();
}
module.exports = {
  login,
  logout,
  request,
  load: (report) => library(get, report),
};
