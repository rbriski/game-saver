const fs = require("node:fs/promises");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const origin = "https://go.traceup.com";
async function pool(items, limit, work) {
  const iter = items.values();
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      for (const item of iter) await work(item);
    }),
  );
}
function filename(g) {
  const title = (g.home + " vs " + g.away)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "-")
    .slice(0, 85);
  return g.date + " " + title + " [" + g.id + "].mp4";
}
function mediaURL(uri, base) {
  const u = new URL(uri, base);
  if (
    u.protocol !== "https:" ||
    !u.hostname.endsWith(".traceup.com") ||
    u.port ||
    u.username ||
    u.password
  )
    throw Error("Unsupported video host");
  return u.href;
}
function playlist(url, text) {
  if (!text.startsWith("#EXTM3U") || /#EXT-X-(KEY|MAP|BYTERANGE)/.test(text))
    throw Error("Unsupported video format");
  let best = -1,
    next,
    variant,
    seconds = 0;
  const segments = [];
  for (const line of text.split("\n").map((x) => x.trim())) {
    if (line.startsWith("#EXT-X-STREAM-INF:"))
      next = Number(line.match(/[:,]BANDWIDTH=(\d+)/)?.[1] || 0);
    else if (line.startsWith("#EXTINF:")) seconds += parseFloat(line.slice(8));
    else if (line && !line.startsWith("#")) {
      const target = mediaURL(line, url);
      if (next === undefined) segments.push(target);
      else if (next > best) {
        best = next;
        variant = target;
      }
      next = undefined;
    }
  }
  if (!variant && !segments.length) throw Error("Empty video");
  return { variant, segments, seconds };
}
async function save(g, dir, ffmpeg, request, signal, report) {
  const final = path.join(dir, filename(g));
  if (await fs.stat(final).catch(() => null)) return "Already saved";
  async function read(url, optional = false) {
    for (let i = 0; i < 4; i++) {
      signal.throwIfAborted();
      try {
        const r = await request(url, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
        });
        if (optional && [403, 404].includes(r.status)) return null;
        if (r.ok) return Buffer.from(await r.arrayBuffer());
      } catch {}
      if (i < 3)
        await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** i));
    }
    throw Error("Video unavailable or connection lost");
  }
  report("Checking video…");
  const parts = [];
  for (let i = 1; i <= 6; i++) {
    const url = mediaURL(
      g.base + "/gamevideo" + i + ".hls/game_video.m3u8",
      origin,
    );
    const master = await read(url, true);
    if (!master) continue;
    let part = playlist(url, master.toString());
    if (part.variant)
      part = playlist(part.variant, (await read(part.variant)).toString());
    if (!part.segments.length || !(part.seconds > 0))
      throw Error("Invalid playlist");
    parts.push(part);
  }
  if (!parts.length) throw Error("No accessible video");
  const tmp = await fs.mkdtemp(path.join(dir, ".game-"));
  const total = parts.reduce((n, p) => n + p.segments.length, 0);
  let done = 0;
  async function convert(args, file, seconds) {
    report("Creating MP4…");
    await promisify(execFile)(
      ffmpeg,
      ["-nostdin", "-loglevel", "error", ...args, "-c", "copy", file],
      { cwd: tmp, signal, windowsHide: true, maxBuffer: 8388608 },
    );
    const { stderr } = await promisify(execFile)(
      ffmpeg,
      [
        "-nostdin",
        "-hide_banner",
        "-i",
        file,
        "-t",
        "0",
        "-c",
        "copy",
        "-f",
        "null",
        "-",
      ],
      { cwd: tmp, signal, windowsHide: true },
    );
    const duration = stderr.match(/Duration: (\d+):(\d+):([\d.]+)/);
    const time =
      duration && +duration[1] * 3600 + +duration[2] * 60 + +duration[3];
    if (!(time >= seconds * 0.98)) throw Error("Incomplete video");
  }
  try {
    const files = [];
    for (const { segments, seconds } of parts) {
      const handle = await fs.open(path.join(tmp, "video.ts"), "w");
      try {
        for (let i = 0; i < segments.length; i += 4) {
          const batch = await Promise.allSettled(
            segments.slice(i, i + 4).map((url) => read(url)),
          );
          for (const item of batch) {
            if (item.status === "rejected") throw item.reason;
            if (!item.value.length) throw Error("Missing video segment");
            await handle.writeFile(item.value);
            done++;
          }
          report(Math.floor((done * 100) / total) + "%");
        }
      } finally {
        await handle.close();
      }
      const file = files.length + ".mp4";
      await convert(
        ["-f", "mpegts", "-i", "video.ts", "-bsf:a", "aac_adtstoasc"],
        file,
        seconds,
      );
      files.push(file);
    }
    if (files.length > 1) {
      await fs.writeFile(
        path.join(tmp, "parts.txt"),
        files.map((f) => "file " + f).join("\n"),
      );
      await convert(
        ["-f", "concat", "-i", "parts.txt", "-movflags", "+faststart"],
        "joined.mp4",
        parts.reduce((n, p) => n + p.seconds, 0),
      );
    }
    signal.throwIfAborted();
    await fs.rename(
      path.join(tmp, files.length > 1 ? "joined.mp4" : files[0]),
      final,
    );
    return "Saved";
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}
module.exports = { save, pool, filename, playlist };
