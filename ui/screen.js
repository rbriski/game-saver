const el = (id) => document.getElementById(id);
let games = [],
  visible = [],
  busy = false;
const selected = new Set(),
  outputs = new Map(),
  statuses = new Map();
const pending = new Set(),
  active = new Set(),
  unfinished = new Set();
let total = 0,
  saved = 0,
  stopping = false;
function count() {
  el("count").textContent =
    visible.length +
    " of " +
    games.length +
    " games • " +
    selected.size +
    " selected";
  el("download").textContent =
    (pending.size ? "Add to queue" : "Download") +
    (selected.size ? " (" + selected.size + ")" : "");
  el("download").disabled = busy || stopping || !selected.size;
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
      box.disabled = busy || pending.has(g.id);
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
  visible.forEach((g) => {
    if (!pending.has(g.id)) selected.add(g.id);
  });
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
  if (!pending.has(id)) return;
  status(id, s);
  if (!active.has(id)) {
    active.add(id);
    queueSummary();
  }
});
function queueSummary() {
  const running = pending.size > 0;
  for (const id of ["choose", "refresh", "logout"]) el(id).disabled = running;
  el("stop").hidden = !running;
  el("stop").disabled = stopping;
  el("notice").textContent = running
    ? stopping
      ? "Stopping downloads…"
      : active.size +
        " active • " +
        (pending.size - active.size) +
        " queued • " +
        saved +
        " saved • " +
        unfinished.size +
        " unfinished"
    : saved +
      " of " +
      total +
      " saved or already on disk." +
      (unfinished.size
        ? " Unfinished games remain selected for retry."
        : " Click Open folder to watch.");
  count();
}
async function download(id) {
  let result;
  try {
    result = await window.saver.action("download", id);
  } catch {
    result = "App communication failed";
  }
  pending.delete(id);
  active.delete(id);
  status(
    id,
    typeof result === "string"
      ? result
      : result?.error || "App communication failed",
  );
  if (["Saved", "Already saved"].includes(result)) saved++;
  else unfinished.add(id);
  if (!pending.size) {
    stopping = false;
    for (const failed of unfinished) selected.add(failed);
    render();
  } else if (outputs.has(id)) {
    outputs.get(id).parentElement.querySelector("input").disabled = false;
  }
  queueSummary();
}
el("download").onclick = () => {
  if (!pending.size) {
    total = saved = 0;
    unfinished.clear();
  }
  const ids = [...selected];
  selected.clear();
  for (const id of ids) {
    if (!unfinished.delete(id)) total++;
    pending.add(id);
    status(id, "Queued");
  }
  render();
  queueSummary();
  ids.forEach(download);
};
async function run(name) {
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
  render();
  const notice = el("notice");
  notice.textContent = "";
  try {
    const data = await window.saver.action(name);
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

    render();
  }
}
for (const name of ["login", "logout", "refresh", "choose"])
  el(name).onclick = () => run(name);
el("open").onclick = async () => {
  const result = await window.saver.action("open");
  if (result?.error) el("notice").textContent = result.error;
};
el("stop").onclick = () => {
  stopping = true;
  queueSummary();
  window.saver.action("stop");
};

el("diagnostics").onclick = async () => {
  const result = await window.saver.action("diagnostics");
  if (result?.saved)
    el("notice").textContent =
      "Diagnostics saved. Review the text file before sharing.";
  if (result?.error) el("notice").textContent = result.error;
};
