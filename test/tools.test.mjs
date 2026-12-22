import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseDb, PENDING_NAME, serialize } from '../site/app/core.js';
import { resolveFile } from '../tools/resolve.mjs';
import { writeSeed } from '../tools/seed.mjs';
import { createPreview } from '../tools/serve.mjs';
import { book } from './helpers.mjs';

const dir = await mkdtemp(join(tmpdir(), 'wheel-'));
after(() => rm(dir, { recursive: true, force: true }));
const RESOLVE = fileURLToPath(new URL('../tools/resolve.mjs', import.meta.url));

test('seed writes a valid db once and never over one', async () => {
  const file = join(dir, 'seed.json');
  await writeSeed(file);
  const text = await readFile(file, 'utf8');
  assert.equal(parseDb(text).places.length, 9);
  assert.equal(serialize(parseDb(text)), text);
  await assert.rejects(writeSeed(file), /EEXIST/);
});

test('resolve fills pending places, marks failures, and leaves the rest untouched', async () => {
  const file = join(dir, 'db.json');
  const b = book();
  b.add('https://maps.app.goo.gl/good\nhttps://maps.app.goo.gl/pin\nTyped');
  await writeFile(file, serialize(b.db));
  const fetch = async (url) => ({
    status: 302,
    headers: new Headers({ location: url.endsWith('good') ? 'https://www.google.com/maps/place/Cafe,+1+Sukhumvit+55,+Bangkok/data=!1s0x1:0x2' : 'https://www.google.com/maps/search/1.5,+2.5' }),
  });
  assert.deepEqual(await resolveFile(file, { fetch }).then(({ found, failed }) => [found, failed]), [1, 1]);
  const { places } = parseDb(await readFile(file, 'utf8'));
  assert.deepEqual([places[0].name, places[0].area, places[0].lookup], ['Cafe', 'Thong Lo', null]);
  assert.deepEqual([places[1].name, places[1].lookup], [PENDING_NAME, 'failed']);
  assert.match(places[1].lookupError, /no name/);
  const text = await readFile(file, 'utf8');
  await resolveFile(file, { fetch: () => assert.fail('nothing is pending') });
  assert.equal(await readFile(file, 'utf8'), text);
});

test('the command prints nothing from the data, even from a damaged file', async () => {
  const file = join(dir, 'bad.json');
  await writeFile(file, '{"secretword');
  assert.throws(() => execFileSync(process.execPath, [RESOLVE, file], { stdio: 'pipe' }), (e) => !`${e.stdout}${e.stderr}`.includes('secretword'));
  assert.equal(await readFile(file, 'utf8'), '{"secretword');
  await writeFile(file, serialize(book().db));
  assert.equal(execFileSync(process.execPath, [RESOLVE, file], { encoding: 'utf8' }), 'Looked up 0, 0 failed\n');
});

test('preview knows the new types', async (t) => {
  const root = join(dir, 'site');
  const { mkdir } = await import('node:fs/promises');
  await mkdir(root);
  const types = { 'a.png': 'image/png', 'a.svg': 'image/svg+xml', 'a.woff2': 'font/woff2', 'a.webmanifest': 'application/manifest+json' };
  for (const name of Object.keys(types)) await writeFile(join(root, name), 'x');
  const server = createPreview(root);
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  for (const [name, type] of Object.entries(types)) {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/restaurants/${name}`);
    assert.ok(res.headers.get('content-type').startsWith(type), name);
  }
});

test('app modules import nothing outside the site', async () => {
  const { readdir } = await import('node:fs/promises');
  const app = new URL('../site/app/', import.meta.url);
  for (const name of await readdir(app, { recursive: true })) {
    if (!name.endsWith('.js')) continue;
    const source = await readFile(new URL(name.replace(/\\/g, '/'), app), 'utf8');
    for (const [, spec] of source.matchAll(/^import .* from '([^']+)';/gm)) assert.ok(/^\.\.?\//.test(spec) && !spec.includes('tools'), `${name}: ${spec}`);
  }
});
