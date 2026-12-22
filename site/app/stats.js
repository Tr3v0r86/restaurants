// Pure sums over db.json for the Been and Plans tabs.
import { didYouGo, today, upcomingPlans } from './dates.js';

const live = (db) => db.visits.filter((v) => !v.removedAt);
const newestFirst = (a, b) => b.date.localeCompare(a.date);
const mean = (list) => list.reduce((sum, n) => sum + n, 0) / list.length;
const group = (list, key) => {
  const out = new Map();
  for (const item of list) out.set(key(item), [...(out.get(key(item)) ?? []), item]);
  return out;
};

/** "4.5", "5". */
export const score = (value) => String(Math.round(value * 10) / 10);

/** Past plans that need "Did you go?", oldest first. */
export const needsAnswer = (plans, now) =>
  plans.filter((p) => didYouGo(p, now)).sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '99').localeCompare(b.time ?? '99'));

/** Upcoming plans grouped by day, without those already asking for an answer. */
export function upcomingByDay(plans, now) {
  const list = upcomingPlans(plans, now).filter((p) => !didYouGo(p, now));
  return [...group(list, (p) => p.date)].map(([date, items]) => ({ date, plans: items }));
}

/** Visits still without this person's score, oldest first. */
export const waitingForReview = (db, me) =>
  live(db).filter((v) => !v.reviews[me]).sort((a, b) => a.date.localeCompare(b.date));

/** Which visit to its place this was, counting from 1. */
export function visitNumber(db, visit) {
  const same = live(db).filter((v) => v.placeId === visit.placeId).sort((a, b) => a.date.localeCompare(b.date));
  return same.findIndex((v) => v.id === visit.id) + 1;
}

export function ordinal(n) {
  const tail = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th');
  return `${n}${tail}`;
}

/** Visits by month, newest first. */
export const history = (db) =>
  [...group([...live(db)].sort(newestFirst), (v) => v.date.slice(0, 7))].map(([month, visits]) => ({ month, visits }));

/** 'disagree' when the scores are two or more apart, 'loved' when both are 5, else null. */
export function verdict(visit) {
  const { a, b } = visit.reviews;
  if (!a || !b) return null;
  if (Math.abs(a.rating - b.rating) >= 2) return 'disagree';
  return a.rating === 5 && b.rating === 5 ? 'loved' : null;
}

/** Every line of the Been numbers. A line with nothing to say is null. */
export function stats(db, now) {
  const visits = [...live(db)].sort(newestFirst);
  const places = new Map(db.places.map((p) => [p.id, p]));
  const year = today(now).slice(0, 4);
  const spends = visits.map((v) => v.spend).filter((s) => s !== null);

  // Sorting is stable, so on a tie the most recent stays first.
  const byPlace = [...group(visits, (v) => v.placeId)];
  const top = byPlace
    .map(([placeId, list]) => {
      const scores = (p) => list.map((v) => v.reviews[p]?.rating).filter(Boolean);
      const [a, b] = [scores('a'), scores('b')];
      return a.length && b.length ? { placeId, name: places.get(placeId).name, average: mean([...a, ...b]) } : null;
    })
    .filter(Boolean)
    .sort((x, y) => y.average - x.average)[0] ?? null;

  const area = [...group(visits.filter((v) => places.get(v.placeId).area), (v) => places.get(v.placeId).area)]
    .map(([name, list]) => ({ area: name, count: list.length }))
    .sort((x, y) => y.count - x.count)[0] ?? null;

  const apart = visits
    .filter((v) => v.reviews.a && v.reviews.b && v.reviews.a.rating !== v.reviews.b.rating)
    .map((v) => ({ placeId: v.placeId, name: places.get(v.placeId).name, a: v.reviews.a.rating, b: v.reviews.b.rating }))
    .sort((x, y) => Math.abs(y.a - y.b) - Math.abs(x.a - x.b))[0] ?? null;

  return {
    tried: byPlace.length || null,
    thisYear: new Set(visits.filter((v) => v.date.startsWith(year)).map((v) => v.placeId)).size || null,
    spend: spends.length ? Math.round(mean(spends)) : null,
    top,
    area,
    apart,
  };
}
