// "On this phone only": the db in localStorage, seeded from ../restaurants.json.
import { parseDb, seedDb, serialize, StoreError } from '../core.js';

export const LOCAL_KEY = 'restaurants:db:v2';
const SEED = new URL('../../restaurants.json', import.meta.url);

export function createLocalBackend({ storage, fetch, seedUrl = SEED }) {
  let current = null;
  let seeding = null; // loads that start together share one fetch of the seed

  // undefined: the storage cannot be read. A damaged db throws and is left where it is.
  function stored() {
    let text;
    try {
      text = storage.getItem(LOCAL_KEY);
    } catch {
      return undefined;
    }
    if (text === null || text === undefined) return null;
    try {
      return parseDb(text);
    } catch {
      throw new StoreError('failed', 'The list saved on this phone is damaged. It has been left as it is.');
    }
  }

  async function seed() {
    try {
      const res = await fetch(seedUrl, { cache: 'no-cache' });
      if (!res.ok) throw new Error('status');
      return seedDb(await res.json());
    } catch {
      throw new StoreError('failed', 'Could not load the list. Check your connection.');
    }
  }

  async function load() {
    const found = stored();
    if (found) return (current = found);
    if (current) return current;
    seeding ??= seed().finally(() => {
      seeding = null;
    });
    const fresh = await seeding;
    // Another load, or another tab, may have installed and changed a list while the seed was on its way.
    const late = stored();
    if (late) return (current = late);
    if (current) return current;
    current = fresh;
    if (late === null) {
      try {
        storage.setItem(LOCAL_KEY, serialize(current));
      } catch {
        // Reading still works; the first change will report it.
      }
    }
    return current;
  }

  return {
    mode: 'local',
    cached: () => null,
    current: () => current,
    load,
    async commit(change) {
      const base = await load();
      const { db, result } = change(base);
      if (db !== base) {
        try {
          storage.setItem(LOCAL_KEY, serialize(db));
        } catch {
          throw new StoreError('failed', 'This phone could not save. Its storage is full or blocked.');
        }
        current = db;
      }
      return { db, result };
    },
  };
}
