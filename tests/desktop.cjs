const { _electron } = require(process.env.PW || "playwright");
(async () => {
  const app = await _electron.launch({
    executablePath:
      process.cwd() +
      "/dist/Game Saver-darwin-arm64/Game Saver.app/Contents/MacOS/Game Saver",
    timeout: 15000,
  });
  try {
    const page = await app.firstWindow();
    const dest = await app.evaluate(async ({ session, dialog }) => {
      const s = session.fromPartition("trace-account");
      const fs = process.getBuiltinModule("fs");
      const dest = fs.mkdtempSync(
        process.getBuiltinModule("os").tmpdir() + "/trace-flow-",
      );
      dialog.showOpenDialog = async () => ({ filePaths: [dest] });
      dialog.showSaveDialog = async () => ({ filePath: dest + "/report.txt" });
      const clip = process
        .getBuiltinModule("child_process")
        .execFileSync(process.resourcesPath + "/ffmpeg", [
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
      let blocked = false;
      const gate = new Promise(
        (resolve) => (globalThis.releaseDownloads = resolve),
      );
      globalThis.blockDownloads = () => {
        blocked = true;
      };
      const games = [1, 2, 3].map((id) => ({
        game_id: id,
        home_team: { title: "Green", name: "green" },
        away_team: { title: id === 3 ? "Yellow" : "Red" },
        webapp_storage_type: "wasabi",
        date: "2026-05-04",
      }));
      s.protocol.handle("https", async (req) => {
        const path = new URL(req.url).pathname;
        if (path === "/")
          return new Response("<p>Signed in</p>", {
            headers: { "content-type": "text/html" },
          });
        if (path.endsWith(".ts")) {
          if (blocked) await gate;
          return new Response(clip);
        }
        if (path.endsWith(".m3u8"))
          return path.includes("gamevideo1.")
            ? new Response("#EXTM3U\n#EXTINF:2,\nclip.ts")
            : new Response(null, { status: 404 });
        if (path.endsWith("/games"))
          await new Promise((resolve) => setTimeout(resolve, 750));
        const data = path.endsWith("/self")
          ? { user_id: 1 }
          : path.endsWith("/teams")
            ? [{ team_id: 1 }]
            : path.endsWith("/games")
              ? games
              : [];
        return Response.json({ success: true, data });
      });
      return dest;
    });
    page.setDefaultTimeout(10000);
    await page.click("#login");
    await page.locator("#loading").waitFor();
    await page.locator("#welcome").waitFor({ state: "hidden" });
    await page.getByText(/0 of 1 teams/).waitFor();
    await page.fill("#search", "Red");
    await page.click("#select");
    await page.click("#choose");
    await page.click("#download");
    await page.getByText("2 of 2 saved", { exact: false }).waitFor();
    const assert = require("node:assert/strict");
    assert.match(await page.innerText("#count"), /0 selected/);
    assert.equal(require("node:fs").readdirSync(dest).length, 2);
    const fs = require("node:fs");
    for (const f of fs.readdirSync(dest))
      fs.unlinkSync(require("node:path").join(dest, f));
    await app.evaluate(() => globalThis.blockDownloads());
    await page.click("#choose");
    await page.click("#select");
    await page.click("#download");
    await page.getByText(/2 active/).waitFor();
    await page.fill("#search", "Yellow");
    await page.check("#rows input");
    await page.getByRole("button", { name: /Add to queue/ }).click();
    await page.getByText(/1 queued/).waitFor();
    await page.fill("#search", "");
    await page.click("#select");
    assert.match(await page.innerText("#count"), /0 selected/);
    await app.evaluate(() => globalThis.releaseDownloads());
    await page.getByText("3 of 3 saved", { exact: false }).waitFor();
    assert.equal(fs.readdirSync(dest).length, 3);
    await page.click("#diagnostics");
    await page.getByText(/Diagnostics saved/).waitFor();
    const report = fs.readFileSync(dest + "/report.txt", "utf8");
    assert.match(report, /game 1 Saved/);
    assert.match(report, /MP4 duration/);
    assert.doesNotMatch(report, /Green|Yellow|Red|traceup|trace-flow/);
    fs.rmSync(dest, { recursive: true });
    await page.click("#logout");
    await page.locator("#login").waitFor();
  } finally {
    await app.close();
  }
})().catch((e) => {
  console.error(e.message.slice(0, 500));
  process.exit(1);
});
