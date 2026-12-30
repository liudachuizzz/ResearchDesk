// Tasks belong to the open workbench. Switching papers or panels must not
// cancel a confirmed batch, change its model, or overwrite a newer correction.
export const isLayoutDone = (entry) =>
  !!entry && entry.complete !== false && entry.layoutVersion >= 2;

export function remainingPages(doc, current) {
  return doc.texts
    .map(({ page }) => page)
    .filter((page) => {
      const entry = doc.translations[page];
      // Keep whole-page, manually entered translations without block alignment.
      const machinePage =
        entry?.source &&
        entry.source !== "edited" &&
        Array.isArray(entry.missing);
      return (
        !entry || (!isLayoutDone(entry) && (!!entry.parts || !!machinePage))
      );
    })
    .sort((a, b) => (a === current ? -1 : b === current ? 1 : a - b));
}

export function createTranslationTasks() {
  const observers = new Set(),
    readers = new Map();
  let jobs = [];
  const publish = (list) => {
    jobs = list;
    for (const listener of observers) listener();
  };
  const get = (id) => jobs.find((job) => job.id === id);
  const update = (id, patch) =>
    publish(jobs.map((job) => (job.id === id ? { ...job, ...patch } : job)));
  return {
    snapshot: () => jobs,
    get,
    subscribe(listener) {
      observers.add(listener);
      return () => observers.delete(listener);
    },
    watch(id, receive) {
      const callbacks = readers.get(id) ?? new Set();
      callbacks.add(receive);
      readers.set(id, callbacks);
      return () => {
        callbacks.delete(receive);
        if (!callbacks.size) readers.delete(id);
      };
    },
    stop(id) {
      if (get(id)) update(id, { stopping: true });
    },
    async run(id, targets, options, send) {
      if (get(id)) throw Error("这篇论文正在翻译");
      if (!targets.length) return { incomplete: [], stopped: false };
      const incomplete = [];
      const total = targets.length;
      const config = structuredClone(options);
      publish([
        ...jobs,
        { id, page: targets[0].page, current: 1, total, stopping: false },
      ]);
      try {
        for (const [index, { page, old, selected }] of targets.entries()) {
          if (get(id).stopping) break;
          if (index) update(id, { page, current: index + 1 });
          let result;
          try {
            result = await send({
              ...config,
              paper: id,
              page,
              previous: old,
              segments: selected,
            });
          } catch (error) {
            // An unreadable page need not block the rest of the paper.
            // Conflicts, access and quota errors stop all subsequent requests.
            if (total === 1 || ![400, 422].includes(error.status)) throw error;
            incomplete.push(page);
            continue;
          }
          for (const receive of readers.get(id) ?? []) receive(page, result);
          if (result.skipped?.length || result.complete === false)
            incomplete.push(page);
        }
        return { incomplete, stopped: get(id).stopping };
      } finally {
        publish(jobs.filter((job) => job.id !== id));
      }
    },
  };
}

export const translationTasks = createTranslationTasks();
