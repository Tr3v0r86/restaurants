import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findDuplicate, load, sameUrl, save } from './list.mjs';
import { normaliseUrl, parseEntries, resolveLink, searchUrl } from './maps.mjs';

const LIST = fileURLToPath(new URL('../site/restaurants.json', import.meta.url));

export async function addText(text, { file = LIST, fetch, renameFile } = {}) {
  const data = await load(file);
  const result = { added: [], duplicates: [], failed: [] };

  for (const entry of parseEntries(text)) {
    const input = entry.type === 'link' ? entry.url : entry.name;
    let candidate;
    if (entry.type === 'name') {
      candidate = { name: entry.name, address: null, url: searchUrl(entry.name), placeId: null, plain: true };
    } else {
      const known = sameUrl(data.restaurants, entry.url);
      if (known) {
        result.duplicates.push(known.name);
        continue;
      }
      try {
        const { name, address, placeId } = await resolveLink(entry.url, { fetch });
        candidate = { name, address, url: normaliseUrl(entry.url), placeId };
      } catch (error) {
        result.failed.push({ input, reason: error.message });
        continue;
      }
    }
    const duplicate = findDuplicate(data.restaurants, candidate);
    if (duplicate) {
      result.duplicates.push(duplicate.name);
      continue;
    }
    const { name, address, url, placeId } = candidate;
    data.restaurants.push({ id: randomUUID(), name, address, url, placeId });
    result.added.push(name);
  }

  if (result.added.length) await save(file, data, { renameFile });
  return result;
}

async function readInput(path) {
  if (path) return readFile(resolve(process.env.INIT_CWD ?? '.', path), 'utf8');
  if (process.stdin.isTTY) throw new Error('usage: npm run add -- file.txt   (or pipe the lines in)');
  process.stdin.setEncoding('utf8');
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

async function main() {
  const { added, duplicates, failed } = await addText(await readInput(process.argv[2]));
  for (const name of added) console.log(`added      ${name}`);
  for (const name of duplicates) console.log(`duplicate  ${name}`);
  for (const { input, reason } of failed) console.log(`FAILED     ${input}: ${reason}`);
  console.log(`${added.length} added, ${duplicates.length} duplicate, ${failed.length} failed`);
  if (failed.length) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
