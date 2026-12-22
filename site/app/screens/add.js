// Add places: paste, see what happened, then tag each new one with a few taps.
import { foldName, LIMITS, livePlaces, PENDING_NAME } from '../core.js';
import { focus, h, mount } from '../dom.js';
import { icon } from '../icons.js';
import { isShortLink, parseEntries } from '../maps.js';
import { placeMark } from '../mark.js';
import { ask, openSheet } from '../sheet.js';
import { SECRET } from '../store.js';
import { toast } from '../toast.js';
import * as P from '../parts.js';
import { conflictChoice, keyed, live, otherOf, redraw, saveControl, tap } from './form-kit.js';
import { listed, withExtras } from './place-edit.js';
import { CUISINES, mergeEdit, OCCASIONS, PRICES } from './wording.js';

const DRAFT = 'add';
let current = null; // one Add sheet at a time: {sheet, dirty()}

const places = (n) => `${n} ${n === 1 ? 'place' : 'places'}`;
const hasShortLink = (text) =>
  parseEntries(text).some((e) => {
    try {
      return e.type === 'link' && isShortLink(e.url);
    } catch {
      return false;
    }
  });

/** openAdd(ctx, {text, mode}). mode 'share' is text sent from another app: filled in, saved by a tap on Add. */
export function openAdd(ctx, { text, mode } = {}) {
  // Beside a wide list the tabs stay in reach: typed names are not thrown away for a new sheet.
  if (current?.dirty()) return current.sheet;
  current?.sheet.close();
  const shared = mode === 'share' && !!text;
  const draft = ctx.store.getDraft(DRAFT) ?? '';
  const start = shared ? text : !text || draft.split('\n').includes(text) ? draft : [draft, text].filter(Boolean).join('\n');
  if (start && !shared) ctx.store.setDraft(DRAFT, start);

  let stop = () => {}; // whatever the sheet is showing now is watching
  let dirty = () => false;
  let closed = false;
  const sheet = openSheet({
    title: 'Add places',
    content: [],
    isDirty: () => dirty(),
    onClose: () => {
      closed = true;
      stop();
      if (current?.sheet === sheet) current = null;
    },
  });
  current = { sheet, dirty: () => dirty() };

  function entry(value) {
    stop();
    sheet.setTitle('Add places');
    const box = P.field({
      label: 'Google Maps links or names, one per line',
      multiline: true,
      rows: 6,
      value,
      attrs: { autocapitalize: 'sentences' },
      onInput: (next) => {
        // Beside shared text, what was already waiting in the box is kept.
        ctx.store.setDraft(DRAFT, shared ? [draft, next].filter(Boolean).join('\n') : next);
        changed();
      },
    });
    const paste = navigator.clipboard?.readText
      ? P.button({
          label: 'Paste',
          small: true,
          onClick: async () => {
            try {
              const clip = (await navigator.clipboard.readText()).trim();
              if (!clip) return;
              box.value = [box.value.trim(), clip].filter(Boolean).join('\n');
              box.input.dispatchEvent(new Event('input', { bubbles: true }));
            } catch {
              toast('Could not read the clipboard. Hold in the box and tap Paste.');
            }
          },
        })
      : null;
    const boxWrap = h('div', { class: 'paste-box' }, box.el, paste);
    const slow = h('p', { class: 'quiet small', text: 'Looking up the Maps links. This can take a few seconds.', hidden: true, role: 'status' });
    const add = saveControl(ctx, { label: 'Add', onClick: () => submit() });
    // As it arrived, shared text is one place: the first link, and the rest a suggested name.
    const asShared = () => shared && box.value === text;
    // Typed text is kept on this phone; shared text nobody has touched is not, so leaving asks.
    dirty = () => asShared();

    function changed() {
      const count = parseEntries(box.value).length;
      const over = !asShared() && count > LIMITS.entries;
      const secret = SECRET.test(box.value);
      box.setError(
        secret ? 'That is a private link. It was not added.' : over ? `That is ${count} lines. Add up to ${LIMITS.entries} at a time.` : null,
      );
      add.clear();
      add.setLabel('Add');
      add.block(!count || over || secret);
    }

    async function submit() {
      const textNow = box.value;
      const whole = asShared();
      const count = whole ? 1 : parseEntries(textNow).length;
      if (!count) return;
      if (paste) paste.hidden = true;
      const timer = setTimeout(() => (slow.hidden = !hasShortLink(textNow)), 4000);
      let result;
      await add.run(async () => {
        result = await ctx.act({ type: 'addPlaces', text: textNow, mode: whole ? 'share' : undefined });
      }, `Adding ${places(count)}`);
      clearTimeout(timer);
      slow.hidden = true;
      if (paste) paste.hidden = false;
      if (!result) {
        if (whole) ctx.store.setDraft(DRAFT, [draft, textNow].filter(Boolean).join('\n'));
        return;
      }
      const left = [shared ? draft : '', ...result.failed.map((f) => f.input)].filter(Boolean).join('\n');
      if (left) ctx.store.setDraft(DRAFT, left);
      else ctx.store.clearDraft(DRAFT);
      if (!closed) outcome(result);
    }

    sheet.setContent(
      boxWrap,
      h('p', { class: 'quiet small', text: 'You can paste several at once.' }),
      slow,
      P.button({ label: 'Share straight from Google Maps', kind: 'plain', onClick: () => ctx.openSettings({ part: 'share' }) }),
    );
    // In the foot it stays above the keyboard.
    sheet.setFoot(add.el);
    const release = ctx.store.hold();
    const off = ctx.store.subscribe(() => add.paint());
    stop = () => {
      release();
      off();
      stop = () => {};
    };
    changed();
    // No keyboard over shared text: it only needs the tap on Add.
    focus(shared && value === text ? add.button : box.input);
  }

  function outcome(result) {
    stop();
    sheet.setFoot();
    const ids = result.added.map((p) => p.id);
    const find = (id) => ctx.db().places.find((p) => p.id === id);
    const nameless = () =>
      ctx.state().mode === 'local' ? ids.map(find).filter((p) => p && !p.removedAt && p.lookup && p.name === PENDING_NAME) : [];
    const needNames = nameless().map((p) => p.id);
    const restored = new Set();
    const fields = new Map(); // id -> the name field, kept while the sheet is drawn again
    dirty = () => [...fields.values()].some((f) => f.value.trim());
    // Every way out that would drop a typed name asks first.
    const leave = async (go) => {
      if (dirty() && (await ask({ title: 'Leave without saving?', primary: 'Keep editing', other: 'Leave' })) !== 'other') return;
      fields.clear();
      go();
    };

    const line = (lead, text, extra) => h('div', { class: 'result-item' }, lead, h('div', null, text), extra);

    function title() {
      const added = ids.map(find).filter(Boolean);
      if (added.length === 1 && added[0].name !== PENDING_NAME) return `Added ${added[0].name}`;
      if (added.length) return `Added ${places(added.length)}`;
      return result.duplicates.length || result.restorable.length ? 'Nothing new to add' : 'Nothing was added';
    }

    function namesPart() {
      if (!needNames.length) return null;
      const rows = needNames.map(find).filter(Boolean).map((p, i) => {
        const field = fields.get(p.id) ?? P.field({ label: `Name for link ${i + 1}`, maxLength: 120 });
        fields.set(p.id, field);
        return h('div', { class: 'named-link' }, h('p', { class: 'quiet small link-text', text: p.url }), field.el);
      });
      const save = saveControl(ctx, { label: 'Save names', onClick: () => saveNames(save) });
      return P.section('Needs a name', rows, save.el);
    }

    async function saveNames(save) {
      const todo = [...fields].filter(([, field]) => field.value.trim());
      for (const [id, field] of todo) {
        const name = field.value.trim();
        const twin = livePlaces(ctx.db()).find((p) => p.id !== id && foldName(p.name) === foldName(name));
        field.setError(twin ? `You already have a place called ${twin.name}.` : null);
        if (twin) return field.input.focus();
      }
      if (!todo.length) return fields.values().next().value?.input.focus();
      const ok = await save.run(async () => {
        for (const [id, field] of todo) {
          await ctx.act({ type: 'editPlace', id, rev: find(id).rev, changes: { name: field.value.trim() } });
          needNames.splice(needNames.indexOf(id), 1);
          fields.delete(id);
        }
      });
      if (ok && !closed) draw();
    }

    function draw() {
      const added = ids.map(find).filter((p) => p && !needNames.includes(p.id));
      sheet.setTitle(title());
      const bring = (place) =>
        restored.has(place.id)
          ? h('p', { class: 'quiet', text: 'Back on the list' })
          : keyed(
              P.button({
                label: 'Bring back',
                small: true,
                onClick: async () => {
                  if (!(await tap(ctx, { type: 'restorePlace', id: place.id }))) return;
                  restored.add(place.id);
                  draw();
                },
              }),
              `back-${place.id}`,
            );
      const done = (kind) => keyed(P.button({ label: 'Done', kind, onClick: () => leave(() => sheet.close()) }), 'done');
      redraw(
        sheet.body,
        added.length
          ? P.section(
              null,
              added.map((p) =>
                line(
                  placeMark({ id: p.id, keen: p.keen }),
                  [
                    h('p', { class: ['row-name', p.name === PENDING_NAME && 'pending'], text: p.name }),
                    h('p', { class: 'row-meta', text: p.name === PENDING_NAME ? 'Added just now' : (p.area ?? '') }),
                  ],
                ),
              ),
            )
          : null,
        namesPart(),
        result.duplicates.length
          ? P.section(
              'Already on the list',
              result.duplicates.map(({ place }) =>
                line(
                  placeMark({ id: place.id, keen: place.keen }),
                  h('p', { class: 'row-name', text: place.name }),
                  keyed(P.button({ label: 'Open', small: true, onClick: () => ctx.openPlace(place.id) }), `open-${place.id}`),
                ),
              ),
            )
          : null,
        result.restorable.length
          ? P.section(
              'You removed these before',
              result.restorable.map(({ place }) => line(placeMark({ id: place.id }), h('p', { class: 'row-name', text: place.name }), bring(place))),
            )
          : null,
        result.failed.length
          ? P.section(
              'Could not add',
              result.failed.map((f) =>
                h(
                  'div',
                  { class: 'failed-item' },
                  h('p', { class: 'link-text', text: f.input }),
                  h('p', { class: 'field-error' }, icon('warning', { size: 20 }), h('span', { text: f.message })),
                ),
              ),
              keyed(P.button({ label: 'Try these again', onClick: () => leave(() => entry(result.failed.map((f) => f.input).join('\n'))) }), 'retry'),
            )
          : null,
        ids.map(find).filter(Boolean).length
          ? h(
              'div',
              { class: 'stack' },
              keyed(
                P.button({
                  label: 'Add details',
                  kind: needNames.length ? 'secondary' : 'primary',
                  onClick: () =>
                    leave(() => {
                      const list = ids.filter(find);
                      sheet.close();
                      openDetails(ctx, list);
                    }),
                }),
                'details',
              ),
              done('plain'),
            )
          : done('primary'),
      );
    }

    // Names typed here must not be wiped by a refresh; without them the list follows the lookups.
    if (needNames.length) {
      draw();
      stop = () => {};
    } else stop = live(ctx, () => ids.map(find), draw);
    sheet.scroll.scrollTop = 0;
    focus(sheet.el.querySelector('.sheet-title'));
  }

  entry(start);
  return sheet;
}

/** Quick details: cuisine, price and occasion, one place at a time, taps only. */
export function openDetails(ctx, ids) {
  let index = 0;
  let dirty = () => false;
  const list = ids.filter((id) => ctx.db().places.some((p) => p.id === id && !p.removedAt));
  if (!list.length) return null;
  const release = ctx.store.hold();
  const sheet = openSheet({ title: '', content: [], isDirty: () => dirty(), onClose: () => release() });

  function step() {
    const id = list[index];
    const place = ctx.db().places.find((p) => p.id === id && !p.removedAt);
    if (!place) return next();
    const tags = (of) => ({ cuisines: listed(CUISINES, of.cuisines), price: of.price, occasions: listed(OCCASIONS, of.occasions) });
    let record = place; // the version the chips are based on
    let base = tags(place);
    let clash = null;
    const chips = {
      cuisines: P.chipGroup({ legend: 'Cuisine', multiple: true, options: withExtras(CUISINES, base.cuisines), value: base.cuisines }),
      price: P.chipGroup({ legend: 'Price each', options: PRICES.map(([value, label, hint]) => ({ value, label, hint })), value: base.price }),
      occasions: P.chipGroup({ legend: 'Occasion', multiple: true, options: withExtras(OCCASIONS, base.occasions), value: base.occasions }),
    };
    const mine = () => {
      const out = {};
      for (const [key, group] of Object.entries(chips)) {
        const value = group.value;
        // The same choice tapped in another order is not a change.
        const same = Array.isArray(value) && value.length === base[key].length && value.every((v) => base[key].includes(v));
        out[key] = same ? base[key] : value;
      }
      return out;
    };
    const changes = () => mergeEdit(base, mine(), base).changes;
    dirty = () => Object.keys(changes()).length > 0;
    const last = index === list.length - 1;
    const top = h('div', { class: 'edit-conflict' });
    const save = saveControl(ctx, { label: last ? 'Done' : 'Next', onClick: () => submit() });
    async function submit() {
      const todo = changes();
      for (const key of clash?.keepTheirs() ?? []) delete todo[key];
      if (!Object.keys(todo).length) return next();
      let refused = null;
      const ok = await save.run(async () => {
        try {
          await ctx.act({ type: 'editPlace', id, rev: record.rev, changes: todo });
        } catch (error) {
          if (error.code !== 'conflict' || !error.current) throw error;
          refused = error.current;
        }
      });
      if (!ok) return;
      if (!refused) return next();
      const theirs = tags(refused);
      clash = conflictChoice(ctx.name(otherOf(ctx)), {
        labels: { cuisines: 'Cuisine', price: 'Price each', occasions: 'Occasion' },
        base,
        mine: mine(),
        theirs,
        kept: clash?.keepTheirs(),
        say: (key, value) => (key === 'price' ? '฿'.repeat(value ?? 0) : value.join(', ')),
        adopt: (key, value) => (chips[key].value = value),
      });
      record = refused;
      base = theirs;
      if (!clash) return submit(); // they changed other things: nothing to choose
      mount(top, clash.el);
      save.setLabel('Save this version');
      sheet.scroll.scrollTop = 0;
      focus(clash.el);
    }
    const skip = P.button({ label: 'Skip', kind: 'plain', onClick: () => next() });
    sheet.setTitle(place.name);
    sheet.setContent(
      list.length > 1 ? h('p', { class: 'step-count', text: `${index + 1} of ${list.length}` }) : null,
      top,
      chips.cuisines.el,
      chips.price.el,
      chips.occasions.el,
    );
    sheet.setFoot(skip, save.el);
    sheet.scroll.scrollTop = 0;
    focus(sheet.el.querySelector('.sheet-title'));
  }

  function next() {
    dirty = () => false;
    if (++index >= list.length) return sheet.close();
    step();
  }

  step();
  return sheet;
}
