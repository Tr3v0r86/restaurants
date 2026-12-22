// An in-memory api.github.com contents endpoint for one repo and one file.
// Node tests pass `fake.fetch` to the store. A browser test can route the real requests to `fake.handle`:
//   page.route('https://api.github.com/**', async (route) => {
//     const r = route.request();
//     const out = await fake.handle({ method: r.method(), url: r.url(), headers: r.headers(), body: r.postData() });
//     return out ? route.fulfill(out) : route.abort('internetdisconnected');
//   });
import { createHash } from 'node:crypto';

const blobSha = (text) => {
  const bytes = Buffer.from(text, 'utf8');
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
};

export function createFakeGitHub({
  repo = 'owner/data', token = 'github_pat_test', readOnlyToken = 'github_pat_readonly', content = null,
} = {}) {
  const fake = {
    repo,
    token,
    readOnlyToken,
    content, // text of db.json, or null for a repo without the file
    offline: false,
    delay: 0, // ms, or an async function of the request
    inline: 1_000_000, // above this size the contents answer has no content, as on GitHub
    revoked: false,
    requests: [], // {method, path, headers, body}
    commits: [], // messages
    failures: [], // statuses (or 'network') for the next requests
    limitedUntil: null, // epoch seconds

    get db() {
      return JSON.parse(fake.content);
    },
    /** Another phone, or the Action, saves. */
    write(value, message = 'outside change') {
      fake.content = typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`;
      fake.commits.push(message);
    },
    failNext(...statuses) {
      fake.failures.push(...statuses);
    },

    /** -> {status, headers, body} or null for a network failure. */
    async handle({ method = 'GET', url, headers = {}, body = null }) {
      const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
      const { pathname, origin } = new URL(url);
      const request = { method, path: pathname, headers: h, body };
      const cors = {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'authorization, content-type, if-none-match, accept',
        'access-control-allow-methods': 'GET, PUT, OPTIONS',
        'access-control-expose-headers': 'etag, retry-after, x-ratelimit-remaining, x-ratelimit-reset',
      };
      const reply = (status, data, extra = {}) => ({
        status,
        headers: { ...cors, 'content-type': 'application/json; charset=utf-8', ...extra },
        body: data === undefined ? '' : JSON.stringify(data),
      });
      if (method === 'OPTIONS') return { status: 204, headers: cors, body: '' };
      fake.requests.push(request);

      // The answer is fixed when the request arrives and may be delivered late.
      const answer = () => {
        if (origin !== 'https://api.github.com') return null;
        const failure = fake.failures.shift();
        if (failure === 'network') return null;
        if (failure) return reply(failure, { message: 'failure' });
        if (fake.limitedUntil) {
          return reply(403, { message: 'rate limit' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(fake.limitedUntil) });
        }
        const bearer = /^Bearer (.+)$/.exec(h.authorization ?? '')?.[1];
        if (fake.revoked || (bearer !== fake.token && bearer !== fake.readOnlyToken)) return reply(401, { message: 'Bad credentials' });
        const base = `/repos/${fake.repo}`;
        if (fake.content === null) return reply(404, { message: 'Not Found' });
        const sha = blobSha(fake.content);
        const encoded = () => Buffer.from(fake.content, 'utf8').toString('base64').replace(/.{60}/g, '$&\n');
        if (method === 'GET' && pathname === `${base}/git/blobs/${sha}`) return reply(200, { sha, encoding: 'base64', content: encoded() });
        if (pathname !== `${base}/contents/db.json`) return reply(404, { message: 'Not Found' });
        if (method === 'GET') {
          const etag = `W/"${sha}"`;
          if (h['if-none-match'] === etag) return { status: 304, headers: { ...cors, etag }, body: '' };
          const big = Buffer.byteLength(fake.content) > fake.inline;
          return reply(200, { sha, encoding: big ? 'none' : 'base64', content: big ? '' : encoded() }, { etag });
        }
        if (method !== 'PUT') return reply(404, { message: 'Not Found' });
        if (bearer !== fake.token) return reply(403, { message: 'Resource not accessible by personal access token' });
        const data = JSON.parse(body);
        if (!data.sha) return reply(422, { message: 'sha was not supplied' });
        if (data.sha !== sha) return reply(409, { message: 'does not match' });
        fake.write(Buffer.from(data.content, 'base64').toString('utf8'), data.message);
        return reply(200, { content: { sha: blobSha(fake.content) } });
      };

      const gated = typeof fake.delay === 'function';
      const out = fake.offline ? null : answer();
      if (gated) await fake.delay(request);
      else if (fake.delay) await new Promise((done) => setTimeout(done, fake.delay));
      return out;
    },

    fetch: async (url, options = {}) => {
      const out = await fake.handle({ method: options.method, url: String(url), headers: options.headers, body: options.body });
      if (!out) throw new TypeError('fetch failed');
      return new Response(out.status === 304 || out.status === 204 ? null : out.body, { status: out.status, headers: out.headers });
    },
  };
  return fake;
}
