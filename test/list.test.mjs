import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { addText } from '../tools/add.mjs';
import { load, save } from '../tools/list.mjs';

const dirs = [];
after(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

async function scratch() {
  const dir = await mkdtemp(join(tmpdir(), 'wheel-'));
  dirs.push(dir);
  return { dir, file: join(dir, 'restaurants.json') };
}

const entry = (id) => ({ id, name: 'Cafe', address: null, url: 'https://maps.app.goo.gl/a', placeId: null });

const places = { a: 'Alpha', b: 'Beta', c: 'Alpha' };
const fetch = async (url) => {
  const key = new URL(url).pathname.slice(1);
  if (!(key in places)) throw new Error('offline');
  const id = places[key] === 'Alpha' ? '0x1:0x1' : '0x2:0x2';
  const location = `https://www.google.com/maps/place/${places[key]}/@1,2/data=!1s${id}`;
  return { status: 302, headers: new Headers({ location }) };
};

test('adds in order, reports failures, and a rerun is byte-identical', async () => {
  const { dir, file } = await scratch();
  const block = 'https://maps.app.goo.gl/a?g_st=aw\n  Chez   Papa\nhttps://maps.app.goo.gl/b\nhttps://maps.app.goo.gl/zz\nhttps://example.com/x\n';
  const first = await addText(block, { file, fetch });
  assert.deepEqual(first.added, ['Alpha', 'Chez Papa', 'Beta']);
  assert.equal(first.failed.length, 2);

  const before = await readFile(file, 'utf8');
  assert.ok(before.endsWith('}\n') && !before.includes('\r'));
  const { restaurants } = await load(file);
  assert.equal(restaurants[0].url, 'https://maps.app.goo.gl/a');
  assert.equal(new Set(restaurants.map((r) => r.id)).size, 3);

  const second = await addText(block, { file, fetch });
  assert.deepEqual(second.added, []);
  assert.equal(second.duplicates.length, 3);
  assert.equal(await readFile(file, 'utf8'), before);
  assert.deepEqual(await readdir(dir), ['restaurants.json']);
});

test('duplicates by place, within one paste, and by plain name', async () => {
  const { file } = await scratch();
  const block = 'https://maps.app.goo.gl/a\nhttps://maps.app.goo.gl/c\nร้านลุง\nร้านลุง\nalpha\n';
  const result = await addText(block, { file, fetch });
  assert.deepEqual(result.added, ['Alpha', 'ร้านลุง']);
  assert.equal(result.duplicates.length, 3);
});

test('an edited name is kept and still matches the plain line that created it', async () => {
  const { file } = await scratch();
  await addText('chez papa', { file });
  const data = await load(file);
  data.restaurants[0].name = 'Chez Papa Bistro';
  await save(file, data);
  const again = await addText('chez papa', { file });
  assert.deepEqual(again.duplicates, ['Chez Papa Bistro']);
});

test('a corrupt file stops the tool and is not overwritten', async () => {
  const { file } = await scratch();
  for (const bad of ['{ nope', '{"version":2,"restaurants":[]}', JSON.stringify({ version: 1, restaurants: [entry('1'), entry('1')] })]) {
    await writeFile(file, bad);
    await assert.rejects(addText('x', { file }), /corrupt/);
    assert.equal(await readFile(file, 'utf8'), bad);
  }
});

const fail = (code) => Object.assign(new Error(code), { code });
const noWait = async () => {};

test('save retries a locked target, then succeeds', async () => {
  const { dir, file } = await scratch();
  const { rename } = await import('node:fs/promises');
  let attempts = 0;
  const renameFile = async (from, to) => {
    if (++attempts < 3) throw fail('EPERM');
    await rename(from, to);
  };
  await save(file, { version: 1, restaurants: [entry('1')] }, { renameFile, wait: noWait });
  assert.equal(attempts, 3);
  assert.deepEqual(await readdir(dir), ['restaurants.json']);
});

test('save failure leaves the original and no temp file', async () => {
  const { dir, file } = await scratch();
  await writeFile(file, 'original');
  let attempts = 0;
  const renameFile = async () => {
    attempts++;
    throw fail('EBUSY');
  };
  await assert.rejects(save(file, { version: 1, restaurants: [] }, { renameFile, wait: noWait }), /EBUSY/);
  assert.equal(attempts, 6);
  assert.equal(await readFile(file, 'utf8'), 'original');
  assert.deepEqual(await readdir(dir), ['restaurants.json']);
});
