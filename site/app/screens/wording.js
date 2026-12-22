// Words and small rules for the save, plan, go and remember screens. Pure: the clock is passed in.
import { addDays, formatDate, tonight } from '../dates.js';

export const CUISINES = [
  'Thai', 'Isan', 'Japanese', 'Korean', 'Chinese', 'Vietnamese', 'Burmese', 'Indian', 'Middle Eastern', 'Italian',
  'Pizza', 'French', 'European', 'American', 'Mexican', 'Grill and steak', 'Seafood', 'Vegetarian', 'Cafe', 'Dessert', 'Bar',
];
export const OCCASIONS = ['Quick bite', 'Date night', 'With friends', 'With family', 'Brunch', 'Late night', 'Celebration', 'Takeaway'];
export const PRICES = [[1, '฿', 'under 300'], [2, '฿฿', '300 to 700'], [3, '฿฿฿', '700 to 1,500'], [4, '฿฿฿฿', 'over 1,500']];
export const TIMES = ['18:00', '18:30', '19:00', '19:30', '20:00'];

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** "Friday 25 December", with the year only when it is not this one. */
export function longDate(date, now) {
  const [year, month, day] = date.split('-').map(Number);
  const text = `${DAYS[weekday(date)]} ${day} ${MONTHS[month - 1]}`;
  return date.startsWith(tonight(now).slice(0, 4)) ? text : `${text} ${year}`;
}

/** "22 December", for "Added by <name>, 22 December". */
export function dayMonth(date, now) {
  return longDate(date, now).replace(/^\S+ /, '');
}

/** "Tonight", "Tomorrow", "Friday 25 December". */
export function dayHeading(date, now) {
  if (date === tonight(now)) return 'Tonight';
  if (date === addDays(tonight(now), 1)) return 'Tomorrow';
  return longDate(date, now);
}

/** "Fri 25 Dec" in rows, or Tonight, Tomorrow, Yesterday. */
export const shortDate = (date, now) => formatDate(date, now).replace(/^Today$/, 'Tonight');

/** The plan form's day buttons: tonight, tomorrow and the weekend nights after those. */
export function dayChoices(now) {
  const today = tonight(now);
  const day = weekday(today);
  const after = (wanted) => [wanted, (wanted - day + 7) % 7];
  const later = [after(5), after(6)].filter(([, ahead]) => ahead > 1).sort((a, b) => a[1] - b[1]);
  if (!later.length) later.push(after(0)); // on a Friday both nights are taken, so Sunday
  return [
    { value: today, label: 'Tonight' },
    { value: addDays(today, 1), label: 'Tomorrow' },
    ...later.map(([wanted, ahead]) => ({ value: addDays(today, ahead), label: DAYS[wanted] })),
  ];
}

export const baht = (amount) => `฿${Number(amount).toLocaleString('en-US')}`;

/** A cost typed by hand: null when empty, undefined when it is not a whole amount. */
export function parseSpend(text) {
  const clean = String(text ?? '').replace(/[,\s฿]/g, '');
  if (!clean) return null;
  if (!/^\d+$/.test(clean)) return undefined;
  const value = Number(clean);
  return value <= 1_000_000 ? value : undefined;
}

export function bookingLine(plan, name) {
  if (plan.booked) return plan.booker ? `Booked by ${name(plan.booker)}` : 'Booked';
  return plan.booker ? `${name(plan.booker)} is booking` : 'Not booked';
}

/** "Sorellina, Friday 25 December, 19:30. Booked by <name>. " and the Maps link. */
export function shareText({ plan, place, name, now }) {
  const when = [place.name, longDate(plan.date, now), plan.time].filter(Boolean).join(', ');
  const booking = plan.booked || plan.booker ? `${bookingLine(plan, name)}. ` : '';
  return `${when}. ${booking}${place.url}`;
}

/** True from 30 minutes after the plan's time, or from 20:30 on its day when no time is set. */
export function planDue(plan, now) {
  const at = Date.parse(`${plan.date}T${plan.time ?? '20:00'}:00+07:00`) + 30 * 60_000;
  return new Date(now).getTime() >= at;
}

/**
 * The plan a place's sheet is about: the one that was tapped (planId), else an old one still waiting for
 * an answer, else the next one.
 */
export function currentPlan(plans, placeId, now, planId) {
  const mine = plans
    .filter((p) => p.placeId === placeId && p.status === 'planned')
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '99').localeCompare(b.time ?? '99'));
  return mine.find((p) => p.id === planId) ?? mine.find((p) => p.date < tonight(now)) ?? mine[0] ?? null;
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Sorting out an edit that was refused. base is what the form opened with, mine what it holds now and
 * theirs what is saved. changes holds only what I altered; clashes the fields both of us altered differently.
 */
export function mergeEdit(base, mine, theirs) {
  const changes = {};
  const clashes = [];
  for (const key of Object.keys(mine)) {
    if (same(mine[key], base[key]) || same(mine[key], theirs[key])) continue;
    changes[key] = mine[key];
    if (!same(theirs[key], base[key])) clashes.push(key);
  }
  return { changes, clashes };
}
