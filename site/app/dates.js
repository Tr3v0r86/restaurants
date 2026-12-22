// Bangkok calendar (UTC+7, no daylight saving), whatever zone the phone is in. Pure: the clock is passed in.
const OFFSET = 7 * 3600_000;
const DAY = 86_400_000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DEFAULT_LENGTH = 2 * 3600_000;
const NIGHT_ENDS = 4;

const ms = (now) => new Date(now).getTime();
const local = (now) => new Date(ms(now) + OFFSET).toISOString();
const at = (date, time = '00:00') => Date.parse(`${date}T${time}:00+07:00`);

export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}
export const isTime = (value) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

export const today = (now) => local(now).slice(0, 10);
export const clockTime = (now) => local(now).slice(11, 16);
export const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** The date "tonight" refers to: until 04:00 it is still yesterday evening. */
export const tonight = (now) => today(ms(now) - NIGHT_ENDS * 3600_000);

/** Milliseconds until today() or tonight() next changes, for one timer. */
export function msUntilNextDay(now) {
  const t = ms(now);
  const next = [at(addDays(today(t), 1)), at(today(t), '04:00'), at(addDays(today(t), 1), '04:00')];
  return Math.min(...next.filter((n) => n > t)) - t;
}

const byWhen = (a, b) => a.date.localeCompare(b.date) || (a.time ?? '99').localeCompare(b.time ?? '99');

export const upcomingPlans = (plans, now) =>
  plans.filter((p) => p.status === 'planned' && p.date >= tonight(now)).sort(byWhen);

export const tonightPlan = (plans, now) => upcomingPlans(plans, now).find((p) => p.date === tonight(now)) ?? null;

/** 2 hours after a timed plan, or from 04:00 the next morning for an untimed one. */
export function didYouGo(plan, now) {
  if (plan.status !== 'planned') return false;
  const due = plan.time ? at(plan.date, plan.time) + DEFAULT_LENGTH : at(addDays(plan.date, 1), '04:00');
  return ms(now) >= due;
}

/** "Today", "Tomorrow", "Yesterday", "Thu 24 Dec", "Fri 1 Jan 2027". */
export function formatDate(date, now) {
  const base = today(now);
  if (date === base) return 'Today';
  if (date === addDays(base, 1)) return 'Tomorrow';
  if (date === addDays(base, -1)) return 'Yesterday';
  const [year, month, day] = date.split('-').map(Number);
  const text = `${WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]} ${day} ${MONTHS[month - 1].slice(0, 3)}`;
  return date.startsWith(base.slice(0, 4)) ? text : `${text} ${year}`;
}

/** A day inside a sentence, as after "planned for": "tonight", "tomorrow", "Thu 24 Dec". */
export const dayInSentence = (date, now) =>
  formatDate(date, now).replace(/^Today$/, 'tonight').replace(/^(Tomorrow|Yesterday)$/, (word) => word.toLowerCase());

/** "December 2026", from a date. */
export const formatMonth = (date) => `${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;

const compact = (text) => text.replace(/[-:]/g, '');
const stamp = (time) => `${compact(local(time).slice(0, 19))}`;

function when(plan) {
  if (!plan.time) return { allDay: true, start: compact(plan.date), end: compact(addDays(plan.date, 1)) };
  const start = at(plan.date, plan.time);
  return { allDay: false, start: stamp(start), end: stamp(start + DEFAULT_LENGTH) };
}

const details = (plan, place) => [plan.note, plan.booked ? 'Booked' : null, place.url].filter(Boolean).join('\n');

const escapeIcs = (text) => text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');

// Lines are folded at 75 octets without splitting a character.
function fold(line) {
  const encoder = new TextEncoder();
  let out = '';
  let size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (size + bytes > 75) {
      out += '\r\n ';
      size = 1;
    }
    out += char;
    size += bytes;
  }
  return out;
}

/** The text of an .ics file for one plan. */
export function icsFor({ plan, place, now }) {
  const { allDay, start, end } = when(plan);
  const zone = allDay ? ';VALUE=DATE' : ';TZID=Asia/Bangkok';
  const timezone = allDay ? [] : [
    'BEGIN:VTIMEZONE', 'TZID:Asia/Bangkok', 'BEGIN:STANDARD', 'DTSTART:19700101T000000',
    'TZOFFSETFROM:+0700', 'TZOFFSETTO:+0700', 'END:STANDARD', 'END:VTIMEZONE',
  ];
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//restaurant-wheel//EN', ...timezone,
    'BEGIN:VEVENT', `UID:${plan.id}@restaurant-wheel`, `DTSTAMP:${compact(new Date(now).toISOString().slice(0, 19))}Z`,
    `DTSTART${zone}:${start}`, `DTEND${zone}:${end}`, `SUMMARY:${escapeIcs(place.name)}`,
    ...(place.address ? [`LOCATION:${escapeIcs(place.address)}`] : []),
    `DESCRIPTION:${escapeIcs(details(plan, place))}`,
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

export function googleCalendarUrl({ plan, place }) {
  const { start, end } = when(plan);
  const url = new URL('https://calendar.google.com/calendar/render');
  url.search = new URLSearchParams({
    action: 'TEMPLATE',
    text: place.name,
    dates: `${start}/${end}`,
    ctz: 'Asia/Bangkok',
    details: details(plan, place),
    ...(place.address ? { location: place.address } : {}),
  });
  return url.href;
}

/** A plan as plain text for the share sheet. */
export function planText({ plan, place, now }) {
  const first = [place.name, formatDate(plan.date, now), plan.time].filter(Boolean).join(', ');
  return [first, place.address, details(plan, place)].filter(Boolean).join('\n');
}
