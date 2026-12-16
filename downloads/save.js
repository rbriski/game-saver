const fs = require("node:fs/promises");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { DownloadError, reader, cache } = require("./recovery");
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
    throw new DownloadError("Unsupported video host");
  return u.href;
}
function playlist(url, text) {
  if (!text.startsWith("#EXTM3U") || /#EXT-X-(KEY|MAP|BYTERANGE)/.test(text))
    throw new DownloadError("Unsupported video format");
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
  if (!variant && !segments.length) throw new DownloadError("Empty video");
  return { variant, segments, seconds };
}
async function save(
  g,
  dir,
  ffmpeg,
  request,
  signal,
  report,
  { log = () => {}, pause } = {},
) {
  const final = path.join(dir, filename(g));
  if (await fs.stat(final).catch(() => null)) return "Already saved";
  const controller = new AbortController();
  const read = reader(
    request,
    AbortSignal.any([signal, controller.signal]),
    report,
    { log, pause },
  );
  report("Checking video…");
  const parts = [];
  for (let i = 1; i <= 6; i++) {
    const url = mediaURL(
      g.base + "/gamevideo" + i + ".hls/game_video.m3u8",
      origin,
    );
    const master = await read(url, "period " + i + " playlist", true);
    if (!master) continue;
    let part = playlist(url, master.toString());
    if (part.variant)
      part = playlist(
        part.variant,
        (await read(part.variant, "period " + i + " variant")).toString(),
      );
    if (!part.segments.length || !(part.seconds > 0))
      throw new DownloadError("Invalid playlist");
    parts.push({ ...part, period: i });
  }
  if (!parts.length) throw new DownloadError("No accessible video");
  const tmp = await fs.mkdtemp(path.join(dir, ".game-"));
  const total = parts.reduce((n, p) => n + p.segments.length, 0);
  const partial = cache(dir, g.id, tmp);
  let done = 0,
    reused = 0;
  async function ffmpegRun(args, options) {
    try {
      return await promisify(execFile)(ffmpeg, args, options);
    } catch (error) {
      signal.throwIfAborted();
      if (error.code === "ENOENT") throw new DownloadError("FFmpeg missing");
      if (/no space left/i.test(error.stderr))
        throw new DownloadError("Disk full");
      log(
        "FFmpeg exit " +
          (Number.isInteger(error.code) ? error.code : "unavailable"),
      );
      throw new DownloadError("MP4 conversion failed");
    }
  }
  async function convert(args, file, seconds) {
    report("Creating MP4…");
    await ffmpegRun(
      ["-nostdin", "-loglevel", "error", ...args, "-c", "copy", file],
      { cwd: tmp, signal, windowsHide: true, maxBuffer: 8388608 },
    );
    const { stderr } = await ffmpegRun(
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
    log("MP4 duration " + time + "s expected " + seconds + "s");
    if (!(time >= seconds * 0.98)) throw new DownloadError("Incomplete video");
  }
  try {
    const files = [];
    for (const part of parts) {
      const { segments, seconds, period } = part;
      log("period " + period + " segments " + segments.length);
      const handle = await fs.open(path.join(tmp, "video.ts"), "w");
      try {
        for (let i = 0; i < segments.length; i += 4) {
          signal.throwIfAborted();
          const batch = await Promise.allSettled(
            segments.slice(i, i + 4).map(async (url, j) => {
              const index = i + j;
              try {
                return await partial.segment(part, index, () =>
                  read(url, "period " + period + " segment " + (index + 1)),
                );
              } catch (error) {
                controller.abort(error);
                throw error;
              }
            }),
          );
          controller.signal.throwIfAborted();
          for (const { value } of batch) {
            if (value.reused && ++reused === 1) report("Resuming…");
            await handle.writeFile(value.bytes);
            done++;
          }
          report(
            (reused ? "Resuming · " : "") +
              Math.floor((done * 100) / total) +
              "%",
          );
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
    await partial.clear().catch(() => log("Could not remove partial files"));
    return "Saved";
  } catch (error) {
    if (["Incomplete video", "MP4 conversion failed"].includes(error.message))
      await partial
        .clear()
        .catch(() => log("Could not remove invalid segments"));
    throw error;
  } finally {
    log("Assembled " + done + "/" + total + " segments, reused " + reused);
    await fs.rm(tmp, { recursive: true, force: true });
  }
}
module.exports = { save, pool, filename, playlist };
