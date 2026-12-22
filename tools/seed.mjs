// `node tools/seed.mjs path/to/db.json` writes the first shared db from site/restaurants.json.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedDb, serialize } from '../site/app/core.js';

const LIST = fileURLToPath(new URL('../site/restaurants.json', import.meta.url));

export async function writeSeed(target, source = LIST) {
  const db = seedDb(JSON.parse(await readFile(source, 'utf8')));
  // 'wx': an existing shared list is never overwritten.
  await writeFile(target, serialize(db), { flag: 'wx' });
  return db;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) {
    console.error('usage: node tools/seed.mjs <path to db.json>');
    process.exitCode = 1;
  } else {
    writeSeed(resolve(process.env.INIT_CWD ?? '.', process.argv[2])).then(
      (db) => console.log(`Wrote ${db.places.length} places`),
      (error) => {
        console.error(error.code === 'EEXIST' ? 'That file already exists; it was not touched.' : error.message);
        process.exitCode = 1;
      },
    );
  }
}
