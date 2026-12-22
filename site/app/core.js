// Pure rules over db.json: apply(db, action, ctx) -> {db, result}. See docs/DATA.md.
import { areaFor } from './area.js';
import { addDays, isDate, isTime, today } from './dates.js';
import {
  cleanName, featureId, isAllowed, isShortLink, normaliseUrl, parseEntries, parseMapsUrl, searchUrl, wellFormed,
} from './maps.js';

export const LIMITS = {
  name: 120, address: 300, area: 60, url: 2000, note: 1000, line: 280, orderAgain: 200, phone: 40, people: 30,
  tag: 30, tags: 6, places: 500, entries: 20, spend: 1_000_000, shortlist: 3, shortlistDays: 7, receipts: 60,
};
export const PENDING_NAME = 'Looking up the name';

export class StoreError extends Error {
  constructor(code, message, current) {
    super(message);
    this.name = 'StoreError';
    this.code = code;
    if (current !== undefined) this.current = current;
  }
}

const bad = (message) => new StoreError('bad_input', message);
const missing = (what) => new StoreError('not_found', `That ${what} is no longer there.`);

const PERSONS = ['a', 'b'];
const GO_BACK = ['yes', 'no', 'maybe'];
const STATUSES = ['planned', 'went', 'cancelled'];
const PLACE_FIELDS = ['name', 'address', 'area', 'url', 'cuisines', 'occasions', 'price', 'phone', 'bookingUrl', 'note'];
const PLAN_FIELDS = ['date', 'time', 'note', 'booked', 'booker', 'status'];

export const emptyDb = () => ({
  version: 2, seeded: true, people: { a: null, b: null }, places: [], plans: [], visits: [], shortlists: {},
});

export const livePlaces = (db) => db.places.filter((p) => !p.removedAt);
export const liveVisits = (db) => db.visits.filter((v) => !v.removedAt);

/** 'been' | 'planned' | 'want' */
export function placeState(db, placeId) {
  if (db.visits.some((v) => v.placeId === placeId && !v.removedAt)) return 'been';
  if (db.plans.some((p) => p.placeId === placeId && p.status === 'planned')) return 'planned';
  return 'want';
}

export const foldName = (name) => name.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

const length = (text) => [...text].length;
const clip = (text, max) => [...text].slice(0, max).join('').trim();

// ---- input cleaning ----

function text(value, max, label) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw bad(`${label} must be text.`);
  const trimmed = wellFormed(value).trim();
  if (length(trimmed) > max) throw new StoreError('limit', `${label} is too long (${max} characters at most).`);
  return trimmed || null;
}

function link(value, label) {
  const url = text(value, LIMITS.url, label);
  if (url === null) return null;
  if (!/^https?:\/\/\S+$/i.test(url)) throw bad(`${label} must start with http or https.`);
  try {
    new URL(url);
  } catch {
    throw bad(label === 'Maps link' ? 'That is not a Google Maps link.' : `${label} is not a valid link.`);
  }
  return url;
}

function tags(value, label) {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value)) throw bad(`${label} must be a list.`);
  const out = [];
  for (const item of value) {
    const tag = text(item, LIMITS.tag, label);
    if (tag && !out.some((t) => foldName(t) === foldName(tag))) out.push(tag);
  }
  if (out.length > LIMITS.tags) throw new StoreError('limit', `${label}: ${LIMITS.tags} at most.`);
  return out;
}

function whole(value, min, max, label) {
  if (value === null || value === undefined || value === '') return null;
  if (!Number.isInteger(value) || value < min || value > max) {
    throw bad(`${label} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

const date = (value) => {
  if (!isDate(value)) throw bad('Pick a date.');
  return value;
};
const time = (value) => {
  if (value === null || value === undefined || value === '') return null;
  if (!isTime(value)) throw bad('That time is not valid.');
  return value;
};
const person = (value) => {
  if (value === null || value === undefined) return null;
  if (!PERSONS.includes(value)) throw bad('Unknown person.');
  return value;
};
const actor = (ctx) => {
  if (!PERSONS.includes(ctx.me)) throw bad('Say who is using this phone first.');
  return ctx.me;
};
const actionId = (value, ctx) => {
  const id = value ?? ctx.newId?.();
  if (typeof id !== 'string' || !id) throw bad('Missing id.');
  return id;
};

const find = (list, id, what) => {
  const item = list.find((x) => x.id === id);
  if (!item) throw missing(what);
  return item;
};
const livePlace = (db, id) => {
  const place = find(db.places, id, 'place');
  if (place.removedAt) throw missing('place');
  return place;
};
const checkRev = (record, rev) => {
  if (record.rev !== rev) {
    throw new StoreError('conflict', 'Someone else changed this first.', structuredClone(record));
  }
};
const differs = (a, b) => JSON.stringify(a) !== JSON.stringify(b);

// ---- matching ----

/** Live places first, then removed: same googlePlaceId, then same url, then (typed names) same name. */
function findMatch(places, { googlePlaceId, url, name }) {
  const wanted = url ? normaliseUrl(url) : null;
  for (const removed of [false, true]) {
    const pool = places.filter((p) => Boolean(p.removedAt) === removed);
    const found =
      (googlePlaceId ? pool.find((p) => p.googlePlaceId === googlePlaceId) : undefined) ??
      (wanted ? pool.find((p) => normaliseUrl(p.url) === wanted) : undefined) ??
      (name ? pool.find((p) => p.name !== PENDING_NAME && foldName(p.name) === foldName(name)) : undefined);
    if (found) return found;
  }
  return null;
}

function newPlace(fields, ctx) {
  return {
    id: fields.id, rev: 1, name: fields.name, address: fields.address ?? null,
    area: areaFor(fields.address), url: fields.url, googlePlaceId: fields.googlePlaceId ?? null,
    source: fields.source, lookup: fields.lookup ?? null, lookupError: null,
    cuisines: [], occasions: [], price: null, phone: null, bookingUrl: null, note: null,
    keen: [], addedBy: ctx.me, createdAt: new Date(ctx.now).toISOString(), removedAt: null,
  };
}

// Turns one pasted entry into {place fields, typed} or {code, message}.
function readEntry(entry, suggestedName) {
  if (entry.type === 'name') {
    return { name: entry.name, url: searchUrl(entry.name), source: 'typed', typed: true };
  }
  const url = normaliseUrl(entry.url);
  if (length(url) > LIMITS.url) return { code: 'bad_input', message: 'That link is too long.' };
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    parsedUrl = null;
  }
  if (!parsedUrl || !isAllowed(parsedUrl)) return { code: 'not_maps', message: 'Not a Google Maps link.' };
  if (isShortLink(url)) return { name: suggestedName ?? PENDING_NAME, url, source: 'link', lookup: 'pending' };
  const parsed = parseMapsUrl(url);
  if (parsed.kind === 'list') return { code: 'list', message: 'That is a whole shared list. Add the places one by one.' };
  if (parsed.kind !== 'place') return { code: 'no_name', message: 'No name in that link. Type the name instead.' };
  const address = parsed.address && clip(parsed.address, LIMITS.address);
  return { name: parsed.name, address, url, googlePlaceId: parsed.placeId, source: 'link' };
}

// ---- actions ----

const ACTIONS = {
  setPeople(db, action) {
    db.people = { a: text(action.a, LIMITS.people, 'Name'), b: text(action.b, LIMITS.people, 'Name') };
    return db.people;
  },

  // `made[i]` is the id entry i added. `receipt` is that list from the first time: then nothing is added.
  addPlaces(db, action, ctx, made = [], receipt = null) {
    actor(ctx);
    if (typeof action.text !== 'string') throw bad('Nothing to add.');
    let entries = parseEntries(action.text);
    let suggested = null;
    if (action.mode === 'share') {
      const links = entries.filter((e) => e.type === 'link');
      if (links.length) {
        const maps = links.find((e) => readEntry(e).code !== 'not_maps');
        entries = [maps ?? links[0]];
        const other = action.text.replace(/https?:\/\/\S+/gi, '').split(/\r?\n/).map(cleanName).find(Boolean);
        suggested = other ?? null;
      }
    }
    const result = { added: [], duplicates: [], restorable: [], failed: [] };
    entries.forEach((entry, i) => {
      const input = entry.type === 'link' ? entry.url : entry.name;
      const fail = (code, message) => result.failed.push({ input, code, message });
      if (i >= LIMITS.entries) return fail('too_many', `Only ${LIMITS.entries} at a time.`);
      const id = receipt ? receipt[i] : action.ids?.[i];
      const replayed = id && db.places.find((p) => p.id === id);
      made[i] = replayed ? replayed.id : null;
      // Two entries can have been merged into one place.
      if (replayed) return result.added.includes(replayed) || result.added.push(replayed);

      const fields = readEntry(entry, suggested);
      if (fields.code) return fail(fields.code, fields.message);
      const match = findMatch(db.places, {
        googlePlaceId: fields.googlePlaceId, url: fields.url, name: fields.typed ? fields.name : null,
      });
      if (match) return (match.removedAt ? result.restorable : result.duplicates).push({ input, place: match });
      if (receipt || livePlaces(db).length >= LIMITS.places) return fail('limit', `The list holds ${LIMITS.places} places.`);
      const place = newPlace({ ...fields, id: actionId(id, ctx) }, ctx);
      db.places.push(place);
      made[i] = place.id;
      result.added.push(place);
    });
    return result;
  },

  editPlace(db, action) {
    const place = livePlace(db, action.id);
    const changes = action.changes ?? {};
    if (Object.keys(changes).some((key) => !PLACE_FIELDS.includes(key))) throw bad('That cannot be edited.');
    const next = structuredClone(place);
    const has = (key) => changes[key] !== undefined;

    if (has('name')) {
      const name = text(changes.name, Infinity, 'Name');
      if (!name) throw bad('A place needs a name.');
      next.name = name.replace(/\s+/g, ' ');
      if (length(next.name) > LIMITS.name) throw new StoreError('limit', `Name is too long (${LIMITS.name} characters at most).`);
    }
    const renamed = next.name !== place.name;
    if (has('address')) next.address = text(changes.address, LIMITS.address, 'Address');
    for (const [key, max] of [['phone', LIMITS.phone], ['note', LIMITS.note]]) {
      if (has(key)) next[key] = text(changes[key], max, key === 'phone' ? 'Phone' : 'Note');
    }
    if (has('bookingUrl')) next.bookingUrl = link(changes.bookingUrl, 'Booking link');
    if (has('cuisines')) next.cuisines = tags(changes.cuisines, 'Cuisines');
    if (has('occasions')) next.occasions = tags(changes.occasions, 'Occasions');
    if (has('price')) next.price = whole(changes.price, 1, 4, 'Price');

    let newLink = false;
    let areaDropped = false;
    // The address (and an area read from it) belonged to the old link, unless this edit brings its own.
    const dropOldAddress = () => {
      if (place.source !== 'link' || next.address !== place.address) return;
      next.address = null;
      if (place.area !== null && place.area === areaFor(place.address)) {
        next.area = null;
        areaDropped = true;
      }
    };
    if (has('url')) {
      const given = link(changes.url, 'Maps link');
      const url = given === null ? null : normaliseUrl(given);
      if (url !== null && length(url) > LIMITS.url) throw new StoreError('limit', 'That link is too long.');
      if (url === null) {
        dropOldAddress();
        Object.assign(next, { url: searchUrl(next.name), source: 'typed', googlePlaceId: null, lookup: null, lookupError: null });
      } else if (url !== normaliseUrl(place.url)) {
        if (!isAllowed(new URL(url))) throw bad('That is not a Google Maps link.');
        newLink = true;
        dropOldAddress();
        Object.assign(next, { url, source: 'link', googlePlaceId: null, lookup: null, lookupError: null });
        if (isShortLink(url)) {
          next.lookup = 'pending';
        } else {
          const parsed = parseMapsUrl(url);
          if (parsed.kind === 'list') throw bad('That is a whole shared list, not one place.');
          if (parsed.kind === 'place') {
            next.googlePlaceId = parsed.placeId;
            if (!next.address && parsed.address) next.address = clip(parsed.address, LIMITS.address);
            if (next.name === PENDING_NAME) next.name = parsed.name;
          }
        }
        const twin = findMatch(livePlaces(db).filter((p) => p.id !== place.id), {
          googlePlaceId: next.googlePlaceId, url: next.url,
        });
        if (twin) throw new StoreError('duplicate', 'That link is already on the list.', structuredClone(twin));
      } else if (place.lookup === 'failed') {
        Object.assign(next, { lookup: 'pending', lookupError: null });
      }
    }
    if (renamed) {
      if (next.source === 'typed') next.url = searchUrl(next.name);
      else if (!newLink) Object.assign(next, { lookup: null, lookupError: null });
    }

    const area = has('area') ? text(changes.area, LIMITS.area, 'Area') : undefined;
    // A form sends the old area back unchanged; that is not the user choosing it for the new link.
    if (area !== undefined && !(areaDropped && area === place.area)) next.area = area;
    // A new address moves the area, unless someone had typed one by hand.
    else if (next.address !== place.address && (place.area === null || place.area === areaFor(place.address))) {
      next.area = areaFor(next.address);
    }

    if (!differs(next, place)) return place;
    checkRev(place, action.rev);
    next.rev++;
    Object.assign(place, next);
    return place;
  },

  removePlace(db, action, ctx) {
    const place = find(db.places, action.id, 'place');
    if (place.removedAt) return place;
    checkRev(place, action.rev);
    place.removedAt = new Date(ctx.now).toISOString();
    place.rev++;
    return place;
  },

  restorePlace(db, action) {
    const place = find(db.places, action.id, 'place');
    if (!place.removedAt) return place;
    const twin = findMatch(livePlaces(db), {
      googlePlaceId: place.googlePlaceId, url: place.url, name: place.source === 'typed' ? place.name : null,
    });
    if (twin) throw new StoreError('duplicate', 'This place is already on the list again.', structuredClone(twin));
    if (livePlaces(db).length >= LIMITS.places) throw new StoreError('limit', `The list holds ${LIMITS.places} places.`);
    place.removedAt = null;
    place.rev++;
    return place;
  },

  setKeen(db, action, ctx) {
    const me = actor(ctx);
    const place = find(db.places, action.id, 'place');
    const keen = PERSONS.filter((p) => (p === me ? Boolean(action.keen) : place.keen.includes(p)));
    place.keen = keen;
    return place;
  },

  savePlan(db, action, ctx) {
    const me = actor(ctx);
    const id = actionId(action.id, ctx);
    const existing = db.plans.find((p) => p.id === id);
    if (existing) return existing;
    const plan = {
      id, rev: 1, placeId: livePlace(db, action.placeId).id, date: date(action.date), time: time(action.time),
      note: text(action.note, LIMITS.note, 'Note'), booked: Boolean(action.booked), booker: person(action.booker),
      status: 'planned', createdBy: me,
    };
    db.plans.push(plan);
    return plan;
  },

  editPlan(db, action) {
    const plan = find(db.plans, action.id, 'plan');
    const changes = action.changes ?? {};
    if (Object.keys(changes).some((key) => !PLAN_FIELDS.includes(key))) throw bad('That cannot be edited.');
    const next = { ...plan };
    const has = (key) => changes[key] !== undefined;
    if (has('date')) next.date = date(changes.date);
    if (has('time')) next.time = time(changes.time);
    if (has('note')) next.note = text(changes.note, LIMITS.note, 'Note');
    if (has('booked')) next.booked = Boolean(changes.booked);
    if (has('booker')) next.booker = person(changes.booker);
    if (has('status') && changes.status !== plan.status) {
      if (plan.status === 'went' || !['planned', 'cancelled'].includes(changes.status)) {
        throw bad('A plan can only be cancelled or put back.');
      }
      next.status = changes.status;
    }
    if (!differs(next, plan)) return plan;
    checkRev(plan, action.rev);
    if (next.status !== 'cancelled') livePlace(db, plan.placeId);
    next.rev++;
    Object.assign(plan, next);
    return plan;
  },

  saveVisit(db, action, ctx) {
    const me = actor(ctx);
    const id = actionId(action.id, ctx);
    const replayed = db.visits.find((v) => v.id === id);
    if (replayed) return replayed;
    const place = find(db.places, action.placeId, 'place');
    let plan = action.planId ? find(db.plans, action.planId, 'plan') : null;
    if (plan && plan.placeId !== place.id) throw bad('That plan is for another place.');
    const liveOn = (on) => db.visits.find((v) => v.placeId === place.id && v.date === on && !v.removedAt);
    const mine = plan ? db.visits.filter((v) => v.planId === plan.id) : [];
    // Left out, the date is that of the visit being saved again; the plan's date only for a new one.
    const day = date(action.date ?? mine.find((v) => !v.removedAt)?.date ??
      (plan && liveOn(plan.date) ? plan.date : mine[0]?.date ?? plan?.date));
    const spend = whole(action.spend, 0, LIMITS.spend, 'Spend');
    plan ??= db.plans.find((p) => p.placeId === place.id && p.date === day && p.status === 'planned') ?? null;

    // A live visit (the plan's, else that day's) comes before reviving a removed one.
    const own = plan ? db.visits.filter((v) => v.planId === plan.id) : [];
    let visit = own.find((v) => !v.removedAt) ?? liveOn(day) ?? own[0];
    if (visit) {
      const twin = liveOn(day);
      if (visit.date !== day && twin && twin !== visit) {
        throw new StoreError('duplicate', 'That dinner is already recorded.', structuredClone(twin));
      }
      const next = { ...visit, removedAt: null, planId: visit.planId ?? plan?.id ?? null, date: day, spend: spend ?? visit.spend };
      if (differs(next, visit)) Object.assign(visit, next, { rev: visit.rev + 1 });
    } else {
      visit = {
        id, rev: 1, placeId: place.id, planId: plan?.id ?? null, date: day, spend, createdBy: me,
        removedAt: null, reviews: { a: null, b: null },
      };
      db.visits.push(visit);
    }
    if (plan && visit.planId === plan.id) detach(db, visit);
    if (plan) {
      // A second plan for a dinner that already has its visit is a duplicate, not another dinner.
      const status = visit.planId === plan.id ? 'went' : 'cancelled';
      if (plan.status !== status) {
        plan.status = status;
        plan.rev++;
      }
    }
    return visit;
  },

  editVisit(db, action) {
    const visit = find(db.visits, action.id, 'visit');
    if (visit.removedAt) throw missing('visit');
    const changes = action.changes ?? {};
    if (Object.keys(changes).some((key) => key !== 'date' && key !== 'spend')) throw bad('That cannot be edited.');
    const next = { ...visit };
    if (changes.date !== undefined) next.date = date(changes.date);
    if (changes.spend !== undefined) next.spend = whole(changes.spend, 0, LIMITS.spend, 'Spend');
    if (!differs(next, visit)) return visit;
    checkRev(visit, action.rev);
    if (next.date !== visit.date) {
      const twin = db.visits.find((v) => v !== visit && !v.removedAt && v.placeId === visit.placeId && v.date === next.date);
      if (twin) throw new StoreError('duplicate', 'That dinner is already recorded.', structuredClone(twin));
    }
    next.rev++;
    Object.assign(visit, next);
    return visit;
  },

  removeVisit(db, action, ctx) {
    const visit = find(db.visits, action.id, 'visit');
    if (visit.removedAt) return visit;
    checkRev(visit, action.rev);
    visit.removedAt = new Date(ctx.now).toISOString();
    visit.rev++;
    const plan = db.plans.find((p) => p.id === visit.planId);
    if (plan?.status === 'went') {
      plan.status = 'planned';
      plan.rev++;
    }
    return visit;
  },

  restoreVisit(db, action) {
    const visit = find(db.visits, action.id, 'visit');
    if (!visit.removedAt) return visit;
    const twin = db.visits.find((v) => !v.removedAt && v.placeId === visit.placeId && v.date === visit.date);
    if (twin) throw new StoreError('duplicate', 'That dinner is already recorded.', structuredClone(twin));
    visit.removedAt = null;
    visit.rev++;
    const plan = db.plans.find((p) => p.id === visit.planId);
    const taken = db.visits.some((v) => v !== visit && !v.removedAt && v.planId === visit.planId);
    if (plan?.status === 'cancelled' || (plan && taken)) {
      visit.planId = null;
    } else if (plan && plan.status !== 'went') {
      plan.status = 'went';
      plan.rev++;
    }
    return visit;
  },

  saveReview(db, action, ctx) {
    const me = actor(ctx);
    const visit = find(db.visits, action.visitId, 'visit');
    if (visit.removedAt) throw missing('visit');
    const rating = whole(action.rating, 1, 5, 'Rating');
    if (rating === null) throw bad('Give it a rating from 1 to 5.');
    const goBack = action.goBack ?? null;
    if (goBack !== null && !GO_BACK.includes(goBack)) throw bad('Go back is yes, no or maybe.');
    const review = {
      rating, line: text(action.line, LIMITS.line, 'Your line'),
      orderAgain: text(action.orderAgain, LIMITS.orderAgain, 'Order again'), goBack,
    };
    const old = visit.reviews[me];
    if (old && !differs(review, { rating: old.rating, line: old.line, orderAgain: old.orderAgain, goBack: old.goBack })) {
      return visit;
    }
    visit.reviews[me] = { ...review, updatedAt: new Date(ctx.now).toISOString() };
    return visit;
  },

  removeReview(db, action, ctx) {
    const me = actor(ctx);
    const visit = find(db.visits, action.visitId, 'visit');
    visit.reviews[me] = null;
    return visit;
  },

  saveShortlist(db, action, ctx) {
    const me = actor(ctx);
    const day = date(action.date);
    const oldest = addDays(today(ctx.now), 1 - LIMITS.shortlistDays);
    if (day < oldest) throw bad('That day has passed.');
    if (!Array.isArray(action.placeIds)) throw bad('Pick some places.');
    const placeIds = [...new Set(action.placeIds)];
    if (placeIds.length > LIMITS.shortlist) throw new StoreError('limit', `Pick up to ${LIMITS.shortlist}.`);
    for (const id of placeIds) livePlace(db, id);
    db.shortlists[day] ??= { a: null, b: null };
    db.shortlists[day][me] = { placeIds, done: Boolean(action.done) };
    for (const key of Object.keys(db.shortlists)) if (key < oldest) delete db.shortlists[key];
    return db.shortlists[day][me];
  },

  clearShortlist(db, action, ctx) {
    const me = actor(ctx);
    const entry = db.shortlists[date(action.date)];
    if (!entry) return null;
    entry[me] = null;
    // "Start again" begins the evening over for the two of them.
    if (action.both === true) entry[me === 'a' ? 'b' : 'a'] = null;
    if (!entry.a && !entry.b) delete db.shortlists[action.date];
    return null;
  },

  resolvePlace(db, action) {
    const place = db.places.find((p) => p.id === action.id);
    // Gone, settled by the user, or given another link since the lookup started.
    if (!place || !place.lookup || place.url !== action.url) return place ?? null;
    const { outcome } = action;
    place.rev++;
    if (!outcome?.ok) {
      place.lookup = 'failed';
      place.lookupError = clip(String(outcome?.error ?? ''), LIMITS.line) || 'The link could not be read.';
      return place;
    }
    if (place.name === PENDING_NAME) place.name = cleanName(String(outcome.name ?? '')) || PENDING_NAME;
    place.address ??= outcome.address ? clip(outcome.address, LIMITS.address) || null : null;
    place.area ??= areaFor(place.address);
    place.googlePlaceId = featureId(outcome.placeId);
    place.lookup = null;
    place.lookupError = null;
    if (place.removedAt) return place;

    const twin = findMatch(livePlaces(db).filter((p) => p.id !== place.id), { googlePlaceId: place.googlePlaceId, url: place.url });
    return twin ? merge(db, twin, place) : place;
  },

  importDb(db, action) {
    const { ops, ...incoming } = structuredClone(validate(action.db));
    const people = { a: incoming.people.a ?? db.people.a, b: incoming.people.b ?? db.people.b };
    // The shared list keeps its own receipts; the phone's mean nothing to it.
    const next = { ...incoming, seeded: false, people, ...(db.ops && { ops: db.ops }) };
    if (!db.seeded && differs(canonical(next), canonical(db))) {
      throw new StoreError('conflict', 'The shared list has already been changed, so nothing was brought in.');
    }
    Object.assign(db, next);
    return { places: livePlaces(db).length };
  },
};

// Two records of one restaurant: everything moves to the older, the newer is deleted.
function merge(db, first, second) {
  const older = (a, b) => (a.createdAt ?? '') < (b.createdAt ?? '') || ((a.createdAt ?? '') === (b.createdAt ?? '') && db.places.indexOf(a) < db.places.indexOf(b));
  const [keep, drop] = older(first, second) ? [first, second] : [second, first];
  keep.keen = PERSONS.filter((p) => keep.keen.includes(p) || drop.keen.includes(p));
  for (const key of ['address', 'area', 'googlePlaceId', 'price', 'phone', 'bookingUrl', 'note']) keep[key] ??= drop[key];
  for (const key of ['cuisines', 'occasions']) if (!keep[key].length) keep[key] = drop[key];
  if (keep.name === PENDING_NAME) keep.name = drop.name;
  if (keep.lookup) Object.assign(keep, { lookup: null, lookupError: null });
  keep.rev++;
  for (const record of [...db.plans, ...db.visits]) {
    if (record.placeId === drop.id) Object.assign(record, { placeId: keep.id, rev: record.rev + 1 });
  }
  repoint(db, drop.id, keep.id);
  mergeVisits(db, keep.id);
  for (const day of Object.values(db.shortlists)) {
    for (const list of [day.a, day.b]) {
      if (list) list.placeIds = [...new Set(list.placeIds.map((id) => (id === drop.id ? keep.id : id)))];
    }
  }
  db.places = db.places.filter((p) => p !== drop);
  return keep;
}

// Receipts follow a record that was merged into another.
function repoint(db, from, to) {
  const swap = (id) => (id === from ? to : id);
  for (const receipt of db.ops ?? []) receipt.id = Array.isArray(receipt.id) ? receipt.id.map(swap) : swap(receipt.id);
}

// A plan has one live visit: any other that points at it, removed ones too, lets go.
function detach(db, visit) {
  for (const other of db.visits) {
    if (other !== visit && other.planId === visit.planId) Object.assign(other, { planId: null, rev: other.rev + 1 });
  }
}

// One live visit per day. The older (saved first) takes what it lacks from the newer. Where one person
// reviewed both differently, both stay, so no review is lost.
function mergeVisits(db, placeId) {
  const byDay = new Map();
  for (const visit of db.visits.filter((v) => v.placeId === placeId && !v.removedAt)) {
    const older = byDay.get(visit.date);
    const clash = (p) => older.reviews[p] && visit.reviews[p] &&
      differs({ ...older.reviews[p], updatedAt: 0 }, { ...visit.reviews[p], updatedAt: 0 });
    if (!older || PERSONS.some(clash)) {
      if (!older) byDay.set(visit.date, visit);
      continue;
    }
    for (const p of PERSONS) older.reviews[p] ??= visit.reviews[p];
    older.spend ??= visit.spend;
    older.planId ??= visit.planId;
    older.rev++;
    db.visits = db.visits.filter((v) => v !== visit);
    repoint(db, visit.id, older.id);
    const spare = db.plans.find((p) => p.id === visit.planId && p.id !== older.planId);
    if (spare?.status === 'went') Object.assign(spare, { status: 'cancelled', rev: spare.rev + 1 });
  }
}

// What an action whose receipt is already there answers: the record as it is now.
function answer(db, action, ctx, id) {
  const { type } = action;
  if (type === 'addPlaces') return ACTIONS.addPlaces(structuredClone(db), action, ctx, [], id ?? []);
  if (type === 'setPeople') return db.people;
  if (type === 'saveShortlist') return db.shortlists[action.date]?.[ctx.me] ?? null;
  if (type === 'importDb') return { places: livePlaces(db).length };
  return [...db.places, ...db.plans, ...db.visits].find((record) => record.id === id) ?? null;
}

/**
 * Applies one action. Never changes its input; returns the same db object when nothing changed.
 * @param ctx {{me: 'a'|'b'|null, now: Date|string|number, newId?: () => string}}
 */
export function apply(db, action, ctx) {
  const handler = Object.hasOwn(ACTIONS, action?.type) ? ACTIONS[action.type] : null;
  if (!handler) throw bad('Unknown action.');
  const { op } = action;
  const done = op && db.ops?.find((receipt) => receipt.op === op);
  if (done) return { db, result: structuredClone(answer(db, action, ctx, done.id)) };
  const next = structuredClone(db);
  const made = [];
  const result = handler(next, action, ctx, made);
  if (!differs(next, db)) return { db, result: structuredClone(result) };
  if (op) {
    const id = action.type === 'addPlaces' ? made : result?.id ?? null;
    next.ops = [...(next.ops ?? []), { op, id }].slice(-LIMITS.receipts);
  }
  if (action.type !== 'resolvePlace') next.seeded = false;
  // The last gate: nothing that would fail to load again may reach storage or GitHub.
  try {
    validate(next);
  } catch {
    throw bad('That could not be saved: something in it is not valid.');
  }
  return { db: next, result: structuredClone(result) };
}

// ---- whole-file checks ----

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isString = (max) => (v) => typeof v === 'string' && v.trim() !== '' && length(v) <= max;
const nullable = (check) => (v) => v === null || check(v);
const oneOf = (values) => (v) => values.includes(v);
const isId = isString(100);
const isWhole = (min, max) => (v) => Number.isInteger(v) && v >= min && v <= max;
const isBool = (v) => typeof v === 'boolean';
const isLink = (v) => isString(LIMITS.url)(v) && /^https?:\/\//i.test(v);
const isStamp = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const isList = (max, check) => (v) => Array.isArray(v) && v.length <= max && v.every(check);
const shape = (fields) => (v) => isObject(v) && Object.entries(fields).every(([key, check]) => check(v[key]));
const rev = isWhole(1, Number.MAX_SAFE_INTEGER);

const PLACE = {
  id: isId, rev, name: isString(LIMITS.name), address: nullable(isString(LIMITS.address)),
  area: nullable(isString(LIMITS.area)), url: isLink, googlePlaceId: nullable(isString(100)),
  source: oneOf(['link', 'typed']), lookup: oneOf([null, 'pending', 'failed']),
  lookupError: nullable(isString(LIMITS.line)), cuisines: isList(LIMITS.tags, isString(LIMITS.tag)),
  occasions: isList(LIMITS.tags, isString(LIMITS.tag)), price: nullable(isWhole(1, 4)),
  phone: nullable(isString(LIMITS.phone)), bookingUrl: nullable(isLink), note: nullable(isString(LIMITS.note)),
  keen: isList(2, oneOf(PERSONS)), addedBy: oneOf([null, ...PERSONS]), createdAt: nullable(isStamp),
  removedAt: nullable(isStamp),
};
const PLAN = {
  id: isId, rev, placeId: isId, date: isDate, time: nullable(isTime), note: nullable(isString(LIMITS.note)),
  booked: isBool, booker: oneOf([null, ...PERSONS]), status: oneOf(STATUSES), createdBy: oneOf(PERSONS),
};
const REVIEW = {
  rating: isWhole(1, 5), line: nullable(isString(LIMITS.line)), orderAgain: nullable(isString(LIMITS.orderAgain)),
  goBack: oneOf([null, ...GO_BACK]), updatedAt: isStamp,
};
const VISIT = {
  id: isId, rev, placeId: isId, planId: nullable(isId), date: isDate, spend: nullable(isWhole(0, LIMITS.spend)),
  createdBy: oneOf(PERSONS), removedAt: nullable(isStamp),
  reviews: shape({ a: nullable(shape(REVIEW)), b: nullable(shape(REVIEW)) }),
};
const SHORTLIST = shape({ placeIds: isList(LIMITS.shortlist, isId), done: isBool });
const RECEIPT = shape({ op: isId, id: (v) => nullable(isId)(v) || isList(LIMITS.entries, nullable(isId))(v) });

/** Returns db if the whole file is sound, else throws. Messages name the field, never its value. */
export function validate(db) {
  const fail = (where) => {
    throw bad(`db.json is not valid at ${where}.`);
  };
  if (!isObject(db) || db.version !== 2) fail('version');
  if (!isBool(db.seeded)) fail('seeded');
  const name = nullable(isString(LIMITS.people));
  if (!shape({ a: name, b: name })(db.people)) fail('people');
  const ids = {};
  for (const [key, fields] of [['places', PLACE], ['plans', PLAN], ['visits', VISIT]]) {
    if (!Array.isArray(db[key])) fail(key);
    ids[key] = new Set();
    db[key].forEach((record, i) => {
      if (!isObject(record)) fail(`${key}[${i}]`);
      for (const [field, check] of Object.entries(fields)) if (!check(record[field])) fail(`${key}[${i}].${field}`);
      if (ids[key].has(record.id)) fail(`${key}[${i}].id`);
      ids[key].add(record.id);
      if (key !== 'places' && !ids.places.has(record.placeId)) fail(`${key}[${i}].placeId`);
      if (key === 'visits' && record.planId !== null && !ids.plans.has(record.planId)) fail(`${key}[${i}].planId`);
    });
  }
  const planned = db.visits.filter((v) => !v.removedAt && v.planId !== null).map((v) => v.planId);
  if (new Set(planned).size !== planned.length) fail('visits.planId');
  if (db.ops !== undefined && !isList(LIMITS.receipts, RECEIPT)(db.ops)) fail('ops');
  if (livePlaces(db).length > LIMITS.places) fail('places');
  if (!isObject(db.shortlists)) fail('shortlists');
  for (const [day, entry] of Object.entries(db.shortlists)) {
    if (!isDate(day) || !shape({ a: nullable(SHORTLIST), b: nullable(SHORTLIST) })(entry)) fail('shortlists');
  }
  return db;
}

const ordered = (record, fields) => {
  const out = {};
  for (const key of Object.keys(fields)) if (key in record) out[key] = record[key];
  for (const key of Object.keys(record).sort()) if (!(key in out)) out[key] = record[key];
  return out;
};

function canonical(db) {
  const review = (r) => r && ordered(r, REVIEW);
  const list = (l) => l && ordered(l, { placeIds: 0, done: 0 });
  return ordered(
    {
      ...db,
      people: ordered(db.people, { a: 0, b: 0 }),
      places: db.places.map((p) => ordered(p, PLACE)),
      plans: db.plans.map((p) => ordered(p, PLAN)),
      visits: db.visits.map((v) => ordered({ ...v, reviews: { a: review(v.reviews.a), b: review(v.reviews.b) } }, VISIT)),
      shortlists: Object.fromEntries(
        Object.keys(db.shortlists).sort().map((day) => [day, { a: list(db.shortlists[day].a), b: list(db.shortlists[day].b) }]),
      ),
      ...(db.ops && { ops: db.ops.map((r) => ordered(r, { op: 0, id: 0 })) }),
    },
    { version: 0, seeded: 0, people: 0, places: 0, plans: 0, visits: 0, shortlists: 0, ops: 0 },
  );
}

/** The exact text of db.json: stable key order, 2 spaces, final newline. */
export const serialize = (db) => `${JSON.stringify(canonical(db), null, 2)}\n`;

export function parseDb(source) {
  let db;
  try {
    db = JSON.parse(source.replace(/^\uFEFF/, ''));
  } catch {
    throw bad('db.json is not valid JSON.');
  }
  return validate(db);
}

/** The first db, from the frozen v1 list (site/restaurants.json). */
export function seedDb(list) {
  if (!Array.isArray(list?.restaurants)) throw bad('The starting list has the wrong shape.');
  const db = emptyDb();
  db.places = list.restaurants.map((r) => {
    const typed = !r.placeId && typeof r.url === 'string' && r.url.startsWith('https://www.google.com/maps/search/?api=1&');
    return {
      ...newPlace({ id: r.id, name: r.name, address: r.address, url: r.url, googlePlaceId: r.placeId, source: typed ? 'typed' : 'link' }, { me: null, now: 0 }),
      createdAt: null,
    };
  });
  return validate(db);
}
