// node test/e2e-app.mjs [name]. The app shell in a real browser: forgetting a phone, the Android
// share target, updating from one version to the next, the Add sheet, the winner and the toast.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPreview } from '../tools/serve.mjs';
import { createFakeGitHub } from './fake-github.mjs';
import { launchChromium, phone, serve, shot } from './e2e-kit.mjs';
import { seeded } from './helpers.mjs';

const browser = await launchChromium();
if (!browser) {
  console.log('e2e-app: skipped. No Playwright with a downloaded Chromium was found on this machine.');
  process.exit(0);
}
const fakeHub = () => createFakeGitHub({ repo: 'owner/data', token: 'github_pat_test', content: seeded() });

const top = (page) => page.locator('dialog.sheet[open]:not(.closing)').last();
const click = (scope, name) => scope.getByRole('button', { name, exact: true }).first().click();
const tab = (page, name) => page.locator('.tabs button', { hasText: name }).click();
const sees = (locator) => locator.first().waitFor({ state: 'visible' });
const heading = (page, name) => page.getByRole('heading', { name, exact: true });
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const box = (page) => top(page).getByLabel('Google Maps links or names, one per line');
const places = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('restaurants:db:v2') ?? 'null')?.places.length ?? null);
const noSheets = (page) => page.waitForFunction(() => !document.querySelector('dialog.sheet') && !history.state?.sheet);

/** A site of its own, so that its files can change; remembers every request that reached the host. */
async function host(root) {
  const server = createPreview(root);
  const seen = [];
  server.prependListener('request', (req) => seen.push(`${req.method} ${req.url}`));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return {
    seen,
    url: `http://127.0.0.1:${server.address().port}/restaurants/`,
    close: () => new Promise((done) => (server.closeAllConnections(), server.close(done))),
  };
}

async function open(site, options) {
  const a = await phone(browser, site, options);
  await a.page.goto(site.url);
  await sees(a.page.locator('.hub'));
  return a;
}

const controlled = async (page) => {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
};

/** What Android does for a POST share target: a form post to the app's address. */
async function share(page, site, fields) {
  await page.goto(`${site.url}manifest.webmanifest`);
  await Promise.all([
    page.waitForURL((url) => url.pathname === '/restaurants/' && !url.search),
    page.evaluate(({ fields, action }) => {
      const form = document.createElement('form');
      Object.assign(form, { method: 'post', action });
      for (const [name, value] of Object.entries(fields)) form.append(Object.assign(document.createElement('input'), { name, value }));
      document.body.append(form);
      form.submit();
    }, { fields, action: site.url }),
  ]);
  await sees(page.locator('.hub'));
}

// ---- scenarios ----

async function forget(problems) {
  const site = await serve();
  const hub = fakeHub();
  hub.write({ ...hub.db, people: { a: 'Sam', b: 'Alex' }, seeded: false });
  const a = await phone(browser, site, { name: 'forget', hub, problems });
  const A = a.page;
  const link = `${site.url}#repo=${hub.repo}&token=${hub.token}&me=a`;
  const stored = () => A.evaluate(() => localStorage.getItem('restaurants:link:v2'));
  await A.goto(link);
  await sees(A.locator('.hub'));
  await tab(A, 'Places');
  await A.getByRole('button', { name: /^Settings/ }).filter({ visible: true }).first().click();
  await click(top(A), 'Forget this phone');
  await click(top(A), 'Forget this phone');
  await A.waitForFunction(() => !localStorage.getItem('restaurants:link:v2'));
  await noSheets(A);
  for (let i = 0; i < 2; i++) {
    await A.evaluate(() => void setTimeout(() => history.back()));
    await pause(700);
    if (A.url().startsWith(site.url)) {
      assert.equal(await stored(), null, `Back ${i + 1} reconnected the forgotten phone`);
      assert.ok(!A.url().includes('token='), `Back ${i + 1} leaves the token in the address`);
    }
  }
  await A.evaluate(() => void setTimeout(() => history.forward()));
  await pause(1500);
  assert.ok(A.url().startsWith(site.url));
  assert.equal(await stored(), null, 'Forward reconnected');
  await A.reload();
  await sees(A.locator('.hub'));
  assert.equal(await stored(), null, 'reload reconnected');
  // A link pasted into the address again does connect.
  await A.goto(link);
  await A.waitForFunction(() => !!localStorage.getItem('restaurants:link:v2'));
  await a.context.close();
  await site.close();
}

/** With storage blocked nothing marks the phone as forgotten but the page and its history. */
async function forgetBlocked(problems) {
  const site = await serve();
  const hub = fakeHub();
  hub.write({ ...hub.db, people: { a: 'Sam', b: 'Alex' }, seeded: false });
  let asked = 0;
  const counted = { handle: (request) => (asked++, hub.handle(request)) };
  const a = await phone(browser, site, { name: 'forget blocked', hub: counted, problems });
  await a.context.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { configurable: true, get: () => { throw new DOMException('blocked', 'SecurityError'); } });
  });
  const A = a.page;
  const link = `${site.url}#repo=${hub.repo}&token=${hub.token}&me=a`;
  await A.goto(link);
  await sees(A.locator('.hub'));
  // Entries that hold the link: one per tab, and one under Settings.
  await tab(A, 'Places');
  await tab(A, 'Plans');
  await A.getByRole('button', { name: /^Settings/ }).filter({ visible: true }).first().click();
  await click(top(A), 'Forget this phone');
  await click(top(A), 'Forget this phone');
  await noSheets(A);
  await pause(500);
  const before = asked;
  const stays = async (what) => {
    await sees(A.locator('.tabs button'));
    await pause(700);
    assert.equal(asked, before, `${what}: joined again`);
    assert.ok(!A.url().includes('token='), `${what}: ${A.url()}`);
  };
  await A.reload();
  await stays('reload');
  for (let i = 0; i < 3 && A.url().startsWith(site.url); i++) {
    await A.evaluate(() => void setTimeout(() => history.back()));
    await pause(500);
    if (!A.url().startsWith(site.url)) break;
    await stays(`Back ${i + 1}`);
    await A.reload();
    await stays(`reload after Back ${i + 1}`);
  }
  // A link opened anew does connect, and stays connected over a reload.
  await A.goto(`${site.url}manifest.webmanifest`);
  await A.goto(link);
  await sees(A.locator('.hub'));
  await pause(500);
  assert.ok(asked > before, 'a new link connects');
  const joined = asked;
  await A.reload();
  await sees(A.locator('.hub'));
  await pause(500);
  assert.ok(asked > joined, 'and connects again on reload');
  await a.context.close();
  await site.close();
}

async function sharing(problems) {
  const site = await host();
  const a = await open(site, { name: 'share', problems, sw: true });
  const A = a.page;
  await controlled(A);
  const manifest = await (await a.context.request.get(`${site.url}manifest.webmanifest`)).json();
  assert.equal(manifest.share_target.method, 'POST');
  const count = await places(A);
  site.seen.length = 0;

  await share(A, site, { title: 'Green Table', text: 'https://maps.app.goo.gl/abc123' });
  await sees(heading(A, 'Add places'));
  assert.equal(await box(A).inputValue(), 'Green Table\nhttps://maps.app.goo.gl/abc123');
  await pause(500);
  assert.equal(await places(A), count, 'shared text was saved without a tap');
  assert.ok(!site.seen.some((r) => r.startsWith('POST') || /Green|goo\.gl/.test(r)), `the host saw the share: ${site.seen}`);
  await click(top(A), 'Add');
  await sees(heading(A, 'Added Green Table'));
  assert.equal(await places(A), count + 1);

  // A private link shared by mistake goes nowhere.
  const secret = `${site.url}#repo=owner/data&token=github_pat_SECRET&me=b`;
  for (const fields of [{ text: secret }, { url: secret }, { text: `look ${encodeURIComponent(secret)}` }]) {
    await share(A, site, fields);
    await sees(A.getByText('That is a private link. It was not added.'));
    assert.equal(await A.locator('dialog.sheet').count(), 0);
  }
  const kept = await A.evaluate(async () => {
    const out = [JSON.stringify({ ...localStorage })];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) out.push(request.url, /share/.test(name) ? await (await cache.match(request)).text() : '');
    }
    return out.join('\n');
  });
  assert.ok(!kept.includes('SECRET'), 'the private link was stored');

  // The same by an ordinary address: filled in, never saved; a private link neither.
  site.seen.length = 0;
  const before = await places(A);
  await A.goto(`${site.url}?text=Night%20Noodles`);
  await sees(heading(A, 'Add places'));
  assert.equal(await box(A).inputValue(), 'Night Noodles');
  await pause(500);
  assert.equal(await places(A), before);
  assert.ok(!A.url().includes('?'), 'the address is cleaned');
  await A.goto(`${site.url}?text=${encodeURIComponent(secret)}`);
  await sees(A.getByText('That is a private link. It was not added.'));
  assert.equal(await A.locator('dialog.sheet').count(), 0);
  assert.ok(!site.seen.some((r) => /SECRET|Noodles/.test(r)), `the host saw the query: ${site.seen}`);
  await a.context.close();
  await site.close();
}

async function update(problems) {
  const root = mkdtempSync(join(tmpdir(), 'wheel-update-'));
  cpSync(fileURLToPath(new URL('../site', import.meta.url)), root, { recursive: true });
  const main = readFileSync(join(root, 'app/main.js'), 'utf8');
  const worker = readFileSync(join(root, 'sw.js'), 'utf8');
  const page = readFileSync(join(root, 'index.html'), 'utf8');
  const shell = [...worker.match(/const SHELL = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
  // The worker keeps only files that match its VERSION, so each release is fingerprinted.
  const release = (name, html = page) => {
    writeFileSync(join(root, 'app/main.js'), `${main}\nwindow.build = '${name}';\n`);
    writeFileSync(join(root, 'index.html'), html);
    const hash = createHash('sha256');
    for (const path of shell) hash.update(path).update(readFileSync(join(root, path === './' ? 'index.html' : path)));
    const version = hash.digest('hex').slice(0, 12);
    writeFileSync(join(root, 'sw.js'), worker.replace(/const VERSION = '[^']*'/, `const VERSION = '${version}'`));
    return version;
  };
  // First the older page, which has no worker, then this one over it.
  writeFileSync(join(root, 'index.html'), '<!doctype html><title>old</title><p>old page</p>');
  const site = await host(root);
  const a = await phone(browser, site, { name: 'update', problems, sw: true });
  const A = a.page;
  await A.goto(site.url);
  release('A');
  await A.reload();
  await sees(A.locator('.hub'));
  await controlled(A);
  let loads = 0;
  A.on('load', () => loads++);
  await pause(500);
  assert.equal(loads, 0, 'a first install reloads nothing');
  await A.reload();
  await controlled(A);
  loads = 0;

  const hide = (hidden) =>
    A.evaluate((hidden) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  const versions = () => A.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('restaurants-shell-')).sort());
  const state = () => A.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()).waiting);

  const newest = release('B', page.replace('</body>', '<!-- B -->\n</body>'));
  await A.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await A.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration()).waiting);
  await pause(1500);
  assert.equal(await state(), true, 'the new worker waits');
  assert.equal(await A.evaluate(() => window.build), 'A');
  assert.equal(await A.evaluate(async () => (await (await fetch('./app/main.js')).text()).includes("'A'")), true, 'the old page gets old files');
  assert.equal((await versions()).length, 2);

  // A sheet open, in the background: still waiting.
  await tab(A, 'Add');
  await box(A).fill('half typed');
  await hide(true);
  await pause(2000);
  assert.equal(await state(), true, 'not while a sheet is open');
  assert.equal(loads, 0);
  await hide(false);
  await top(A).locator('.sheet-close').click();
  await noSheets(A);
  await pause(1500);
  assert.equal(await state(), true, 'not while being looked at');

  // Idle and in the background: the new version, after one reload.
  await hide(true);
  await A.waitForFunction(() => window.build === 'B', null, { timeout: 8000 });
  await pause(2500);
  assert.equal(loads, 1, 'exactly one reload');
  assert.deepEqual(await versions(), [`restaurants-shell-${newest}`]);
  await a.context.close();
  await site.close();
  rmSync(root, { recursive: true, force: true });
}

async function adding(problems) {
  const site = await serve();
  const a = await open(site, { name: 'adding', problems });
  const A = a.page;
  await tab(A, 'Add');
  await box(A).fill('https://maps.app.goo.gl/noName42\nSomsak');
  await click(top(A), 'Add');
  const name = () => top(A).getByLabel('Name for link 1');
  await sees(name());
  await name().fill('Corner Table');
  for (const exit of ['Done', 'Add details']) {
    await click(top(A), exit);
    await sees(heading(A, 'Leave without saving?'));
    await click(top(A), 'Keep editing');
    await pause(400);
    assert.equal(await name().inputValue(), 'Corner Table', `${exit} kept the name`);
  }
  await click(top(A), 'Done');
  await click(top(A), 'Leave');
  await noSheets(A);

  // Bringing a removed place back redraws the sheet, not the typed name.
  await tab(A, 'Places');
  await A.locator('.view-places .row', { hasText: 'Kaiju' }).locator('.row-main').click();
  await click(top(A), 'Remove from the list');
  await noSheets(A);
  await tab(A, 'Add');
  await box(A).fill('https://maps.app.goo.gl/noName43\nKaiju');
  await click(top(A), 'Add');
  await name().fill('Side Door');
  await click(top(A), 'Bring back');
  await sees(top(A).getByText('Back on the list'));
  assert.equal(await name().inputValue(), 'Side Door');
  await a.context.close();
  await site.close();
}

/** Both phones tag the same place; the second is asked, not overwritten on. */
async function details(problems) {
  const site = await serve();
  const hub = fakeHub();
  hub.write({ ...hub.db, people: { a: 'Sam', b: 'Alex' }, seeded: false });
  const a = await phone(browser, site, { name: 'details', hub, problems });
  const A = a.page;
  await A.goto(`${site.url}#repo=${hub.repo}&token=${hub.token}&me=a`);
  await sees(A.locator('.hub'));
  await tab(A, 'Add');
  await box(A).fill('Twice Tagged');
  await click(top(A), 'Add');
  await sees(heading(A, 'Added Twice Tagged'));
  await click(top(A), 'Add details');
  await sees(heading(A, 'Twice Tagged'));
  await top(A).getByRole('button', { name: 'Japanese' }).click();
  await top(A).getByRole('button', { name: /^฿฿under|^฿฿ ?300/ }).first().click();
  const other = hub.db;
  const theirs = other.places.find((p) => p.name === 'Twice Tagged');
  Object.assign(theirs, { cuisines: ['Italian'], rev: theirs.rev + 1 });
  hub.write(other);
  const saved = () => hub.db.places.find((p) => p.name === 'Twice Tagged');
  await click(top(A), 'Done');
  await sees(top(A).getByText('Alex changed this while you were editing.'));
  assert.deepEqual(saved().cuisines, ['Italian'], 'nothing is overwritten before the choice');
  await top(A).getByText("Alex's: Italian").click();
  await click(top(A), 'Save this version');
  await noSheets(A);
  assert.deepEqual(saved().cuisines, ['Italian']);
  assert.equal(saved().price, 2);
  await a.context.close();
  await site.close();
}

async function winner(problems) {
  const site = await serve();
  const a = await open(site, { name: 'winner', problems, height: 844 });
  const A = a.page;
  await A.locator('.hub').focus();
  await A.keyboard.press('Enter');
  await sees(A.locator('.winner-name'));
  const covered = () =>
    A.evaluate(() => [...document.querySelectorAll('.view-tonight button')].filter((b) => !b.closest('[inert]') && b.checkVisibility()).length);
  assert.equal(await covered(), 0, 'controls under the winner can still be reached');
  for (let i = 0; i < 12; i++) {
    await A.keyboard.press('Shift+Tab');
    assert.equal(await A.evaluate(() => !!document.activeElement.closest('.view-tonight')), false, 'focus went under the winner');
  }
  assert.equal(await A.locator('.tabs').evaluate((n) => !!n.closest('[inert]')), false);
  await click(A.locator('.winner'), 'Close');
  await A.locator('.winner').waitFor({ state: 'detached' });
  assert.equal(await A.evaluate(() => document.activeElement.className), 'hub', 'focus returns to the wheel');
  // Leaving by a tab also gives Tonight back.
  await A.keyboard.press('Enter');
  await sees(A.locator('.winner-name'));
  await tab(A, 'Places');
  await tab(A, 'Tonight');
  assert.ok((await covered()) > 0);
  await a.context.close();
  await site.close();
}

/** Controls (not the toast's own) that the toast lies over. */
const coveredByToast = (page) =>
  page.evaluate(() => {
    const toast = document.querySelector('.toast').getBoundingClientRect();
    return [...document.querySelectorAll('button, a[href]')]
      .filter((el) => !el.closest('.toast, [inert]') && el.checkVisibility({ checkVisibilityCSS: true }))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.left < toast.right && r.right > toast.left && r.top < toast.bottom && r.bottom > toast.top;
      })
      .map((el) => el.textContent.trim() || el.getAttribute('aria-label') || el.className);
  });

async function look(problems) {
  const site = await serve();
  for (const [width, height] of [[390, 844], [390, 664], [320, 568], [1280, 800]]) {
    const a = await open(site, { name: `toast ${width}x${height}`, problems, width, height });
    const A = a.page;
    await A.locator('.hub').click();
    await click(A.locator('.winner'), 'Not tonight, spin again').catch(() => A.locator('.winner').getByRole('button', { name: /Not tonight/ }).click());
    await sees(A.locator('.toast-action'));
    await pause(600);
    const close = A.locator('.winner').getByRole('button', { name: 'Close' });
    await sees(close);
    await close.click();
    await A.locator('.winner').waitFor({ state: 'detached' });
    await pause(300);
    await shot(A, `toast-${width}x${height}`);
    assert.deepEqual(await coveredByToast(A), [], `${width}x${height}: the toast covers controls`);
    await a.context.close();
  }

  // The close button's ring: none after a tap, inside the sheet when the keyboard shows it.
  const a = await open(site, { name: 'ring', problems, height: 844 });
  const A = a.page;
  const ring = () => top(A).locator('.sheet-close').evaluate((n) => (document.activeElement === n ? getComputedStyle(n).outlineStyle : 'not focused'));
  await A.locator('.view-tonight').getByRole('button', { name: 'Filter' }).click();
  await pause(400);
  assert.equal(await ring(), 'none', 'a ring after a tap');
  await shot(A, 'sheet-tap');
  await A.keyboard.press('Shift+Tab');
  await A.keyboard.press('Tab');
  await A.keyboard.press('Shift+Tab');
  await top(A).locator('.sheet-close').focus();
  assert.equal(await ring(), 'solid', 'a ring for the keyboard');
  await shot(A, 'sheet-keyboard');
  // Every point of the ring is inside the sheet's curved top.
  const outside = await top(A).evaluate((sheet) => {
    const s = sheet.getBoundingClientRect();
    const b = sheet.querySelector('.sheet-close').getBoundingClientRect();
    const [a, h, ring, radius] = [s.width / 2, 32, 5, 11];
    const cx = b.right + ring - radius;
    const cy = b.top - ring + radius;
    const out = [];
    for (let deg = 0; deg <= 90; deg += 5) {
      const x = cx + radius * Math.cos((deg * Math.PI) / 180);
      const y = cy - radius * Math.sin((deg * Math.PI) / 180);
      const edge = s.top + (x > s.right - a ? h - h * Math.sqrt(Math.max(0, 1 - ((x - (s.right - a)) / a) ** 2)) : 0);
      if (y < edge - 0.5 || x > s.right) out.push(`${deg}: ${Math.round(edge - y)}px`);
    }
    return out;
  });
  assert.deepEqual(outside, [], 'the ring leaves the sheet');
  await a.context.close();
  await site.close();
}

async function joining(problems) {
  const site = await serve();
  const hub = fakeHub();
  hub.write({ ...hub.db, people: { a: 'Sam', b: 'Alex' } });
  let down = true;
  const flaky = { handle: (request) => (down ? null : hub.handle(request)) };
  const a = await phone(browser, site, { name: 'joining', hub: flaky, problems, height: 780 });
  a.expected.push(/Failed to load resource/);
  const A = a.page;
  const link = `${site.url}#repo=${hub.repo}&token=${hub.token}&me=a`;
  const stored = () => A.evaluate(() => JSON.parse(localStorage.getItem('restaurants:link:v2')));

  // A new phone whose link cannot be checked shows no list to add to.
  await A.goto(link);
  await sees(A.getByRole('button', { name: 'Try again' }));
  await tab(A, 'Add');
  await pause(300);
  assert.equal(await A.locator('dialog.sheet').count(), 0, 'nothing can be added before joining');
  assert.equal(await A.locator('.hub').filter({ visible: true }).count(), 0, 'the local list is not shown');
  await shot(A, 'joining-failed');
  down = false;
  await click(A, 'Try again');
  await sees(A.locator('.hub'));
  assert.equal((await stored()).me, 'a');

  // A double tap on the keen button does not toggle it straight back.
  await tab(A, 'Places');
  const keen = A.locator('.view-places .keen-button').first();
  const was = await keen.getAttribute('aria-pressed');
  await keen.dblclick();
  await pause(600);
  assert.notEqual(await keen.getAttribute('aria-pressed'), was);

  // Changing whose phone it is stays changed after going back through older entries.
  await A.getByRole('button', { name: /^Settings/ }).filter({ visible: true }).first().click();
  await top(A).getByText('Alex', { exact: true }).first().click();
  await top(A).locator('.sheet-close').click();
  await noSheets(A);
  await tab(A, 'Tonight');
  await pause(700);
  assert.equal((await stored()).me, 'b');
  assert.ok(A.url().endsWith('&me=b'), A.url());
  await a.context.close();

  // A phone with places of its own is asked, or told where they went.
  for (const seededList of [true, false]) {
    const other = fakeHub();
    other.write({ ...other.db, seeded: seededList, people: { a: 'Sam', b: 'Alex' } });
    const b = await phone(browser, site, { name: `own list ${seededList}`, hub: other, problems, height: 780 });
    const B = b.page;
    await B.goto(site.url);
    await tab(B, 'Add');
    await box(B).fill('Mine One');
    await click(top(B), 'Add');
    await sees(heading(B, 'Added Mine One'));
    await top(B).locator('.sheet-close').click();
    await noSheets(B);
    await B.goto(`${site.url}#repo=${other.repo}&token=${other.token}&me=b`);
    if (seededList) {
      await sees(heading(B, 'Use the list on this phone?'));
      await click(top(B), 'Yes, use it');
      for (let i = 0; i < 40 && !other.db.places.some((p) => p.name === 'Mine One'); i++) await pause(100);
      assert.ok(other.db.places.some((p) => p.name === 'Mine One'), 'the phone’s list was not brought in');
    } else {
      await sees(B.getByText('This is the shared list now. Your old one is in Settings.'));
      await click(B.locator('.toast'), 'Open');
      await sees(top(B).getByRole('button', { name: 'Download this phone’s old list' }));
    }
    await b.context.close();
  }

  // "Use this phone only" while a check is still running: its late answer changes nothing.
  for (const late of ['success', 'failure']) {
    const other = fakeHub();
    let answer = null; // none: the check fails at once
    let asked = 0;
    const slow = { handle: async (request) => (asked++, (await answer) ? other.handle(request) : null) };
    const c = await phone(browser, site, { name: `late ${late}`, hub: slow, problems, height: 780 });
    c.expected.push(/Failed to load resource/);
    const C = c.page;
    await C.goto(`${site.url}#repo=${other.repo}&token=${other.token}&me=a`);
    await sees(C.getByRole('button', { name: 'Try again' }));
    let release;
    answer = new Promise((done) => (release = done));
    await click(C, 'Try again');
    await sees(C.getByRole('button', { name: 'Checking' }));
    await click(C, 'Use this phone only');
    await sees(C.locator('.hub'));
    release(late === 'success');
    await pause(700);
    assert.equal(await C.evaluate(() => localStorage.getItem('restaurants:link:v2')), null, `late ${late}: joined anyway`);
    assert.ok(!C.url().includes('token='), `late ${late}: ${C.url()}`);
    assert.equal(await C.getByRole('button', { name: 'Try again' }).count(), 0, `late ${late}: the failure screen is back`);
    await sees(C.locator('.hub'));
    const before = asked;
    await C.evaluate(() => window.dispatchEvent(new Event('online')));
    await pause(500);
    assert.equal(asked, before, `late ${late}: the link is tried again`);
    await c.context.close();
  }
  await site.close();
}

/** A finger, which unlike a mouse can be taken from the page for scrolling. */
async function swipe(page, x, from, to) {
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x, y }] });
  await touch('touchStart', from);
  for (let i = 1; i <= 10; i++) await touch('touchMove', from + ((to - from) * i) / 10);
  await touch('touchEnd');
  await cdp.detach();
}

async function sheets(problems) {
  const site = await serve();
  for (const [width, height] of [[390, 780], [360, 740]]) {
    const a = await open(site, { name: `sheets ${width}`, problems, width, height });
    const A = a.page;
    const at = async (selector) => top(A).locator(selector).first().boundingBox();

    await A.locator('.wheel-count').click();
    await pause(400);
    const head = await at('.sheet-head');
    await top(A).locator('.sheet-scroll').evaluate((n) => (n.scrollTop = 300));
    await pause(100);
    assert.equal((await at('.sheet-head')).y, head.y, 'the title stays');
    await shot(A, `sheet-scrolled-${width}`);
    // Down from further on scrolls back; from the top it closes.
    await swipe(A, 100, head.y + 50, head.y + 270);
    await pause(400);
    assert.equal(await A.locator('dialog.sheet').count(), 1, 'closed while scrolled');
    await top(A).locator('.sheet-scroll').evaluate((n) => (n.scrollTop = 0));
    await swipe(A, 100, head.y + 50, head.y + 270);
    await noSheets(A);

    await tab(A, 'Places');
    await A.locator('.view-places .row-main').first().click();
    await pause(400);
    const plate = await at('.sheet-head');
    await swipe(A, 100, plate.y + 50, plate.y + 270);
    await noSheets(A);

    // What a search has set is in view on Tonight.
    await A.getByPlaceholder('Search places').fill('thai');
    await tab(A, 'Tonight');
    await pause(400);
    for (const name of ['Matching “thai”']) {
      const chip = await A.locator('.view-tonight .chip', { hasText: name }).boundingBox();
      assert.ok(chip.x + chip.width <= width, `${name} is off screen at ${width}`);
    }
    await shot(A, `chips-${width}`);
    await click(A.locator('.view-tonight'), 'Clear');

    await tab(A, 'Add');
    await pause(400);
    const add = await top(A).locator('.sheet-foot .button').boundingBox();
    assert.ok(add.y + add.height <= height);
    await box(A).fill('Somsak Kitchen');
    await shot(A, `add-${width}`);
    // With a keyboard up the page is this much shorter.
    await A.setViewportSize({ width, height: height - 320 });
    await pause(200);
    for (const name of ['Add', 'Paste']) {
      const b = await top(A).getByRole('button', { name, exact: true }).boundingBox();
      assert.ok(b.y >= 0 && b.y + b.height <= height - 320, `${name} is under the keyboard at ${width}`);
    }
    await shot(A, `add-keyboard-${width}`);
    await a.context.close();
  }

  // A page that never starts says so, but not at once.
  const a = await phone(browser, site, { name: 'boot', problems });
  a.expected.push(/Failed to load resource/);
  const A = a.page;
  await A.route('**/app/stats.js', (route) => route.abort());
  await A.goto(site.url);
  const note = A.getByText('Still loading. If this stays, reload the page.');
  assert.equal(await note.isVisible(), false);
  await note.waitFor({ state: 'visible', timeout: 6000 });
  await shot(A, 'boot-note');
  await a.context.close();
  await site.close();
}

// ---- running ----

const only = process.argv[2];
let failed = 0;
for (const [name, run] of Object.entries({ forget, forgetBlocked, sharing, update, adding, details, winner, look, joining, sheets })) {
  if (only && name !== only) continue;
  const problems = [];
  try {
    await Promise.race([run(problems), pause(60_000).then(() => Promise.reject(new Error('took over a minute')))]);
  } catch (error) {
    problems.push(error.message.split('\n').slice(0, 8).join('\n'));
  }
  for (const context of browser.contexts()) await context.close();
  console.log(`${problems.length ? 'not ok' : 'ok'} - ${name}`);
  for (const problem of new Set(problems)) console.log(`    ${problem}`);
  if (problems.length) failed++;
}
await browser.close();
process.exit(failed ? 1 : 0);
