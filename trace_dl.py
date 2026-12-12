#!/usr/bin/env python3
"""Download Trace full-game videos (all halves joined) into ~/trace-games/<team>/.

Usage: trace_dl.py games.json [--out DIR] [--jobs N] [--only GAME_ID ...]
Resumable: finished games are skipped; partial files are redone.
"""
import argparse, concurrent.futures as cf, datetime as dt, json, os, re, subprocess, sys, tempfile, threading, time, urllib.request, urllib.error
from zoneinfo import ZoneInfo

HOST = "https://go.traceup.com"
FFMPEG = os.path.expanduser("~/bin/ffmpeg")
FFPROBE = os.path.expanduser("~/bin/ffprobe")
PT = ZoneInfo("America/Los_Angeles")
lock = threading.Lock()
LOG = None


def log(msg):
    line = f"{dt.datetime.now():%Y-%m-%d %H:%M:%S} {msg}"
    with lock:
        print(line, flush=True)
        if LOG:
            with open(LOG, "a") as f:
                f.write(line + "\n")


def get(url):
    try:
        with urllib.request.urlopen(url, timeout=60) as r:
            return r.read().decode()
    except urllib.error.HTTPError as e:
        if e.code in (403, 404):
            return None
        raise


def clean(s):
    s = re.sub(r'[\\/:*?"<>|]+', "-", s.replace("’", "'")).strip()
    return re.sub(r"\s+", " ", s)


def game_date(iso):
    t = dt.datetime.fromisoformat(iso.replace("Z", "+00:00"))
    if t.time() == dt.time(0, 0):  # date-only entries: keep the stated date
        return t.date()
    return t.astimezone(PT).date()


def best_variant(master_url):
    """Return (variant_url, total_seconds) for the highest-bandwidth stream."""
    m = get(master_url)
    if not m or "#EXTM3U" not in m:
        return None
    base = master_url.rsplit("/", 1)[0]
    best, bw = None, -1
    lines = m.splitlines()
    for i, ln in enumerate(lines):
        if ln.startswith("#EXT-X-STREAM-INF"):
            b = int(re.search(r"BANDWIDTH=(\d+)", ln).group(1))
            uri = lines[i + 1].strip()
            if b > bw:
                best, bw = uri, b
    if best is None:  # master is itself a media playlist
        url, media = master_url, m
    else:
        url = best if best.startswith("http") else f"{base}/{best}"
        media = get(url)
        if not media:
            return None
    secs = sum(float(x) for x in re.findall(r"#EXTINF:([\d.]+)", media))
    return url, secs


def fetch_bytes(url, tries=6):
    """Return segment bytes, or None if the server says it doesn't exist (404/403 twice)."""
    gone = 0
    for t in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):
                gone += 1
                if gone >= 2:
                    return None
        except Exception:
            if t == tries - 1:
                raise
        time.sleep(3 * (t + 1))
    raise RuntimeError(f"gave up on {url}")


def fetch_segments(media_url, out_ts, threads=6):
    """Download the .ts segments of an HLS media playlist into out_ts, skipping ones missing on the server.

    Returns (n_segments, n_missing, missing_seconds)."""
    media = get(media_url)
    if not media:
        raise RuntimeError(f"playlist missing: {media_url}")
    if "#EXT-X-KEY" in media:
        raise RuntimeError("encrypted playlist not supported")
    base = media_url.rsplit("/", 1)[0]
    segs, dur = [], 0.0
    for ln in media.splitlines():
        ln = ln.strip()
        if ln.startswith("#EXTINF:"):
            dur = float(ln[8:].split(",")[0])
        elif ln and not ln.startswith("#"):
            segs.append((ln if ln.startswith("http") else f"{base}/{ln}", dur))
    missing, missing_secs = 0, 0.0
    with cf.ThreadPoolExecutor(threads) as ex, open(out_ts, "wb") as f:
        for (url, d), chunk in zip(segs, ex.map(fetch_bytes, [u for u, _ in segs])):  # map keeps order
            if chunk is None:
                missing += 1
                missing_secs += d
            else:
                f.write(chunk)
    return len(segs), missing, missing_secs


def probe_duration(path):
    out = subprocess.run([FFPROBE, "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
                         capture_output=True, text=True).stdout.strip()
    return float(out or 0)


def build_jobs(games, out):
    jobs, seen = [], set()
    for g in sorted(games, key=lambda x: x["full_date"]):
        team = clean(g["home_team"]["title"])
        opp = clean(g["away_team"]["title"])
        hs, as_ = g["home_team"]["score"], g["away_team"]["score"]
        score = f" {hs}-{as_} " if hs is not None and as_ is not None else " vs "
        name = f"{game_date(g['full_date'])} {team}{score}{opp}"
        if name in seen:
            name += f" [{g['game_id']}]"
        seen.add(name)
        jobs.append(dict(id=g["game_id"], base=HOST + g["base_path"].rstrip("/"),
                         path=os.path.join(out, team, name + ".mp4")))
    return jobs


def run(job):
    final = job["path"]
    if os.path.exists(final):
        return "skip"
    os.makedirs(os.path.dirname(final), exist_ok=True)
    halves = []
    for n in range(1, 7):
        v = best_variant(f"{job['base']}/gamevideo{n}.hls/game_video.m3u8")
        if v:
            halves.append(v)
    if not halves:
        log(f"NOVIDEO {job['id']} {os.path.basename(final)}")
        return "novideo"
    expected = sum(s for _, s in halves)
    with tempfile.TemporaryDirectory(dir=os.path.dirname(final), prefix=".tmp-") as tmp:
        parts, gaps = [], []
        for i, (url, secs) in enumerate(halves, 1):
            p = os.path.join(tmp, f"h{i}.mp4")
            for attempt in range(3):
                err, miss, miss_secs, nseg = "", 0, 0.0, 0
                try:
                    ts = os.path.join(tmp, f"h{i}.ts")
                    nseg, miss, miss_secs = fetch_segments(url, ts)
                    if miss == nseg:
                        os.remove(ts)
                        break  # whole half missing on the server
                    r = subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-y",
                                        "-i", ts, "-c", "copy", "-bsf:a", "aac_adtstoasc", p],
                                       capture_output=True, text=True)
                    os.remove(ts)
                    err = r.stderr[-200:]
                    ok = r.returncode == 0
                except Exception as e:
                    ok, err = False, repr(e)
                d = probe_duration(p) if os.path.exists(p) else 0
                if ok and d >= (secs - miss_secs) * 0.98:
                    break
                log(f"RETRY {job['id']} half {i} attempt {attempt + 1}: got {d:.0f}s of {secs:.0f}s {err!r}")
            else:
                log(f"FAIL {job['id']} half {i} {os.path.basename(final)}")
                return "fail"
            if miss:
                gaps.append(f"half {i}: {miss}/{nseg} pieces missing ({miss_secs / 60:.1f} min)")
            if miss == nseg:
                continue
            parts.append(p)
        if not parts:
            log(f"NOVIDEO {job['id']} all pieces missing {os.path.basename(final)}")
            return "novideo"
        expected -= sum(float(re.search(r"\(([\d.]+) min", g).group(1)) * 60 for g in gaps)
        tmpout = os.path.join(tmp, "joined.mp4")
        if len(parts) == 1:
            os.rename(parts[0], tmpout)
        else:
            lst = os.path.join(tmp, "list.txt")
            with open(lst, "w") as f:
                # concat list quoting: a ' inside the path is written as '\'' (e.g. "COS Women's Soccer")
                f.writelines("file '" + p.replace("'", "'\\''") + "'\n" for p in parts)
            r = subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0",
                                "-i", lst, "-c", "copy", "-movflags", "+faststart", tmpout], capture_output=True, text=True)
            if r.returncode != 0:
                log(f"FAIL {job['id']} join {r.stderr[-300:]!r}")
                return "fail"
        d = probe_duration(tmpout)
        if d < expected * 0.98:
            log(f"FAIL {job['id']} joined {d:.0f}s of {expected:.0f}s")
            return "fail"
        os.rename(tmpout, final)
    size = os.path.getsize(final) / 1e9
    if gaps:
        log(f"PARTIAL {job['id']} {os.path.basename(final)}: " + "; ".join(gaps))
        with lock, open(os.path.join(os.path.dirname(os.path.dirname(final)), "partial-games.txt"), "a") as f:
            f.write(f"{os.path.relpath(final, os.path.dirname(os.path.dirname(final)))}\t" + "; ".join(gaps) + "\n")
    log(f"OK {job['id']} {len(halves)} parts {d / 60:.1f} min {size:.2f} GB  {os.path.relpath(final, os.path.dirname(os.path.dirname(final)))}")
    return "ok"


def main():
    global LOG
    ap = argparse.ArgumentParser()
    ap.add_argument("games")
    ap.add_argument("--out", default=os.path.expanduser("~/trace-games"))
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--only", type=int, nargs="*")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    LOG = os.path.join(a.out, "download.log")
    import glob, shutil
    for stale in glob.glob(os.path.join(a.out, "*", ".tmp-*")):  # left behind by an interrupted run
        shutil.rmtree(stale, ignore_errors=True)
    jobs = build_jobs(json.load(open(a.games)), a.out)
    if a.only:
        jobs = [j for j in jobs if j["id"] in a.only]
    log(f"START {len(jobs)} games, {a.jobs} at a time")
    counts = {}
    with cf.ThreadPoolExecutor(a.jobs) as ex:
        futs = {ex.submit(run, j): j for j in jobs}
        for f in cf.as_completed(futs):
            try:
                res = f.result()
            except Exception as e:
                res = "fail"
                log(f"FAIL {futs[f]['id']} exception {e!r}")
            counts[res] = counts.get(res, 0) + 1
    log(f"DONE {counts}")


if __name__ == "__main__":
    main()
