const el = (id) => document.getElementById(id);
let games = [],
  visible = [],
  busy = false;
const selected = new Set(),
  outputs = new Map(),
  statuses = new Map();
function count() {
  el("count").textContent =
    visible.length +
    " of " +
    games.length +
    " games • " +
    selected.size +
    " selected";
  el("download").textContent =
    "Download" + (selected.size ? " (" + selected.size + ")" : "");
  el("download").disabled = busy || !selected.size;
}
function render() {
  const words = el("search").value.trim().toLowerCase().split(/\s+/);
  visible = games.filter(
    (g) =>
      g.date.startsWith(el("season").value) &&
      words.every((w) =>
        (g.date + " " + g.home + " " + g.away).toLowerCase().includes(w),
      ),
  );
  outputs.clear();
  el("rows").replaceChildren(
    ...visible.map((g) => {
      const row = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = selected.has(g.id);
      box.disabled = busy;
      box.onchange = () => {
        if (box.checked) selected.add(g.id);
        else selected.delete(g.id);
        count();
      };
      const date = document.createElement("time"),
        teams = document.createElement("strong"),
        out = document.createElement("output");
      date.textContent = g.date;
      teams.textContent = g.home + "  " + g.score + "  " + g.away;
      out.textContent = statuses.get(g.id) || "";
      outputs.set(g.id, out);
      row.append(box, date, teams, out);
      return row;
    }),
  );
  count();
}
el("search").oninput = el("season").onchange = render;
el("select").onclick = () => {
  visible.forEach((g) => selected.add(g.id));
  render();
};
el("clear").onclick = () => {
  selected.clear();
  render();
};
function status(id, s) {
  statuses.set(id, s);
  if (outputs.has(id)) outputs.get(id).textContent = s;
}
window.saver.onStatus((id, s) => {
  if (id === null) {
    el("stage").textContent = "Loading your games";
    el("detail").textContent = s;
    return;
  }
  if (busy && !finished.has(id)) status(id, s);
});
const finished = new Set();
async function run(name) {
  const ids = [...selected];
  const downloading = name === "download";
  busy = true;
  const loading = name === "login" || name === "refresh";
  if (loading) {
    el("welcome").hidden = el("library").hidden = true;
    el("loading").hidden = false;
    el("stage").textContent =
      name === "login" ? "Signing in to Trace" : "Loading your games";
    el("detail").textContent =
      name === "login"
        ? "Finish signing in in the Trace window."
        : "Finding your teams…";
  }
  for (const b of document.querySelectorAll("button"))
    b.disabled = !["stop", "open"].includes(b.id);
  el("stop").hidden = !downloading;
  el("download").hidden = downloading;
  if (downloading) {
    finished.clear();
    ids.forEach((id) => status(id, "Queued"));
  }
  render();
  const notice = el("notice");
  notice.textContent =
    {
      download: "Saving up to two games at once. Keep Game Saver open.",
    }[name] || "";
  try {
    const data = await window.saver.action(name, ids);
    notice.textContent = data.error || "";
    if (data.dir) {
      el("folder").textContent = data.dir;
      el("folder").title = data.dir;
    }
    if (data.games || data.signedOut) {
      games = data.games || [];
      selected.clear();
      statuses.clear();
      el("search").value = "";
      el("season").replaceChildren(
        new Option("All years", ""),
        ...[...new Set(games.map((g) => g.date.slice(0, 4)))].map(
          (y) => new Option(y, y),
        ),
      );
      el("welcome").hidden = !!data.games;
      el("account").hidden = el("library").hidden = !data.games;
      if (data.games) {
        const messages = [
          data.teamCount
            ? data.teamCount +
              " " +
              (data.teamCount === 1 ? "team" : "teams") +
              " found."
            : "No teams found for this account.",
        ];
        if (data.unavailable)
          messages.push(
            data.unavailable + " game records unavailable or still processing.",
          );
        if (data.failed)
          messages.push("Some lookups failed. Try Refresh games.");
        else if (data.teamCount && !games.length)
          messages.push("No games ready to download.");
        notice.textContent = messages.join(" ");
      }
    }
    if (name === "choose" && !data.error) statuses.clear();
    if (downloading && !data.error) {
      for (const id of ids) {
        finished.add(id);
        status(id, data.results[id]);
        if (["Saved", "Already saved"].includes(data.results[id]))
          selected.delete(id);
      }
      notice.textContent =
        ids.length -
        selected.size +
        " of " +
        ids.length +
        " saved or already on disk." +
        (selected.size
          ? " Unfinished games remain selected for retry."
          : " Click Open folder to watch.");
    }
  } catch {
    notice.textContent = "Something went wrong. Please try again.";
  } finally {
    if (loading) {
      el("loading").hidden = true;
      el("welcome").hidden = !el("account").hidden;
      el("library").hidden = el("account").hidden;
    }
    busy = false;
    for (const b of document.querySelectorAll("button")) b.disabled = false;
    el("stop").hidden = true;
    el("download").hidden = false;
    render();
  }
}
for (const name of ["login", "logout", "refresh", "choose", "download"])
  el(name).onclick = () => run(name);
el("open").onclick = async () => {
  const result = await window.saver.action("open");
  if (result?.error) el("notice").textContent = result.error;
};
el("stop").onclick = () => {
  el("stop").disabled = true;
  el("notice").textContent = "Stopping…";
  window.saver.action("stop");
};
