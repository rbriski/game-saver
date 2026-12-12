const test = require("node:test");
const assert = require("node:assert/strict");
const { library } = require("../trace/library");
const { playlist, pool, filename } = require("../downloads/save");
test("lists a linked child’s games once and reports a failing team", async () => {
  const game = {
    game_id: 42,
    full_date: "2026-06-23T01:00:00Z",
    home_team: { title: "Blue" },
    away_team: { title: "Red" },
    base_path: "/api/teams/blue",
  };
  const data = {
    "users/self": { user_id: 1 },
    "users/self/teams": [{ team_id: 2 }],
    "users/1/relations?relation_type=child": [{ related_user: { user_id: 3 } }],
    "users/1/relations?relation_type=parent": [],
    "users/3/teams": [{ team_id: 4 }],
    "teams/4/games": [game, game],
  };
  const result = await library(async (path) => {
    if (!data[path]) throw Error();
    return data[path];
  });
  assert.equal(result.failed, 1);
  assert.deepEqual(
    result.games.map((g) => [g.id, g.date, g.home, g.away]),
    [["42", "2026-06-22", "Blue", "Red"]],
  );
});
test("chooses highest bandwidth and resolves paths in order", () => {
  const url = "https://go.traceup.com/a/list";
  assert.equal(
    playlist(
      url,
      "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=9\na\n#EXT-X-STREAM-INF:BANDWIDTH=10\nb",
    ).variant,
    "https://go.traceup.com/a/b",
  );
  assert.deepEqual(
    playlist(url, "#EXTM3U\n#EXTINF:4,\nc\n#EXTINF:2,\n/d").segments,
    ["https://go.traceup.com/a/c", "https://go.traceup.com/d"],
  );
  for (const line of [
    "#EXT-X-KEY:METHOD=AES-128",
    "file:///etc/passwd",
    "https://example.org/o",
  ])
    assert.throws(() => playlist(url, "#EXTM3U\n" + line));
});
test("safe unique Windows file names", () => {
  const game = { home: "../CON", away: "A:B", date: "2026-01-01", id: "10" };
  assert.doesNotMatch(filename(game), /[\\/:]/);
  assert.notEqual(filename(game), filename({ ...game, id: "11" }));
});
test("bounded parallel work", async () => {
  let active = 0,
    peak = 0,
    total = 0;
  await pool([1, 2, 3, 4], 2, async (n) => {
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setImmediate(resolve));
    active--;
    total += n;
  });
  assert.equal(peak, 2);
  assert.equal(total, 10);
});
test("builds Trace team video paths and reports loading progress across teams", async () => {
  const games = [
    {
      game_id: 12,
      date: "2023-03-04",
      home_team: { name: "blue", title: "Blue" },
      webapp_ready: 1,
      webapp_storage_type: "wasabi",
    },
    {
      game_id: 14,
      date: "2023-04-04",
      home_team: { name: "gold" },
      webapp_ready: 1,
      webapp_storage_type: "s3",
    },
  ];
  const responses = {
    "users/self": { user_id: 1 },
    "users/self/teams": [{ team_id: 2 }, { team_id: 3 }],
    "teams/2/games": [games[0], { ...games[0], game_id: 13, webapp_ready: 0 }],
    "teams/3/games": [games[1]],
  };
  const progress = [];
  const result = await library(
    async (path) => responses[path] || [],
    (msg) => progress.push(msg),
  );
  assert.deepEqual(
    result.games.map((g) => g.base),
    [
      "https://qaapi.go.traceup.com/api/teams/gold/games/gold-14",
      "/api/teams/blue/games/blue-12",
    ],
  );
  assert.equal(result.unavailable, 1);
  assert.equal(result.teamCount, 2);
  assert.match(progress.at(-1), /2 of 2 teams/);
});
test("regional games use the Trace player path for both storage types", async () => {
  const data = {
    "users/self": { user_id: 1 },
    "users/self/teams": [{ team_id: 1 }],
    "teams/1/games": ["s3", "wasabi", "wasabi"].map((storage, i) => ({
      game_id: 21 + i,
      date: "2026-12-09",
      region: ["us-east-2", "us-west-2", "us-east-1"][i],
      sport_type: "soccer",
      webapp_storage_type: storage,
      home_team: { name: "blue" },
    })),
  };
  const result = await library(async (p) => data[p] || []);
  assert.deepEqual(
    result.games.map((g) => g.base),
    [
      "/us-east-2/soccer/qaapi/teams/blue/games/blue-21",
      "/us-west-2/soccer/api/teams/blue/games/blue-22",
      "/api/teams/blue/games/blue-23",
    ],
  );
});
