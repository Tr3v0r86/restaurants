// What this phone alone remembers: filters, ticks, not-tonight, list order. Never shared.
import { today } from './dates.js';

export const PREFS_KEY = 'restaurants:prefs:v2';
const V1_TICKS = 'restaurants:unticked:v1';

export const ORDERS = ['newest', 'name', 'keen'];

export const noFilters = () => ({ q: '', keen: null, been: null, areas: [], cuisines: [], prices: [], occasions: [] });

const strings = (value) => (Array.isArray(value) ? value.filter((v) => typeof v === 'string') : []);

function cleanFilters(f = {}) {
  return {
    q: typeof f.q === 'string' ? f.q : '',
    keen: ['both', 'a', 'b'].includes(f.keen) ? f.keen : null,
    been: ['new', 'been'].includes(f.been) ? f.been : null,
    areas: strings(f.areas),
    cuisines: strings(f.cuisines),
    prices: Array.isArray(f.prices) ? f.prices.filter((p) => [1, 2, 3, 4].includes(p)) : [],
    occasions: strings(f.occasions),
  };
}

export function createPrefs({ storage, clock = () => Date.now() } = {}) {
  const read = (key) => {
    try {
      return JSON.parse(storage.getItem(key));
    } catch {
      return null;
    }
  };
  const saved = read(PREFS_KEY);
  // v1 kept the UNticked ids; they carry over once.
  const unticked = new Set(strings(saved ? saved.unticked : read(V1_TICKS)));
  let filters = cleanFilters(saved?.filters);
  let order = ORDERS.includes(saved?.order) ? saved.order : 'newest';
  // Both of these last for one Bangkok day.
  let skipped = { day: saved?.skipped?.day ?? null, ids: strings(saved?.skipped?.ids) };
  let shortlist = { day: saved?.shortlist?.day ?? null, ids: strings(saved?.shortlist?.ids) };
  const listeners = new Set();

  const day = () => today(clock());
  const write = () => {
    try {
      storage.setItem(PREFS_KEY, JSON.stringify({ filters, order, unticked: [...unticked], skipped, shortlist }));
    } catch {
      // Then they live in memory until the page closes.
    }
  };
  const changed = () => {
    write();
    for (const fn of [...listeners]) fn();
  };
  if (!saved) write();

  const skippedToday = () => (skipped.day === day() ? skipped.ids : []);

  return {
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    get filters() {
      return structuredClone(filters);
    },
    setFilters(patch) {
      filters = cleanFilters({ ...filters, ...patch });
      changed();
    },
    clearFilters() {
      filters = noFilters();
      shortlist = { day: null, ids: [] };
      changed();
    },
    get order() {
      return order;
    },
    set order(next) {
      if (!ORDERS.includes(next)) return;
      order = next;
      changed();
    },
    isTicked: (id) => !unticked.has(id),
    setTicked(ids, on) {
      for (const id of [ids].flat()) {
        if (on) unticked.delete(id);
        else unticked.add(id);
      }
      changed();
    },
    get notTonight() {
      return new Set(skippedToday());
    },
    setNotTonight(ids, on) {
      const set = new Set(skippedToday());
      for (const id of [ids].flat()) {
        if (on) set.add(id);
        else set.delete(id);
      }
      skipped = { day: day(), ids: [...set] };
      changed();
    },
    /** The places tonight's shortlist put on the wheel, or an empty list. */
    get fromShortlist() {
      return shortlist.day === day() ? [...shortlist.ids] : [];
    },
    set fromShortlist(ids) {
      shortlist = { day: day(), ids: strings(ids) };
      changed();
    },
    /** Clears filters, ticks and not-tonights. */
    startOver() {
      unticked.clear();
      skipped = { day: null, ids: [] };
      this.clearFilters();
    },
  };
}
