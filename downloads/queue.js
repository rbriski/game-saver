class DownloadQueue {
  constructor(work) {
    this.work = work;
    this.jobs = new Map();
    this.waiting = [];
    this.active = new Map();
  }
  get busy() {
    return this.jobs.size > 0;
  }
  add(id) {
    if (this.jobs.has(id)) return this.jobs.get(id);
    const promise = new Promise((resolve, reject) => {
      this.waiting.push({ id, resolve, reject });
    });
    this.jobs.set(id, promise);
    this.fill();
    return promise;
  }
  fill() {
    while (this.active.size < 2 && this.waiting.length)
      this.start(this.waiting.shift());
  }
  async start({ id, resolve, reject }) {
    const controller = new AbortController();
    this.active.set(id, controller);
    try {
      resolve(await this.work(id, controller.signal));
    } catch (error) {
      reject(error);
    } finally {
      this.active.delete(id);
      this.jobs.delete(id);
      this.fill();
    }
  }
  stop() {
    for (const { id, resolve } of this.waiting.splice(0)) {
      this.jobs.delete(id);
      resolve("Stopped");
    }
    for (const controller of this.active.values()) controller.abort();
  }
}
module.exports = { DownloadQueue };
