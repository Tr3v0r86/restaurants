// The winner screen: the place's colour over everything but the tab bar.
import { openWinner, button, peopleButton, setWorking, withReason } from '../parts.js';
import { toast } from '../toast.js';
import { directionsUrl, lastVisit, placeMeta, scores } from '../filters.js';
import { tonight } from '../dates.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDay = (date, now) => {
  const [year, month, day] = date.split('-').map(Number);
  return `${day} ${MONTHS[month - 1]}${date.startsWith(tonight(now).slice(0, 4)) ? '' : ` ${year}`}`;
};

function facts(ctx, placeId) {
  const db = ctx.db();
  const place = db.places.find((p) => p.id === placeId && !p.removedAt);
  if (!place) return null;
  const me = ctx.me();
  const lines = [];
  const visit = lastVisit(db, placeId);
  if (visit) {
    const given = scores(visit, ctx.name, me);
    lines.push(`Last here ${longDay(visit.date, ctx.now())}.${given.length ? ` ${given.join(', ')}.` : ''}`);
    const again = [me, ctx.other()].map((p) => (p === me || visit.reviews[me] ? visit.reviews[p]?.orderAgain : null)).find(Boolean);
    if (again) lines.push(`Order again: ${again}`);
  }
  const plans = db.plans.filter((p) => p.placeId === placeId && p.status === 'planned');
  const other = ctx.other();
  return {
    place,
    meta: placeMeta(place),
    keenLine: place.keen.length === 2 ? 'You are both keen' : place.keen.includes(other) ? `${ctx.name(other)} is keen` : '',
    lines,
    plannedTonight: plans.some((p) => p.date === tonight(ctx.now())),
    plans: plans.length,
    offline: ctx.offline(),
    people: [ctx.name('a'), ctx.name('b'), me],
  };
}

/**
 * showWinner(ctx, {placeId, host, pointerY, returnFocus, oneLeft, onClose(reason), onNotTonight})
 * -> {update(), close(reason)}. onClose reasons: 'close', 'planned', 'notTonight', 'gone', 'away'.
 */
export function showWinner(ctx, { placeId, host, pointerY, returnFocus, oneLeft, onClose, onNotTonight }) {
  let view = null;
  let drawn = '';
  let closed = false;
  let plans = 0;

  function close(reason = 'away', ms = 0) {
    if (closed) return;
    closed = true;
    view?.close(ms);
    onClose?.(reason);
  }

  let going = false; // one plan however often it is tapped

  async function goTonight(event) {
    if (going) return;
    going = true;
    const node = event.currentTarget;
    setWorking(node, true);
    try {
      await ctx.act({ type: 'savePlan', placeId, date: tonight(ctx.now()), time: null, note: null, booked: false, booker: null });
      close('planned', 200);
    } catch (error) {
      setWorking(node, false);
      toast(`Not saved. ${error.message}`);
    } finally {
      going = false;
    }
  }

  function draw(animate) {
    // Nothing moves until a save is through: if it fails, the screen is still right.
    if (view && ctx.state().saving) return;
    const f = facts(ctx, placeId);
    if (!f) return close('gone');
    const key = JSON.stringify([f.place.name, f.meta, f.keenLine, f.lines, f.plannedTonight, f.offline, f.people, f.place.url, f.place.address]);
    // One more plan than when this opened: it has been planned, so the choosing is over.
    if (view && f.plans > plans) return close('planned', 200);
    plans = f.plans;
    if (key === drawn) return;
    drawn = key;
    const held = view?.el.contains(document.activeElement) ? document.activeElement.textContent : null;
    view?.close();

    const directions = (kind) => button({ label: 'Directions', icon: 'directions', kind, href: directionsUrl(f.place) });
    const plan = button({ label: 'Plan it', icon: 'calendar', onClick: () => ctx.openPlan({ placeId }) });
    let primary;
    if (f.plannedTonight) primary = directions('primary');
    else {
      primary = button({ label: 'Go here tonight', kind: 'primary', disabled: f.offline, onClick: goTonight });
      if (f.offline) primary = withReason(primary, 'You are offline, so this cannot be saved yet.');
    }
    const [a, b, me] = f.people;
    view = openWinner({
      host,
      place: f.place,
      meta: f.meta,
      keenLine: f.keenLine,
      lines: f.lines,
      primary,
      pair: f.plannedTonight ? [plan] : [directions('secondary'), plan],
      plain: button({
        label: oneLeft ? 'Not tonight' : 'Not tonight, spin again',
        kind: 'plain',
        onClick: () => {
          close('notTonight', 200);
          onNotTonight?.(f.place);
        },
      }),
      people: peopleButton({ a, b, me, onClick: () => ctx.openSettings({}) }),
      pointerY,
      returnFocus,
      animate,
      onClose: () => {
        if (closed) return;
        closed = true;
        onClose?.('close');
      },
    });
    if (held) [...view.el.querySelectorAll('button, a')].find((n) => n.textContent === held)?.focus({ preventScroll: true });
  }

  draw(true);
  return { update: () => !closed && draw(false), close };
}
