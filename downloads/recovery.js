const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");

class DownloadError extends Error {}
function reason(error) {
  if (error instanceof DownloadError) return error.message;
  return (
    {
      ENOSPC: "Disk full",
      EPERM: "Check folder permissions",
      EACCES: "Check folder permissions",
      EBUSY: "File in use",
      EROFS: "Read-only folder",
      ENAMETOOLONG: "File path too long",
      ENOENT: "File or folder missing",
      EIO: "Disk error",
    }[error.code] || "Download failed · see diagnostics"
  );
}

function reader(request, signal, report, { log, pause = delay }) {
  return async (url, stage, optional = false) => {
    let failures = 0;
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      let status, data, networkCode;
      const timeout = AbortSignal.timeout(60000);
      try {
        const response = await request(url, {
          signal: AbortSignal.any([signal, timeout]),
        });
        if (response.ok) data = Buffer.from(await response.arrayBuffer());
        else status = response.status;
      } catch (error) {
        signal.throwIfAborted();
        networkCode = String(error.message).match(/net::(ERR_[A-Z_]+)/)?.[1];
        if (
          networkCode &&
          /^ERR_(CERT_|SSL_|BLOCKED_|ACCESS_DENIED)/.test(networkCode)
        )
          throw new DownloadError(networkCode + " · " + stage);
      }
      if (optional && [403, 404].includes(status)) {
        log(stage + " skipped HTTP " + status);
        return null;
      }
      if (data?.length) {
        if (attempt) {
          log(stage + " recovered");
          report("Connected · continuing…");
        }
        return data;
      }
      const problem = status
        ? "HTTP " + status
        : data
          ? stage.includes("segment")
            ? "Missing video segment"
            : "Empty playlist"
          : timeout.aborted
            ? "Request timed out"
            : networkCode || "Connection lost";
      log(stage + " attempt " + (attempt + 1) + " " + problem);
      if (status || data) {
        const transient = status === 408 || status === 429 || status >= 500;
        if (!transient || ++failures >= 4)
          throw new DownloadError(problem + " · " + stage);
      }
      const ms = Math.min(30000, 500 * 2 ** attempt);
      report(
        (status ? problem + " · retrying" : "Waiting for connection") + "…",
      );
      await pause(ms, undefined, { signal });
    }
  };
}

const digest = (value) => createHash("sha256").update(value).digest();
function cache(dir, id, tmp) {
  const folder = path.join(
    dir,
    ".game-saver-" + digest(String(id)).toString("hex").slice(0, 24),
  );
  return {
    async segment(part, index, fetch) {
      const url = new URL(part.segments[index]);
      const key = JSON.stringify([
        part.period,
        part.seconds,
        part.segments.length,
        index,
        url.origin,
        url.pathname,
        url.search,
      ]);
      const name = digest(key).toString("hex");
      const file = path.join(folder, name);
      try {
        const saved = await fs.readFile(file);
        const bytes = saved.subarray(32);
        if (bytes.length && digest(bytes).equals(saved.subarray(0, 32)))
          return { bytes, reused: true };
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      const bytes = await fetch();
      await fs.mkdir(folder, { recursive: true });
      const temp = path.join(tmp, name);
      await fs.writeFile(temp, Buffer.concat([digest(bytes), bytes]));
      await fs.rename(temp, file);
      return { bytes, reused: false };
    },
    async clear() {
      const entries = await fs.readdir(folder).catch((error) => {
        if (error.code === "ENOENT") return [];
        throw error;
      });
      for (const entry of entries) {
        if (/^[a-f0-9]{64}$/.test(entry))
          await fs.unlink(path.join(folder, entry));
      }
      if (entries.length) await fs.rmdir(folder);
    },
  };
}
module.exports = { DownloadError, reason, reader, cache };
