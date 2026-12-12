const { packager } = require("@electron/packager");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync: run } = require("node:child_process");
async function build(target) {
  const [platform, arch] = target.split("-");
  const mac = platform === "darwin";
  const dir = path.resolve("dist/stage-" + target);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const name of ["ui", "downloads", "trace", "package.json"])
    fs.cpSync(name, path.join(dir, name), { recursive: true });
  const binary = path.resolve(
    "node_modules/@ffmpeg-installer/" +
      target +
      "/ffmpeg" +
      (mac ? "" : ".exe"),
  );
  const [folder] = await packager({
    dir,
    platform,
    arch,
    out: "dist",
    name: "Game Saver",
    icon: path.resolve(mac ? "icons/Game.icns" : "icons/Game.ico"),
    appBundleId: "com.gamesaver.desktop",
    electronVersion: require("electron/package.json").version,
    prune: false,
    overwrite: true,
    extraResource: [binary],
  });
  fs.cpSync("notices", path.join(folder, "notices"), { recursive: true });
  const zip = path.resolve("dist/Game-Saver-" + target + ".zip");
  fs.rmSync(zip, { force: true });
  if (mac) {
    const app = path.join(folder, "Game Saver.app");
    run("codesign", ["--force", "--deep", "--sign", "-", app]);
    run("codesign", ["--verify", "--deep", "--strict", app]);
    run("ditto", ["-c", "-k", "--keepParent", app, zip]);
    run("zip", ["-qr", zip, "LICENSE", "LICENSES.chromium.html", "notices"], {
      cwd: folder,
    });
  } else run("zip", ["-qr", zip, "."], { cwd: folder });
  console.log(zip);
}
Promise.all(["darwin-arm64", "darwin-x64", "win32-x64"].map(build)).catch(
  (e) => {
    console.error(e);
    process.exitCode = 1;
  },
);
