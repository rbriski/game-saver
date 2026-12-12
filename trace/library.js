const { pool } = require("../downloads/save");
function dateOf(raw) {
  if (!raw || isNaN(Date.parse(raw))) return "";
  if (raw.length === 10 || /T00:00:00/.test(raw)) return raw.slice(0, 10);
  return new Date(raw).toLocaleDateString("sv-SE", {
    timeZone: "America/Los_Angeles",
  });
}
function videoBase(g) {
  if (/^\/[^/]/.test(g.base_path || "")) return g.base_path.replace(/\/+$/, "");
  const name = g.home_team?.name;
  if (!name || name === "." || name === "..") return null;
  const slug = encodeURIComponent(name);
  // Trace uses the original unprefixed route in us-east-1.
  if (
    g.region !== "us-east-1" &&
    /^[a-z]{2}(?:-[a-z]+)+-\d+$/.test(g.region) &&
    /^[a-z0-9_-]+$/i.test(g.sport_type || "")
  ) {
    const store = g.webapp_storage_type === "s3" ? "qaapi" : "api";
    return `/${g.region}/${g.sport_type}/${store}/teams/${slug}/games/${slug}-${g.game_id}`;
  }
  const host =
    g.webapp_storage_type === "s3" ? "https://qaapi.go.traceup.com" : "";
  const sport = g.sport_type === "baseball" ? "/baseball" : "";
  return (
    host + sport + "/api/teams/" + slug + "/games/" + slug + "-" + g.game_id
  );
}
async function library(get, report = () => {}) {
  report("Finding your teams…");
  const user = await get("users/self");
  const teams = await get("users/self/teams");
  let failed = 0;
  let unavailable = 0,
    done = 0;
  const related = new Set();
  for (const type of ["child", "parent"]) {
    const rows = await get(
      "users/" + user.user_id + "/relations?relation_type=" + type,
    ).catch(() => {
      failed++;
      return [];
    });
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
  function update() {
    report(
      "Checked " +
        done +
        " of " +
        ids.size +
        " teams • " +
        games.size +
        " games found",
    );
  }
  update();
  await pool([...ids], 3, async (id) => {
    try {
      for (const g of Object.values(await get("teams/" + id + "/games"))) {
        const date = dateOf(g.full_date || g.date);
        const base = videoBase(g);
        if (
          !date ||
          !/^\d+$/.test(g.game_id) ||
          !base ||
          (g.webapp_ready != null && Number(g.webapp_ready) === 0)
        ) {
          unavailable++;
          continue;
        }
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
          base,
        });
      }
    } catch {
      failed++;
    } finally {
      done++;
      update();
    }
  });
  return {
    unavailable,
    teamCount: ids.size,
    games: [...games.values()].sort((a, b) => b.date.localeCompare(a.date)),
    failed,
  };
}
module.exports = { library };
