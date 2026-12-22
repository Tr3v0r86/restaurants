import { open, readFile, rename, rm } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { normaliseUrl } from './maps.mjs';

const BACKOFF_MS = [50, 100, 200, 400, 800];
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);

const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isTextOrNull = (v) => v === null || isText(v);

export function validate(data) {
  if (data?.version !== 1 || !Array.isArray(data.restaurants)) {
    throw new Error('expected { "version": 1, "restaurants": [...] }');
  }
  const ids = new Set();
  data.restaurants.forEach((r, i) => {
    const bad =
      !isText(r?.id) || ids.has(r.id) || !isText(r.name) || !isTextOrNull(r.address) ||
      !isTextOrNull(r.placeId) || !/^https?:\/\//i.test(r.url);
    if (bad) throw new Error(`restaurant ${i + 1} is invalid or repeats an id`);
    ids.add(r.id);
  });
  return data;
}

export async function load(file) {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, restaurants: [] };
    throw error;
  }
  try {
    return validate(JSON.parse(text.replace(/^\uFEFF/, '')));
  } catch (error) {
    throw new Error(`${file} is corrupt and was left untouched: ${error.message}`);
  }
}

const fold = (name) => name.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

export function sameUrl(restaurants, url) {
  const wanted = normaliseUrl(url);
  return restaurants.find((r) => normaliseUrl(r.url) === wanted);
}

/** @param candidate {{name, url, placeId, plain?: boolean}} */
export function findDuplicate(restaurants, candidate) {
  return (
    restaurants.find((r) => candidate.placeId && r.placeId === candidate.placeId) ??
    sameUrl(restaurants, candidate.url) ??
    (candidate.plain ? restaurants.find((r) => fold(r.name) === fold(candidate.name)) : undefined)
  );
}

export async function save(file, data, { renameFile = rename, wait = sleep } = {}) {
  validate(data);
  const temp = `${file}.${process.pid}.tmp`;
  try {
    const handle = await open(temp, 'w');
    try {
      await handle.writeFile(`${JSON.stringify(data, null, 2)}\n`, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    for (let attempt = 0; ; attempt++) {
      try {
        await renameFile(temp, file);
        return;
      } catch (error) {
        if (!BUSY.has(error.code) || attempt === BACKOFF_MS.length) throw error;
        await wait(BACKOFF_MS[attempt]);
      }
    }
  } finally {
    await rm(temp, { force: true });
  }
}
