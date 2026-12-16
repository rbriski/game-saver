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

test("waits through an outage, resumes completed segments and omits private details", async (t) => {
  const dir = await fs.mkdtemp(
    path.join(require("node:os").tmpdir(), "resume-"),
  );
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const game = {
    home: "Green",
    away: "Red",
    date: "2026-01-01",
    id: "44",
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
  const events = [],
    delays = [];
  let first = 0,
    second = 0,
    offline = 5,
    denied = true;
  const request = async (url) => {
    if (url.includes("a.ts")) {
      first++;
      return new Response(clip.subarray(0, 1880));
    }
    if (url.includes("b.ts")) {
      second++;
      if (offline-- > 0) throw Error("private network details");
      return denied
        ? new Response(null, { status: 403 })
        : new Response(clip.subarray(1880));
    }
    return url.includes("gamevideo1.")
      ? new Response("#EXTM3U\n#EXTINF:1,\na.ts?private\n#EXTINF:1,\nb.ts")
      : new Response(null, { status: 404 });
  };
  const run = () =>
    save(
      game,
      dir,
      binary,
      request,
      new AbortController().signal,
      (message) => events.push(message),
      {
        log: (message) => events.push(message),
        pause: async (ms) => delays.push(ms),
      },
    );
  await assert.rejects(run, /403/);
  assert.equal(delays.length, 5);
  assert.match(events.join(" "), /Waiting for connection/);
  assert.match(events.join(" "), /segment 2/);
  assert.doesNotMatch(events.join(" "), /private|Green|traceup/);
  denied = false;
  assert.equal(await run(), "Saved");
  assert.equal(first, 1);
  assert.equal(second, 7);
  assert.deepEqual(await fs.readdir(dir), [filename(game)]);
});

test("Stop interrupts the reconnect wait", async () => {
  const controller = new AbortController();
  const request = async () => {
    throw Error("offline");
  };
  await assert.rejects(
    save(
      { home: "A", away: "B", base: "/api/game" },
      require("node:os").tmpdir(),
      binary,
      request,
      controller.signal,
      (message) => {
        if (message.includes("Waiting")) controller.abort();
      },
    ),
    { name: "AbortError" },
  );
});

test("reconnects automatically and caps retry delays, but bounds HTTP errors", async () => {
  const { reader } = require("../downloads/recovery");
  let attempts = 0;
  const delays = [];
  const read = reader(
    async () => {
      if (++attempts <= 10) throw Error("offline");
      return new Response("segment");
    },
    new AbortController().signal,
    () => {},
    { log: () => {}, pause: async (ms) => delays.push(ms) },
  );
  assert.equal((await read("url", "segment 1")).toString(), "segment");
  assert.equal(Math.max(...delays), 30000);
  attempts = 0;
  const fail = reader(
    async () => {
      attempts++;
      return new Response(null, { status: 503 });
    },
    new AbortController().signal,
    () => {},
    { log: () => {}, pause: async () => {} },
  );
  await assert.rejects(fail("url", "segment 2"), /HTTP 503 · segment 2/);
  assert.equal(attempts, 4);
});

test("checks cached bytes and segment identity before reusing them", async (t) => {
  const { cache } = require("../downloads/recovery");
  const dir = await fs.mkdtemp(
    path.join(require("node:os").tmpdir(), "cache-"),
  );
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const tmp = await fs.mkdtemp(path.join(dir, "scratch-"));
  const part = {
    period: 1,
    seconds: 2,
    segments: ["https://go.traceup.com/a.ts"],
  };
  const read = () =>
    cache(dir, 42, tmp).segment(part, 0, async () => Buffer.from("video"));
  assert.equal((await read()).reused, false);
  assert.equal((await read()).reused, true);
  const folder = path.join(
    dir,
    (await fs.readdir(dir)).find((name) => name.startsWith(".game-saver-")),
  );
  const file = path.join(folder, (await fs.readdir(folder))[0]);
  await fs.appendFile(file, "damaged");
  assert.equal((await read()).reused, false);
  part.segments[0] = "https://go.traceup.com/b.ts";
  assert.equal((await read()).reused, false);
});
