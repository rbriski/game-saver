const test = require("node:test");
const assert = require("node:assert/strict");
const { DownloadQueue } = require("../downloads/queue");
test("fills open slots with later additions in order, even after a failure", async () => {
  const started = [],
    tasks = new Map();
  const queue = new DownloadQueue((id) => {
    started.push(id);
    return new Promise((resolve, reject) => tasks.set(id, { resolve, reject }));
  });
  const a = queue.add("a");
  const b = queue.add("b");
  const c = queue.add("c");
  assert.equal(queue.add("c"), c);
  assert.equal(queue.add("a"), a);
  assert.deepEqual(started, ["a", "b"]);
  tasks.get("b").reject(Error("connection lost"));
  await assert.rejects(b, /connection lost/);
  assert.deepEqual(started, ["a", "b", "c"]);
  const d = queue.add("d");
  tasks.get("c").resolve("Saved");
  await c;
  assert.deepEqual(started, ["a", "b", "c", "d"]);
  for (const id of ["a", "d"]) tasks.get(id).resolve("Saved");
  assert.deepEqual(await Promise.all([a, d]), ["Saved", "Saved"]);
  assert.equal(queue.busy, false);
});
test("stop cancels running and waiting jobs, then permits retries", async () => {
  const started = [];
  const queue = new DownloadQueue(
    (id, signal) =>
      new Promise((resolve) => {
        started.push(id);
        signal.addEventListener("abort", () => resolve("Stopped"));
      }),
  );
  const all = ["a", "b", "c"].map((id) => queue.add(id));
  queue.stop();
  assert.deepEqual(await Promise.all(all), ["Stopped", "Stopped", "Stopped"]);
  assert.deepEqual(started, ["a", "b"]);
  const retry = queue.add("c");
  assert.deepEqual(started, ["a", "b", "c"]);
  queue.stop();
  await retry;
  assert.equal(queue.busy, false);
});
