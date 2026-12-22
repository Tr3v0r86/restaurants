// Pure: what matches, what is on the wheel, the order, and the words about a place. Shared by wheel and list.
import { liveVisits, PENDING_NAME } from './core.js';
import { addDays, formatDate, tonight, upcomingPlans } from './dates.js';

export const PRICE_HINTS = ['', 'under 300', '300 to 700', '700 to 1,500', 'over 1,500'];
export const baht = (price) => '฿'.repeat(price ?? 0);

/** Ignores case and Latin accents. Thai marks are letters and stay. */
export const fold = (text) => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLocaleLowerCase('en').replace(/\s+/g, ' ').trim();

export const hasName = (place) => place.name !== PENDING_NAME;
const isBeen = (db, id) => db.visits.some((v) => v.placeId === id && !v.removedAt);

function searchable(place) {
  return fold([hasName(place) ? place.name : '', place.area, ...place.cuisines, ...place.occasions, place.note].filter(Boolean).join('\n'));
}

const anyOf = (chosen, values) => !chosen.length || values.some((v) => chosen.some((c) => fold(c) === fold(v)));

export function matches(db, place, f) {
  if (f.q && !searchable(place).includes(fold(f.q))) return false;
  if (f.keen === 'both' && !(place.keen.includes('a') && place.keen.includes('b'))) return false;
  if ((f.keen === 'a' || f.keen === 'b') && !place.keen.includes(f.keen)) return false;
  if (f.been && isBeen(db, place.id) !== (f.been === 'been')) return false;
  if (!anyOf(f.areas, place.area ? [place.area] : [])) return false;
  if (!anyOf(f.cuisines, place.cuisines)) return false;
  if (!anyOf(f.occasions, place.occasions)) return false;
  return !f.prices.length || f.prices.includes(place.price);
}

export const livePlacesOf = (db) => db.places.filter((p) => !p.removedAt);
export const matching = (db, f) => livePlacesOf(db).filter((p) => matches(db, p, f));

export const isFiltered = (f) => !!(f.q || f.keen || f.been || f.areas.length || f.cuisines.length || f.prices.length || f.occasions.length);

/**
 * The filters that have no chip of their own, one chip per group: {key, label, clear}.
 * search adds the search text, for Tonight where there is no search box.
 */
export function filterChips(f, name, { search = false } = {}) {
  const chips = [];
  if (f.keen === 'a' || f.keen === 'b') chips.push({ key: 'keen', label: `${name(f.keen)} is keen`, clear: { keen: null } });
  if (f.areas.length) chips.push({ key: 'areas', label: f.areas.join(' or '), clear: { areas: [] } });
  if (f.cuisines.length) chips.push({ key: 'cuisines', label: f.cuisines.join(' or '), clear: { cuisines: [] } });
  if (f.prices.length) chips.push({ key: 'prices', label: [...f.prices].sort().map(baht).join(' or '), clear: { prices: [] } });
  if (f.occasions.length) chips.push({ key: 'occasions', label: f.occasions.join(' or '), clear: { occasions: [] } });
  if (search && f.q) chips.push({ key: 'q', label: `Matching “${f.q}”`, clear: { q: '' } });
  return chips;
}

/** The number on the Filter chip: how many groups the sheet has set. */
export const sheetCount = (f) => filterChips(f, () => '').length;

/** Values in use, most used first, with counts. */
export function inUse(places, pick) {
  const seen = new Map();
  for (const place of places) {
    for (const value of [pick(place)].flat()) {
      if (value === null || value === undefined || value === '') continue;
      const key = typeof value === 'string' ? fold(value) : value;
      const entry = seen.get(key) ?? { value, count: 0 };
      entry.count++;
      seen.set(key, entry);
    }
  }
  return [...seen.values()].sort((a, b) => b.count - a.count || String(a.value).localeCompare(String(b.value)));
}

/** "4 places have no cuisine yet and are left out." or ''. */
export function leftOut(places, chosen, pick, what) {
  if (!chosen.length) return '';
  const n = places.filter((p) => ![pick(p)].flat().some((v) => v !== null && v !== undefined && v !== '')).length;
  if (!n) return '';
  return n === 1 ? `1 place has no ${what} yet and is left out.` : `${n} places have no ${what} yet and are left out.`;
}

/** Newest first keeps the list's own order where the times are the same or unknown. */
export function sortPlaces(places, order) {
  const byNewest = (a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '');
  const both = (p) => (p.keen.length === 2 ? 1 : 0);
  const out = [...places];
  if (order === 'name') out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  else if (order === 'keen') out.sort((a, b) => both(b) - both(a) || byNewest(a, b));
  else out.sort(byNewest);
  return out;
}

/**
 * What the wheel holds. `listed` is what the filters leave in (and has a name); `on` is on the wheel.
 * prefs supplies filters, ticks, not-tonight and the shortlist.
 */
export function wheelSet(db, prefs) {
  const named = livePlacesOf(db).filter(hasName);
  const only = new Set(prefs.fromShortlist);
  const picked = named.filter((p) => only.has(p.id));
  const filters = prefs.filters;
  const listed = picked.length ? picked : named.filter((p) => matches(db, p, filters));
  const skipped = prefs.notTonight;
  const ticked = (p) => prefs.isTicked(p.id);
  const on = listed.filter((p) => !skipped.has(p.id) && ticked(p));
  return {
    named,
    listed,
    on,
    hidden: named.length - listed.length,
    out: listed.filter((p) => skipped.has(p.id)),
    unticked: listed.filter((p) => !skipped.has(p.id) && !ticked(p)),
    shortlist: picked.length > 0,
  };
}

const places = (n) => (n === 1 ? '1 place' : `${n} places`);
export const wheelCountLabel = (on, total) => (on === total ? `${places(on)} on the wheel` : `${on} of ${total} on the wheel`);
export const countOf = places;

// ---- words ----

export function placeMeta(place) {
  const words = [place.area, place.cuisines.join(', ')].filter(Boolean).join(', ');
  // A no-break space, so the price never stands alone on a line.
  return [words, baht(place.price)].filter(Boolean).join(',\u00A0');
}

/** "Tonight", "Tomorrow", "Fri 25 Dec". */
export function planDay(date, now) {
  if (date === tonight(now)) return 'Tonight';
  return formatDate(date, now);
}

export const planWhen = (plan, now) => [planDay(plan.date, now), plan.time].filter(Boolean).join(', ');

export const lastVisit = (db, placeId) =>
  liveVisits(db).filter((v) => v.placeId === placeId).sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;

/** The other person's score stays covered until mine is saved. */
export function scores(visit, name, me) {
  const mine = visit.reviews[me];
  return ['a', 'b']
    .filter((p) => visit.reviews[p] && (p === me || mine))
    .map((p) => `${name(p)} ${visit.reviews[p].rating}`);
}

export function beenText(db, placeId, name, me) {
  const n = liveVisits(db).filter((v) => v.placeId === placeId).length;
  if (!n) return '';
  const times = n === 1 ? 'Been once' : n === 2 ? 'Been twice' : `Been ${n} times`;
  return [times, ...scores(lastVisit(db, placeId), name, me)].join(', ');
}

export const keenText = (place, name) =>
  place.keen.length === 2 ? 'Both keen' : place.keen.length === 1 ? `${name(place.keen[0])} is keen` : '';

/** Line 3 of a place row: the first that applies. */
export function placeStatus(db, place, { now, name, me }) {
  if (place.lookup === 'failed') return 'Could not find its name';
  const plan = upcomingPlans(db.plans, now).find((p) => p.placeId === place.id);
  if (plan) {
    const day = plan.date === tonight(now) ? 'tonight' : plan.date === addDays(tonight(now), 1) ? 'tomorrow' : formatDate(plan.date, now);
    return `Planned ${day}${plan.time ? `, ${plan.time}` : ''}`;
  }
  return beenText(db, place.id, name, me) || keenText(place, name) || (!place.cuisines.length && !place.price ? 'Add details' : '');
}

export function directionsUrl(place) {
  const to = place.address ? `${place.name}, ${place.address}` : `${place.name}, Bangkok`;
  return `https://www.google.com/maps/dir/?${new URLSearchParams({ api: '1', destination: to })}`;
}
