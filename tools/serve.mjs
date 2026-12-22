import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const MOUNT = '/restaurants/';
const SITE = fileURLToPath(new URL('../site', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

export function createPreview(root = SITE) {
  return createServer(async (req, res) => {
    const reply = (status, body = 'Not found', headers = {}) => {
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache', ...headers });
      res.end(body);
    };
    try {
      const [path] = req.url.split('?');
      if (path === MOUNT.slice(0, -1)) return reply(301, '', { location: MOUNT });
      if (!path.startsWith(MOUNT)) return reply(404);
      const relative = decodeURIComponent(path.slice(MOUNT.length)) || 'index.html';
      const file = resolve(root, relative);
      if (!file.startsWith(resolve(root) + sep)) return reply(404);
      const body = await readFile(file);
      reply(200, body, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    } catch {
      reply(404);
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createPreview().listen(4321, '127.0.0.1', () => console.log(`http://127.0.0.1:4321${MOUNT}`));
}
