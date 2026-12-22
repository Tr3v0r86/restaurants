// The place sheet: everything about one restaurant, and what to do next with it.
import { h } from '../dom.js';
import { openSheet, ask } from '../sheet.js';
import { toast } from '../toast.js';
import * as P from '../parts.js';
import { dayInSentence, icsFor, googleCalendarUrl, today } from '../dates.js';
import { directionsUrl, placeMeta } from '../filters.js';
import { openDetails } from './add.js';
import { copyText, keyed, live, oneAtATime, redraw, shareOrCopy, tap } from './form-kit.js';
import { openPlaceEdit } from './place-edit.js';
import { visitCard } from './visit-card.js';
import { bookingLine, currentPlan, dayMonth, longDate, planDue, shareText } from './wording.js';

const open = new Map(); // id -> {sheet, choose}, so a place is never open twice

const lookingUp = (place) => place.lookup === 'pending' && place.name === 'Looking up the name';

/** openPlace(ctx, id or {id, planId}): planId is the plan the sheet is to be about. */
export function openPlace(ctx, args) {
  const id = typeof args === 'string' ? args : args?.id ?? args?.placeId;
  const find = () => ctx.db()?.places.find((p) => p.id === id);
  if (open.has(id)) {
    open.get(id).choose(args?.planId);
    return open.get(id).sheet;
  }
  const first = find();
  if (!first) return null;

  let chosen = args?.planId;
  const planOf = (plans) => currentPlan(plans, id, ctx.now(), chosen);
  const keenOnce = oneAtATime();
  const once = oneAtATime(); // the other buttons here that save at once
  let calendar = false;
  let fileUrl = null;
  let stop = () => {};
  const root = h('div', { class: 'place-parts' });
  const sheet = openSheet({
    title: first.name,
    plate: { id, meta: placeMeta(first) },
    content: root,
    onClose: () => {
      stop();
      if (fileUrl) URL.revokeObjectURL(fileUrl);
      open.delete(id);
    },
  });
  open.set(id, {
    sheet,
    choose(planId) {
      if (!planId || planId === chosen) return;
      chosen = planId;
      refresh();
    },
  });

  const signature = () => {
    const db = ctx.db();
    const plans = db.plans.filter((p) => p.placeId === id);
    const plan = planOf(plans);
    return [find(), plans, db.visits.filter((v) => v.placeId === id), db.people, ctx.me(), plan && planDue(plan, ctx.now()), today(ctx.now()), calendar];
  };

  const primary = (label, icon, onClick, key) => keyed(P.button({ label, icon, kind: 'primary', onClick }), key);
  const second = (label, icon, onClick, key) => keyed(P.button({ label, icon, onClick }), key);

  function actions(place, plan, visits) {
    const directions = (kind) =>
      keyed(P.button({ label: 'Directions', icon: 'directions', kind, href: directionsUrl(place) }), 'directions');
    if (place.removedAt) {
      return [
        h('p', { class: 'quiet', text: 'Removed from the list. Its visits are kept.' }),
        primary('Put it back on the list', 'undo', (e) => once(e.currentTarget, () => tap(ctx, { type: 'restorePlace', id })), 'restore'),
      ];
    }
    const went = (label = 'We went', kind = second) =>
      kind(label, 'check', () => ctx.wentTo({ placeId: id, planId: plan?.id }), 'went');
    if (plan && planDue(plan, ctx.now())) {
      const fell = (e) =>
        once(e.currentTarget, () =>
          tap(ctx, { type: 'editPlan', id: plan.id, rev: plan.rev, changes: { status: 'cancelled' } }, { toast: 'Marked as fell through' }));
      return [went('We went', primary), P.buttonRow(directions(), second('It fell through', 'close', fell, 'fell'))];
    }
    if (plan) {
      const change = () => ctx.openPlan({ placeId: id, planId: plan.id });
      return [directions('primary'), P.buttonRow(second('Change plan', 'calendar', change, 'change'), went())];
    }
    const planIt = (label) => primary(label, 'calendar', () => ctx.openPlan({ placeId: id }), 'plan');
    return visits.length
      ? [planIt('Plan it again'), P.buttonRow(directions(), went('We went again'))]
      : [planIt('Plan it'), P.buttonRow(directions(), went())];
  }

  function links(place) {
    const list = [
      P.button({ label: 'Maps', icon: 'map', small: true, href: place.url }),
      place.phone ? P.button({ label: 'Call', icon: 'phone', small: true, href: `tel:${place.phone.replace(/[^\d+*#]/g, '')}` }) : null,
      place.bookingUrl ? P.button({ label: 'Book', icon: 'link', small: true, href: place.bookingUrl }) : null,
    ];
    return h('div', { class: 'link-row' }, list);
  }

  const keen = (on) =>
    keenOnce(null, async () => {
      if (!(await ctx.askNames())) return;
      await tap(ctx, { type: 'setKeen', id, keen: on });
    });

  function calendarPart(place, plan) {
    if (!calendar) {
      return keyed(
        P.button({ label: 'Add to calendar', small: true, onClick: () => { calendar = true; refresh(); sheet.body.querySelector('[data-key="phone-cal"]')?.focus(); } }),
        'calendar',
      );
    }
    if (fileUrl) URL.revokeObjectURL(fileUrl);
    fileUrl = URL.createObjectURL(new Blob([icsFor({ plan, place, now: ctx.now() })], { type: 'text/calendar' }));
    const name = `${place.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'dinner'}.ics`;
    return [
      keyed(P.button({ label: 'Phone calendar', small: true, href: fileUrl, download: name }), 'phone-cal'),
      keyed(P.button({ label: 'Google Calendar', small: true, href: googleCalendarUrl({ plan, place }) }), 'google-cal'),
    ];
  }

  function planSection(place, plan) {
    const name = (p) => ctx.name(p);
    const share = () => shareOrCopy({ text: shareText({ plan, place, name, now: ctx.now() }) }, 'Copied');
    return P.section(
      'Plan',
      h('p', { class: 'date', text: [longDate(plan.date, ctx.now()), plan.time].filter(Boolean).join(', ') }),
      h('p', { text: bookingLine(plan, name) }),
      plan.note ? h('p', { class: 'pre', text: plan.note }) : null,
      h(
        'div',
        { class: 'link-row' },
        calendarPart(place, plan),
        keyed(P.button({ label: 'Share', small: true, onClick: share }), 'share'),
        keyed(P.button({ label: 'Change', small: true, onClick: () => ctx.openPlan({ placeId: id, planId: plan.id }) }), 'change-plan'),
      ),
    );
  }

  function details(place) {
    const address = place.address
      ? keyed(
          h('button', { type: 'button', class: 'copy-line', onClick: () => copyText(place.address) }, h('span', { class: 'grow', text: place.address }), h('span', { class: 'quiet small', text: 'Copy' })),
          'address',
        )
      : null;
    const lines = [
      address,
      place.occasions.length ? h('p', { text: place.occasions.join(', ') }) : null,
      place.phone ? h('p', { class: 'tabular', text: place.phone }) : null,
      place.note ? h('p', { class: 'pre', text: place.note }) : null,
    ].filter(Boolean);
    const untagged = !place.cuisines.length && !place.price && !place.removedAt;
    return P.section(
      'Details',
      place.lookup === 'failed' ? h('p', { class: 'quiet', text: place.lookupError ?? 'Could not find its name.' }) : null,
      lines,
      untagged ? keyed(P.button({ label: 'Add details', class: 'button-start', onClick: () => openDetails(ctx, [id]) }), 'details') : null,
      !lines.length && !untagged && !place.cuisines.length && !place.price ? h('p', { class: 'quiet', text: 'No details yet.' }) : null,
    );
  }

  async function remove() {
    const place = find();
    const db = ctx.db();
    const visits = db.visits.filter((v) => v.placeId === id && !v.removedAt).length;
    const planned = db.plans.filter((p) => p.placeId === id && p.status === 'planned' && p.date >= today(ctx.now()));
    if (visits || planned.length) {
      const what = visits ? ` and its ${visits === 1 ? 'visit' : `${visits} visits`} from view` : '';
      const answer = await ask({
        title: `Remove ${place.name}${what}?`,
        text: planned.length ? `It is still planned for ${planned.map((p) => dayInSentence(p.date, ctx.now())).join(', ')}.` : undefined,
        primary: 'Keep it',
        other: 'Remove',
      });
      if (answer !== 'other') return;
    }
    const current = find();
    stop(); // the sheet is leaving: no redraw on the way out
    try {
      await ctx.act({ type: 'removePlace', id, rev: current.rev });
      sheet.close();
    } catch (error) {
      stop = live(ctx, signature, refresh);
      toast(error.message);
    }
  }

  function refresh() {
    const place = find();
    if (!place) return sheet.close(); // merged with its twin by the lookup
    const db = ctx.db();
    const plan = place.removedAt ? null : planOf(db.plans);
    const visits = db.visits.filter((v) => v.placeId === id && !v.removedAt).sort((a, b) => b.date.localeCompare(a.date));
    sheet.setTitle(lookingUp(place) ? 'Looking up the name' : place.name);
    sheet.setMeta(placeMeta(place));
    const me = ctx.me();
    const halves = P.keenHalves({ a: ctx.name('a'), b: ctx.name('b'), me, keen: place.keen, onToggle: keen });
    const mine = halves.querySelector('button');
    if (mine) keyed(mine, 'keen'); // keeps the focus across a redraw
    redraw(
      root,
      h('div', { class: 'stack' }, actions(place, plan, visits), links(place)),
      place.removedAt ? null : P.section('Who is keen', halves),
      plan ? planSection(place, plan) : null,
      details(place),
      P.section('Visits', visits.length ? visits.map((v) => visitCard(ctx, v, { named: false })) : h('p', { class: 'quiet', text: 'Not been yet.' })),
      place.removedAt
        ? null
        : h(
            'div',
            { class: 'stack' },
            keyed(P.button({ label: 'Edit place', kind: 'plain', icon: 'edit', onClick: () => openPlaceEdit(ctx, { id }) }), 'edit'),
            keyed(P.button({ label: 'Remove from the list', kind: 'problem', icon: 'remove', onClick: (e) => once(e.currentTarget, remove) }), 'remove'),
            addedLine(place),
          ),
    );
  }

  function addedLine(place) {
    if (!place.addedBy && !place.createdAt) return null;
    const by = place.addedBy ? ` by ${ctx.name(place.addedBy)}` : '';
    const on = place.createdAt ? `, ${dayMonth(today(place.createdAt), ctx.now())}` : '';
    return h('p', { class: 'quiet small center', text: `Added${by}${on}` });
  }

  stop = live(ctx, signature, refresh);
  return sheet;
}
