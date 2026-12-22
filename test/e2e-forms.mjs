// node test/e2e-forms.mjs. The plan and review forms on small phones, the shortlist's buttons and the
// words around them, in a real browser against the fake GitHub.
import assert from 'node:assert/strict';
import { apply, seedDb, serialize } from '../site/app/core.js';
import { createFakeGitHub } from './fake-github.mjs';
import { launchChromium, phone, serve, shot } from './e2e-kit.mjs';
import { LIST } from './helpers.mjs';

const browser = await launchChromium();
if (!browser) {
  console.log('e2e-forms: skipped. No Playwright with a downloaded Chromium was found on this machine.');
  process.exit(0);
}
const site = await serve();
const TODAY = '2026-12-22'; // a Tuesday
const EVENING = `${TODAY}T19:00:00+07:00`;

/** A phone on a shared list of the seed places, after `build` has had its way with it. */
async function start(problems, build, { width = 390, height = 780 } = {}) {
  let n = 0;
  const run = (db, action, me) => apply(db, action, { me, now: EVENING, newId: () => `fixture-${++n}` });
  let db = run(seedDb(LIST), { type: 'setPeople', a: 'Sam', b: 'Alex' }, 'a').db;
  build((action, me = 'a') => (db = run(db, action, me).db), db.places.map((p) => p.id));
  const hub = createFakeGitHub({ content: serialize(db) });
  const net = { gate: null, refuse: false };
  const through = {
    async handle(request) {
      if (request.method === 'PUT') {
        if (net.gate) await net.gate;
        if (net.refuse) return { status: 403, headers: { 'access-control-allow-origin': '*' }, body: '{}' };
      }
      return hub.handle(request);
    },
  };
  const self = await phone(browser, site, { name: 'a', hub: through, width, height, problems });
  await self.page.clock.setFixedTime(new Date(EVENING));
  await self.page.goto(`${site.url}#repo=${hub.repo}&token=${hub.token}&me=a`);
  await self.page.locator('.tabs button').first().waitFor();
  await self.page.waitForFunction(() => localStorage.getItem('restaurants:cache:v2') !== null);
  return { ...self, hub, net };
}

const top = (page) => page.locator('dialog.sheet[open]:not(.closing)').last();
const button = (scope, name) => scope.getByRole('button', { name, exact: true }).first();
const click = (scope, name) => button(scope, name).click();
const tab = (page, name) => page.locator('.tabs button', { hasText: name }).click();
const twice = (locator) => locator.evaluate((node) => (node.click(), node.click()));
const rest = (ms = 500) => new Promise((done) => setTimeout(done, ms));
const settled = (page) => page.waitForFunction(() => !document.getAnimations().some((a) => a.playState === 'running' && a.effect.getTiming().iterations !== Infinity));

/** Wholly on screen (above `floor`), and what a tap in its middle would hit. */
async function reachable(locator, floor) {
  await locator.first().waitFor();
  return locator.first().evaluate((node, limit) => {
    const box = node.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return box.top >= 0 && box.bottom <= (limit ?? innerHeight) + 0.5 && node.contains(hit);
  }, floor);
}

/** A headless browser has no keyboard: say that 300px of the page are covered. */
const keyboard = (page, height) =>
  page.evaluate((covered) => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => innerHeight - covered });
    visualViewport.dispatchEvent(new Event('resize'));
  }, height);

/** Presses `save`, tries to type in `box` while it runs, then lets it fail. */
async function frozen(a, box, save) {
  let open;
  a.net.gate = new Promise((done) => (open = done));
  a.net.refuse = true;
  a.expected.push(/Failed to load resource/);
  await box.focus();
  const before = await box.inputValue();
  // As Enter would: the focus is still in the box when the save starts.
  await save.evaluate((node) => node.click());
  await rest(200);
  await a.page.keyboard.type('late');
  assert.equal(await box.inputValue(), before, 'typed into while saving');
  open();
  a.net.gate = null;
  await a.page.getByText('Not saved.').filter({ visible: true }).first().waitFor();
  assert.equal(await box.inputValue(), before, 'the text is intact');
  assert.ok(await box.evaluate((node) => node === document.activeElement), 'the focus is kept');
  await a.page.keyboard.type('!');
  assert.notEqual(await box.inputValue(), before, 'usable again');
  a.net.refuse = false;
}

const PRIVATE = 'https://example.test/restaurants/#repo=owner/data&token=github_pat_SECRET&me=b';
const drafts = (page) => page.evaluate(() => localStorage.getItem('restaurants:drafts:v2') ?? '');

const visited = (run, ids) => run({ type: 'saveVisit', id: 'v1', placeId: ids[0], date: TODAY });

const sizes = [{ width: 390, height: 780 }, { width: 360, height: 740 }];
const scenarios = Object.fromEntries(sizes.flatMap((size) => [
  [`Save plan is in reach from the start, ${size.width}x${size.height}`, async (problems) => {
    const a = await start(problems, () => {}, size);
    await a.page.locator('.hub').click();
    await click(a.page.locator('.winner'), 'Plan it');
    await settled(a.page);
    const save = top(a.page).locator('.sheet-foot .button.primary');
    assert.ok(await reachable(save), 'Save plan on opening');
    await shot(a.page, `plan-${size.width}`);
    const rows = await top(a.page).locator('.choice', { hasText: /^(Tonight|Tomorrow|Friday|Saturday)$/ }).evaluateAll((all) => all.map((c) => c.offsetTop));
    assert.ok(rows[0] === rows[1] && rows[2] === rows[3] && rows[1] !== rows[2], `the days are two rows of two: ${rows}`);
    assert.deepEqual(await top(a.page).getByRole('radiogroup', { name: 'Day' }).or(top(a.page).getByRole('group', { name: 'Day' })).first().locator('.choice').allInnerTexts(), ['Tonight', 'Tomorrow', 'Friday', 'Saturday']);

    await top(a.page).getByLabel('Note').focus();
    await keyboard(a.page, 300);
    assert.ok(await reachable(save, size.height - 300), 'Save plan above the keyboard');
    assert.ok(await reachable(top(a.page).getByLabel('Note'), size.height - 300), 'the box being typed in');
    await shot(a.page, `plan-keyboard-${size.width}`);
    await keyboard(a.page, 0);
    await a.context.close();
  }],
  [`Save review is in reach and its errors are seen, ${size.width}x${size.height}`, async (problems) => {
    const a = await start(problems, visited, size);
    await tab(a.page, 'Been');
    await click(a.page.locator('.view-been'), 'Add yours');
    await settled(a.page);
    const sheet = top(a.page);
    const save = sheet.locator('.sheet-foot .button.primary');
    assert.ok(await reachable(save), 'Save review on opening');
    await shot(a.page, `review-${size.width}`);

    await sheet.locator('.sheet-scroll').evaluate((node) => (node.scrollTop = node.scrollHeight));
    await save.click();
    const missing = sheet.getByText('Tap the plate to give a score.');
    assert.ok(await reachable(missing), 'the missing score is said where it is seen');
    await shot(a.page, `review-no-score-${size.width}`);

    await sheet.getByRole('radiogroup', { name: 'Rating' }).locator('input[tabindex="0"]').press('4');
    await sheet.getByLabel('What did it cost, for both?').fill('lots');
    await sheet.locator('.sheet-scroll').evaluate((node) => (node.scrollTop = 0));
    await save.click();
    assert.ok(await reachable(sheet.getByText('Type the cost as a whole number.')), 'the cost error');

    await sheet.getByLabel('What did it cost, for both?').fill('900');
    a.expected.push(/Failed to load resource/);
    await a.setOffline(true);
    await a.page.evaluate(() => dispatchEvent(new Event('offline')));
    await sheet.locator('.sheet-foot .reason').waitFor();
    assert.ok(await reachable(sheet.locator('.sheet-foot .reason')), 'why it cannot be saved');
    assert.ok(await reachable(save), 'and the button still there');
    await shot(a.page, `review-offline-${size.width}`);
    await a.context.close();
  }],
]));

Object.assign(scenarios, {
  async 'the reveal has no Save left in the foot'(problems) {
    const a = await start(problems, (run, ids) => {
      visited(run, ids);
      run({ type: 'saveReview', visitId: 'v1', rating: 5 }, 'b');
    });
    await tab(a.page, 'Been');
    await click(a.page.locator('.view-been'), 'Add yours');
    await top(a.page).getByRole('radiogroup', { name: 'Rating' }).locator('input[tabindex="0"]').press('4');
    await click(top(a.page), 'Save review');
    await top(a.page).getByRole('button', { name: 'Done', exact: true }).waitFor();
    assert.equal(await top(a.page).locator('.sheet-foot').isVisible(), false);
    await a.context.close();
  },

  async 'Done picking saves once, and a place been to keeps its plate while waiting'(problems) {
    const a = await start(problems, visited);
    await click(a.page.locator('.view-tonight'), 'Shortlist');
    const name = a.hub.db.places[0].name;
    await top(a.page).locator('.row-check', { hasText: name }).getByRole('checkbox').check();
    const commits = a.hub.commits.length;
    await twice(button(top(a.page), 'Done picking'));
    await top(a.page).getByText('has not finished picking.').waitFor();
    await rest();
    assert.equal(a.hub.commits.length, commits + 1);
    assert.equal(await top(a.page).locator('.row', { hasText: name }).locator('.mark-been').count(), 1);
    await shot(a.page, 'shortlist-waiting');
    await a.context.close();
  },

  async 'two taps on the shortlist’s Go here tonight make one plan'(problems) {
    const a = await start(problems, (run, ids) => {
      for (const me of ['a', 'b']) run({ type: 'saveShortlist', date: TODAY, placeIds: [ids[0]], done: true }, me);
    });
    await click(a.page.locator('.view-tonight'), 'Shortlist ready');
    let open;
    a.net.gate = new Promise((done) => (open = done));
    const go = top(a.page).locator('.sheet-body .button.primary');
    await twice(go);
    assert.match(await go.innerText(), /Saving/);
    open();
    a.net.gate = null;
    await a.page.waitForFunction(() => !document.querySelector('dialog.sheet'));
    await rest();
    assert.equal(a.hub.db.plans.filter((p) => p.status === 'planned').length, 1);
    await a.context.close();
  },

  async 'removing a place planned tonight reads as a sentence'(problems) {
    const a = await start(problems, (run, ids) => run({ type: 'savePlan', placeId: ids[0], date: TODAY, time: null, note: null, booked: false, booker: null }));
    await tab(a.page, 'Plans');
    await a.page.locator('.view-plans .row-main', { hasText: a.hub.db.places[0].name }).click();
    await click(top(a.page), 'Remove from the list');
    await top(a.page).getByText('It is still planned for tonight.').waitFor();
    await a.context.close();
  },
});

Object.assign(scenarios, {
  async 'a private link in Add is named and never kept'(problems) {
    const a = await start(problems, () => {});
    await tab(a.page, 'Add');
    const box = top(a.page).getByLabel('Google Maps links or names, one per line');
    await box.fill('Somsak');
    await box.fill(`Somsak\n${PRIVATE}`);
    await top(a.page).getByText('That is a private link. It was not added.').waitFor();
    assert.ok(await top(a.page).locator('.sheet-foot .button.primary').isDisabled());
    assert.ok(!(await drafts(a.page)).includes('SECRET'), 'kept in a draft');
    await a.context.close();
  },

  async 'a review is not saved as the other person'(problems) {
    const a = await start(problems, visited, { width: 1280, height: 800 });
    await tab(a.page, 'Been');
    await click(a.page.locator('.view-been'), 'Add yours');
    await top(a.page).getByRole('radiogroup', { name: 'Rating' }).locator('input[tabindex="0"]').press('4');
    await a.page.getByRole('button', { name: /^Settings/ }).filter({ visible: true }).first().click();
    await top(a.page).getByText('Alex', { exact: true }).first().click();
    await top(a.page).locator('.sheet-close').click();
    await a.page.waitForFunction(() => document.querySelectorAll('dialog.sheet').length === 1);
    await click(top(a.page), 'Save review');
    await top(a.page).getByText('This is Sam’s review.', { exact: false }).waitFor();
    await rest();
    assert.deepEqual(a.hub.db.visits[0].reviews, { a: null, b: null });
    await a.context.close();
  },

  async 'shortlist ticks do not move to the other person'(problems) {
    const a = await start(problems, () => {}, { width: 1280, height: 800 });
    await click(a.page.locator('.view-tonight'), 'Shortlist');
    const name = a.hub.db.places[0].name;
    const tick = () => top(a.page).locator('.row-check', { hasText: name }).getByRole('checkbox');
    await tick().check();
    await a.page.getByRole('button', { name: /^Settings/ }).filter({ visible: true }).first().click();
    await top(a.page).getByText('Alex', { exact: true }).first().click();
    await top(a.page).locator('.sheet-close').click();
    await a.page.waitForFunction(() => document.querySelectorAll('dialog.sheet').length === 1);
    assert.equal(await tick().isChecked(), false);
    await a.context.close();
  },

  async 'the plan form is frozen while it saves'(problems) {
    const a = await start(problems, () => {});
    await a.page.locator('.hub').click();
    await click(a.page.locator('.winner'), 'Plan it');
    await frozen(a, top(a.page).getByLabel('Note'), top(a.page).locator('.sheet-foot .button.primary'));
    await a.context.close();
  },

  async 'the review form is frozen while it saves'(problems) {
    const a = await start(problems, visited);
    await tab(a.page, 'Been');
    await click(a.page.locator('.view-been'), 'Add yours');
    await top(a.page).getByRole('radiogroup', { name: 'Rating' }).locator('input[tabindex="0"]').press('4');
    await frozen(a, top(a.page).getByLabel('Anything to remember?'), top(a.page).locator('.sheet-foot .button.primary'));
    await a.context.close();
  },

  async 'Add and Edit place are frozen while they save'(problems) {
    const a = await start(problems, () => {});
    await tab(a.page, 'Add');
    const box = top(a.page).getByLabel('Google Maps links or names, one per line');
    await box.fill('Somsak Kitchen');
    await frozen(a, box, top(a.page).locator('.sheet-foot .button.primary'));
    await top(a.page).locator('.sheet-close').click();
    await a.page.waitForFunction(() => !document.querySelector('dialog.sheet'));
    await tab(a.page, 'Places');
    await a.page.locator('.view-places .row-main', { hasText: a.hub.db.places[0].name }).click();
    await click(top(a.page), 'Edit place');
    await top(a.page).getByLabel('Note (optional)').fill('By the window');
    await frozen(a, top(a.page).getByLabel('Note (optional)'), top(a.page).locator('form .button.primary'));
    await a.context.close();
  },

  async 'the names are frozen while they save'(problems) {
    const a = await start(problems, () => {});
    await a.page.getByRole('button', { name: /^Settings/ }).filter({ visible: true }).first().click();
    await top(a.page).getByLabel('Fork').fill('Samuel');
    await frozen(a, top(a.page).getByLabel('Spoon'), top(a.page).locator('form .button'));
    await a.context.close();
  },
});

let failed = 0;
for (const [name, run] of Object.entries(scenarios)) {
  if (process.argv[2] && !name.includes(process.argv[2])) continue;
  const problems = [];
  try {
    await run(problems);
  } catch (error) {
    problems.push(error.message.split('\n').slice(0, 8).join('\n    '));
  }
  console.log(`${problems.length ? 'not ok' : 'ok'} - ${name}`);
  for (const problem of problems) console.log(`    ${problem}`);
  if (problems.length) failed++;
  await Promise.all(browser.contexts().map((c) => c.close()));
}
await browser.close();
await site.close();
process.exit(failed ? 1 : 0);
