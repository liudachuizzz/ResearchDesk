// Keep the latest document in memory until SQLite has acknowledged it.
// Consecutive edits to one paper merge, rich notes and drawings replace their previous snapshot.
export function createWrites(send, status, onError, delay = 250) {
  const entries = new Map();
  const report = () => {
    const failed = [...entries.values()].filter((e) => e.failed).length;
    status({ pending: entries.size - failed, failed });
  };
  const merge = (e, first, last) => (e.partial ? { ...first, ...last } : last);
  async function flush(key, e) {
    if (entries.get(key) !== e || e.running || e.failed) return;
    clearTimeout(e.timer);
    e.running = true;
    const value = e.value;
    e.changed = false;
    try {
      await send(key, value, e.partial);
      e.running = false;
      if (e.changed) {
        schedule(key, e);
      } else {
        entries.delete(key);
        e.resolve(true);
      }
    } catch (err) {
      e.running = false;
      e.failed = true;
      e.resolve(false);
      onError(err);
    }
    report();
  }
  const schedule = (key, e) => {
    if (e.running) return;
    clearTimeout(e.timer);
    if (e.delayed) e.timer = setTimeout(() => flush(key, e), delay);
    else void flush(key, e);
  };
  const resume = (e) => {
    e.failed = false;
    e.promise = new Promise((resolve) => {
      e.resolve = resolve;
    });
  };
  return {
    put(key, value, { partial = false, delayed = false } = {}) {
      let e = entries.get(key);
      if (!e) {
        e = { partial, delayed };
        entries.set(key, e);
        resume(e);
      } else if (e.failed) resume(e);
      e.value = merge(e, e.value, value);
      e.changed = true;
      schedule(key, e);
      report();
      return e.promise;
    },
    read(key, fallback) {
      return entries.has(key)
        ? Promise.resolve(entries.get(key).value)
        : fallback();
    },
    retry() {
      for (const [key, e] of entries) {
        if (!e.failed) continue;
        resume(e);
        void flush(key, e);
      }
      report();
    },
    async drain() {
      while (entries.size) {
        const batch = [...entries];
        for (const [key, e] of batch) void flush(key, e);
        const saved = await Promise.all(batch.map(([, e]) => e.promise));
        if (saved.includes(false)) return false;
      }
      return true;
    },
    flush() {
      for (const [key, e] of entries) void flush(key, e);
    },
  };
}
