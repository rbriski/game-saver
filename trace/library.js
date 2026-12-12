const { pool } = require("../downloads/save");
function dateOf(raw) {
  if (!raw || isNaN(Date.parse(raw))) return "";
  if (raw.length === 10 || /T00:00:00/.test(raw)) return raw.slice(0, 10);
  return new Date(raw).toLocaleDateString("sv-SE", {
    timeZone: "America/Los_Angeles",
  });
}
async function library(get) {
  const user = await get("users/self");
  const teams = await get("users/self/teams");
  let failed = 0;
  const related = new Set();
  for (const type of ["child", "parent"]) {
    const rows = await get(
      "users/" + user.user_id + "/relations?relation_type=" + type,
    ).catch(() => []);
    for (const r of Object.values(rows || {})) {
      for (const id of [
        r.related_user?.user_id,
        r.user?.user_id,
        r.user_id,
        r.related_user_id,
      ]) {
        if (Number(id) > 0 && Number(id) !== Number(user.user_id))
          related.add(Number(id));
      }
    }
  }
  await pool([...related], 3, async (id) => {
    try {
      teams.push(...(await get("users/" + id + "/teams")));
    } catch {
      failed++;
    }
  });
  const games = new Map();
  const ids = new Set(
    teams
      .map((t) => t.team_id ?? t.team?.team_id)
      .filter((id) => Number(id) > 0),
  );
  await pool([...ids], 3, async (id) => {
    try {
      for (const g of Object.values(await get("teams/" + id + "/games"))) {
        const date = dateOf(g.full_date || g.date);
        if (
          !date ||
          !/^\d+$/.test(g.game_id) ||
          !/^\/[^/]/.test(g.base_path || "")
        )
          continue;
        const home = g.home_team?.title || g.home_team?.name || "Home";
        const away = g.away_team?.title || g.away_team?.name || "Away";
        const key = String(g.game_id);
        const score = [g.home_team?.score, g.away_team?.score];
        games.set(key, {
          id: key,
          date,
          home,
          away,
          score: score.every((x) => x != null) ? score.join(" – ") : "vs",
          base: g.base_path.replace(/\/+$/, ""),
        });
      }
    } catch {
      failed++;
    }
  });
  return {
    games: [...games.values()].sort((a, b) => b.date.localeCompare(a.date)),
    failed,
  };
}
module.exports = { library };
