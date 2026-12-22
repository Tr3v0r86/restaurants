// Tonight's shortlist: up to three each, shown to each other only when both have finished.
import { h, mount } from '../dom.js';
import { finishMark, placeMark } from '../mark.js';
import { icon } from '../icons.js';
import { openSheet } from '../sheet.js';
import { toast } from '../toast.js';
import { button, checkRow, formError, rowList, setWorking, withReason } from '../parts.js';
import { tonight } from '../dates.js';
import { hasName, placeMeta, sortPlaces } from '../filters.js';

export const PICKS = 3;

/** Where tonight's shortlist stands for one person. Picks only count while their place is live. */
export function shortlistState(db, date, me) {
  const live = new Set(db.places.filter((p) => !p.removedAt).map((p) => p.id));
  const entry = db.shortlists[date] ?? {};
  const read = (person) => ({ ids: (entry[person]?.placeIds ?? []).filter((id) => live.has(id)), done: !!entry[person]?.done });
  const mine = read(me);
  const theirs = read(me === 'a' ? 'b' : 'a');
  const stage = mine.done && theirs.done ? 'ready' : mine.done ? 'waiting' : 'picking';
  const shared = stage === 'ready' ? mine.ids.filter((id) => theirs.ids.includes(id)) : [];
  return { stage, mine, theirs, shared, union: [...new Set([...mine.ids, ...theirs.ids])] };
}

/** Props for the chip at the start of the chips row. */
export function shortlistChip(ctx) {
  const { stage } = shortlistState(ctx.db(), tonight(ctx.now()), ctx.me());
  if (stage === 'ready') return { label: 'Shortlist ready', solid: true };
  if (stage === 'waiting') return { label: `Shortlist, waiting for ${ctx.name(ctx.other())}` };
  return { label: 'Shortlist' };
}

export async function openShortlist(ctx) {
  if (!(await ctx.askNames())) return;
  // Passing one phone between two people changes who it is; it is put back on close.
  const owner = ctx.me();
  const local = () => ctx.state().mode === 'local';
  const date = () => tonight(ctx.now());
  const body = h('div', { class: 'stack shortlist' });
  let draft = null; // ids being picked, before Done
  let passing = false; // phone-only: between the first pick and the second
  let drawn = '';
  let played = false;
  let stop = () => {};

  const sheet = openSheet({
    title: 'Tonight’s shortlist',
    content: body,
    onClose: () => {
      stop();
      if (ctx.me() !== owner) ctx.store.connect({ me: owner }).then(() => ctx.refresh());
    },
  });

  async function save(action, control) {
    if (control) setWorking(control, true);
    try {
      await ctx.act(action, { toast: false });
      return true;
    } catch (error) {
      if (control) setWorking(control, false);
      body.querySelector('.form-error')?.remove();
      body.append(formError(`Not saved. ${error.message}`));
      return false;
    }
  }

  const place = (id) => ctx.db().places.find((p) => p.id === id);
  const spinThese = (ids) => {
    ctx.prefs.setNotTonight(ids, false);
    ctx.prefs.setTicked(ids, true);
    ctx.prefs.fromShortlist = ids;
    sheet.close();
    ctx.go('tonight');
  };

  function picking(state) {
    draft ??= new Set(state.mine.ids);
    const db = ctx.db();
    const offline = ctx.offline();
    const all = sortPlaces(db.places.filter((p) => !p.removedAt && hasName(p)), 'keen');
    const total = h('span', { class: 'tabular', role: 'status' });
    const full = h('p', { class: 'quiet small', text: 'Three is the limit.' });
    const done = button({
      label: 'Done picking',
      kind: 'primary',
      disabled: offline,
      onClick: async () => {
        const ok = await save({ type: 'saveShortlist', date: date(), placeIds: [...draft], done: true }, done);
        if (!ok) return;
        draft = null;
        passing = local() && !shortlistState(ctx.db(), date(), ctx.me()).theirs.done;
        update(true);
      },
    });
    const rows = all.map((p) => {
      const row = checkRow({
        place: p,
        meta: placeMeta(p),
        keen: p.keen,
        been: db.visits.some((v) => v.placeId === p.id && !v.removedAt),
        checked: draft.has(p.id),
        onChange: (on) => {
          if (on) draft.add(p.id);
          else draft.delete(p.id);
          sync();
        },
      });
      return row;
    });
    function sync() {
      total.textContent = `${draft.size} of ${PICKS}`;
      full.hidden = draft.size < PICKS;
      for (const row of rows) {
        const off = draft.size >= PICKS && !row.input.checked;
        row.input.disabled = off;
        row.classList.toggle('off', off);
      }
      if (!offline) done.disabled = !draft.size;
    }
    sheet.setFoot(total, offline ? withReason(done, 'You are offline, so this cannot be saved yet.') : done);
    mount(
      body,
      h('p', { text: 'Pick up to three each. You see each other’s picks when you have both finished.' }),
      full,
      h('div', { class: 'flush' }, rowList(rows)),
    );
    sync();
  }

  function pass() {
    const next = ctx.other();
    sheet.setFoot();
    mount(
      body,
      h('p', { text: `Now pass the phone to ${ctx.name(next)}` }),
      button({
        label: `${ctx.name(next)} is ready`,
        kind: 'primary',
        onClick: async () => {
          passing = false;
          await ctx.store.connect({ me: next });
          ctx.refresh();
          update(true);
        },
      }),
    );
  }

  function waiting(state) {
    sheet.setFoot();
    mount(
      body,
      h('div', { class: 'flush' }, h('ul', { class: 'rows', 'aria-label': 'Your picks' }, state.mine.ids.map((id) => h('li', { class: 'row' }, h('span', { class: 'row-main' }, placeMark({ id, keen: place(id).keen }), h('span', { class: 'row-name', text: place(id).name })))))),
      h('p', { text: `${ctx.name(ctx.other())} has not finished picking.` }),
      button({
        label: 'Change my picks',
        kind: 'plain',
        onClick: () => save({ type: 'saveShortlist', date: date(), placeIds: state.mine.ids, done: false }),
      }),
    );
  }

  function reveal(state) {
    sheet.setFoot();
    const me = ctx.me();
    const column = (person) => {
      const picks = (person === me ? state.mine : state.theirs).ids;
      const ordered = [...picks].sort((a, b) => state.shared.includes(b) - state.shared.includes(a));
      return h(
        'div',
        null,
        h('p', { class: 'visit-who' }, h('span', null, icon(person === 'a' ? 'fork' : 'spoon', { size: 20 }), ctx.name(person))),
        ordered.map((id) => {
          let mark;
          if (state.shared.includes(id)) {
            const finished = finishMark({ id, width: 56 });
            mark = finished.el;
            if (!played) requestAnimationFrame(() => finished.play());
          } else mark = placeMark({ id, keen: [person] });
          return h('button', { type: 'button', class: 'pick pick-button', onClick: () => ctx.openPlace(id) }, mark, h('span', { text: place(id).name }));
        }),
      );
    };
    const n = state.shared.length;
    const words = n === 1 ? `You both picked ${place(state.shared[0]).name}` : n > 1 ? `You both picked ${n} places` : 'No match';
    let primary = null;
    if (n === 1) {
      const id = state.shared[0];
      const planned = ctx.db().plans.some((p) => p.placeId === id && p.status === 'planned' && p.date === date());
      primary = button({
        label: planned ? 'Planned for tonight' : 'Go here tonight',
        kind: 'primary',
        disabled: planned || ctx.offline(),
        onClick: async () => {
          try {
            await ctx.act({ type: 'savePlan', placeId: id, date: date(), time: null, note: null, booked: false, booker: null });
            sheet.close();
            ctx.go('tonight');
          } catch (error) {
            toast(`Not saved. ${error.message}`);
          }
        },
      });
      if (!planned && ctx.offline()) primary = withReason(primary, 'You are offline, so this cannot be saved yet.');
    } else if (n > 1) primary = button({ label: 'Spin between them', kind: 'primary', onClick: () => spinThese(state.shared) });
    else if (state.union.length) primary = button({ label: `Spin all ${state.union.length}`, kind: 'primary', onClick: () => spinThese(state.union) });
    mount(
      body,
      h('div', { class: 'picks' }, column('a'), column('b')),
      h('p', { class: 'verdict', text: words, role: 'status' }),
      primary,
      button({
        label: 'Start again',
        kind: 'plain',
        onClick: async () => {
          draft = null;
          played = false;
          const day = date();
          if (!(await save({ type: 'clearShortlist', date: day }))) return;
          // On one phone the other person's picks are cleared too.
          if (local() && ctx.db().shortlists[day]) {
            const first = ctx.me();
            await ctx.store.connect({ me: ctx.other() });
            await save({ type: 'clearShortlist', date: day });
            await ctx.store.connect({ me: first });
            ctx.refresh();
          }
        },
      }),
    );
    played = true;
  }

  function update(force = false) {
    if (!ctx.db()) return;
    const state = shortlistState(ctx.db(), date(), ctx.me());
    const names = ctx.db().places.map((p) => [p.id, p.name, p.removedAt]);
    // While picking, what the other phone does must not move the ticks.
    const key = JSON.stringify([passing, ctx.me(), ctx.offline(), names, state.stage === 'picking' ? 'picking' : state]);
    if (!force && key === drawn) return;
    drawn = key;
    if (passing) pass();
    else if (state.stage === 'ready') reveal(state);
    else if (state.stage === 'waiting') waiting(state);
    else picking(state);
  }

  update(true);
  stop = ctx.watch(() => update());
  return sheet;
}
