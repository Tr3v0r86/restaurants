const KEY = 'restaurants:unticked:v1';

function read(storage) {
  try {
    const ids = JSON.parse(storage.getItem(KEY) ?? '[]');
    return new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Ticks are stored as the UNticked ids, so new restaurants start ticked. */
export function createSelection(storage) {
  const unticked = read(storage);
  const save = () => {
    try {
      storage.setItem(KEY, JSON.stringify([...unticked]));
    } catch {
      // Ticks then live only in memory.
    }
  };
  const ticked = (list) => list.filter((r) => !unticked.has(r.id));
  const state = (list) => {
    const count = ticked(list).length;
    if (count === 0) return 'none';
    return count === list.length ? 'all' : 'mixed';
  };
  return {
    ticked,
    state,
    isTicked: (id) => !unticked.has(id),
    set(id, on) {
      if (on) unticked.delete(id);
      else unticked.add(id);
      save();
    },
    toggleAll(list) {
      const clear = state(list) === 'all';
      for (const { id } of list) {
        if (clear) unticked.add(id);
        else unticked.delete(id);
      }
      save();
    },
  };
}
