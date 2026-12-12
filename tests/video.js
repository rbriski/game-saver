const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { save, filename } = require("../downloads/save");
const binary = path.resolve(
  "node_modules/@ffmpeg-installer/" +
    process.platform +
    "-" +
    process.arch +
    "/ffmpeg" +
    (process.platform === "win32" ? ".exe" : ""),
);
test("joins two real clips, skips duplicates and cleans up incomplete games", async (t) => {
  const dir = await fs.mkdtemp(
    path.join(require("node:os").tmpdir(), "video-test-"),
  );
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const game = {
    home: "Home",
    away: "Away",
    date: "2026-01-01",
    id: "42",
    base: "/api/game",
  };
  const clip = require("node:child_process").execFileSync(binary, [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=size=160x120:rate=25",
    "-t",
    "2",
    "-c:v",
    "libx264",
    "-f",
    "mpegts",
    "pipe:1",
  ]);
  let missing = false;
  function request(url) {
    if (url.endsWith(".ts")) return new Response(missing ? "" : clip);
    if (/gamevideo[12]\./.test(url))
      return new Response("#EXTM3U\n#EXTINF:2,\na.ts");
    return new Response(null, { status: 404 });
  }
  const run = () =>
    save(game, dir, binary, request, new AbortController().signal, () => {});
  assert.equal(await run(), "Saved");
  assert.equal(await run(), "Already saved");
  const file = filename(game);
  missing = true;
  game.id = "43";
  await assert.rejects(run, /Missing video/);
  assert.deepEqual(await fs.readdir(dir), [file]);
});
