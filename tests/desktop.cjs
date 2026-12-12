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
      const games = [1, 2, 3].map((id) => ({
        game_id: id,
        home_team: { title: "Green" },
        away_team: { title: id === 3 ? "Yellow" : "Red" },
        base_path: "/api/teams/" + id,
        full_date: "2026-05-04",
      }));
      s.protocol.handle("https", (req) => {
        const path = new URL(req.url).pathname;
        if (path === "/")
          return new Response("<p>Signed in</p>", {
            headers: { "content-type": "text/html" },
          });
        if (path.endsWith(".ts")) return new Response(clip);
        if (path.endsWith(".m3u8"))
          return path.includes("gamevideo1.")
            ? new Response("#EXTM3U\n#EXTINF:2,\nclip.ts")
            : new Response(null, { status: 404 });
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
    await page.fill("#search", "Red");
    await page.click("#select");
    await page.click("#choose");
    await page.click("#download");
    await page.getByText("2 of 2 saved", { exact: false }).waitFor();
    const assert = require("node:assert/strict");
    assert.match(await page.innerText("#count"), /0 selected/);
    assert.equal(require("node:fs").readdirSync(dest).length, 2);
    require("node:fs").rmSync(dest, { recursive: true });
    await page.click("#logout");
    await page.locator("#login").waitFor();
  } finally {
    await app.close();
  }
})().catch((e) => {
  console.error(e.message.slice(0, 500));
  process.exit(1);
});
