// What the browser tests share: finding a Chromium already on this machine (no dependency is added),
// serving the site, routing api.github.com to the fake, and watching each phone for trouble.
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPreview } from '../tools/serve.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// ---- finding Playwright ----

const inside = (folder, ...rest) => {
  try {
    return readdirSync(folder).map((name) => join(folder, name, ...rest));
  } catch {
    return [];
  }
};

function candidates() {
  const out = [process.env.PLAYWRIGHT_CORE, 'playwright-core', 'playwright'];
  try {
    const global = execSync('npm root -g', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    out.push(join(global, 'playwright-core'), join(global, 'playwright'));
  } catch {
    // No npm: the other places are still tried.
  }
  out.push(...inside(join(ROOT, '..'), 'node_modules', 'playwright-core'));
  out.push(...inside(join(homedir(), '.claude', 'skills'), 'node_modules', 'playwright-core'));
  return out.filter(Boolean);
}

/** Browser builds Playwright has downloaded before, newest first. */
function downloaded() {
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH
    || (process.platform === 'win32' ? join(process.env.LOCALAPPDATA ?? '', 'ms-playwright')
      : process.platform === 'darwin' ? join(homedir(), 'Library', 'Caches', 'ms-playwright')
        : join(homedir(), '.cache', 'ms-playwright'));
  const programs = [
    'chrome-headless-shell-win64/chrome-headless-shell.exe', 'chrome-headless-shell-linux64/chrome-headless-shell',
    'chrome-headless-shell-mac-arm64/chrome-headless-shell', 'chrome-win64/chrome.exe', 'chrome-linux64/chrome',
    'chrome-linux/chrome',
  ];
  return inside(base).filter((f) => /chromium/.test(f)).sort().reverse()
    .flatMap((folder) => programs.map((p) => join(folder, p))).filter((p) => existsSync(p));
}

export async function launchChromium() {
  const require = createRequire(import.meta.url);
  for (const where of candidates()) {
    let chromium;
    try {
      chromium = require(where).chromium;
    } catch {
      continue;
    }
    for (const executablePath of [undefined, ...downloaded()]) {
      try {
        return await chromium.launch({ executablePath });
      } catch {
        // This library and this build do not go together; try the next.
      }
    }
  }
  return null;
}

// ---- the site and the phones ----

export async function serve() {
  const server = createPreview();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return {
    url: `http://127.0.0.1:${server.address().port}/restaurants/`,
    close: () => new Promise((done) => (server.closeAllConnections(), server.close(done))),
  };
}

const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
export const shooting = !!SHOTS;
export async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), animations: 'disabled' });
}

/**
 * A phone: its own browser context. `hub` answers api.github.com. Trouble (console errors, requests
 * to any other host) collects in `problems`.
 */
export async function phone(browser, site, { name, hub = null, width = 390, height = 664, scheme = 'light', sw = false, motion = 'reduce', problems }) {
  const context = await browser.newContext({
    viewport: { width, height }, colorScheme: scheme, reducedMotion: motion, serviceWorkers: sw ? 'allow' : 'block',
    acceptDownloads: true,
  });
  context.setDefaultTimeout(8000);
  const origin = new URL(site.url).origin;
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  // A blocked service worker is this harness's doing, not the page's.
  const self = { name, context, hub, offline: false, expected: [/Service Worker registration blocked by Playwright/] };
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin) return self.offline && !sw ? route.abort('internetdisconnected') : route.continue();
    if (url.protocol === 'blob:' || url.protocol === 'data:') return route.continue();
    if (url.origin !== 'https://api.github.com' || !self.hub) {
      problems.push(`${name}: request to ${url.origin}`);
      return route.abort();
    }
    if (self.offline) return route.abort('internetdisconnected');
    const out = await self.hub.handle({ method: request.method(), url: request.url(), headers: request.headers(), body: request.postData() });
    return out ? route.fulfill(out) : route.abort('internetdisconnected');
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => problems.push(`${name}: page error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error' && message.type() !== 'warning') return;
    const text = `${message.text()} ${message.location().url ?? ''}`;
    // Failures the test itself forces (offline, a dead token) show as failed loads.
    if (self.expected.some((pattern) => pattern.test(text))) return;
    problems.push(`${name}: console ${message.type()}: ${text}`);
  });
  self.page = page;
  self.setOffline = async (on) => {
    self.offline = on;
    if (on) self.expected.push(/Failed to load resource/);
    await context.setOffline(on);
  };
  return self;
}

/** Horizontal scroll and controls with no name, in the page and in whatever sheet is open. */
export async function audit(page, where, problems) {
  const found = await page.evaluate(() => {
    const out = [];
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) out.push(`page scrolls sideways (${root.scrollWidth} > ${root.clientWidth})`);
    for (const box of document.querySelectorAll('.sheet-scroll, .winner, .panel-rest')) {
      if (box.clientWidth && box.scrollWidth > box.clientWidth + 1) out.push(`${box.className} scrolls sideways`);
    }
    const words = (node) => node?.textContent.trim() ?? '';
    for (const el of document.querySelectorAll('button, a[href], input, select, textarea, [role="button"]')) {
      if (!el.checkVisibility({ checkVisibilityCSS: true }) || el.closest('[inert]')) continue;
      const named = el.getAttribute('aria-label')
        || (el.getAttribute('aria-labelledby') ?? '').split(' ').map((id) => words(document.getElementById(id))).join('')
        || [...(el.labels ?? [])].map(words).join('')
        || (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) ? '' : words(el));
      if (!named) out.push(`control with no name: ${el.outerHTML.slice(0, 120)}`);
    }
    // Nothing clickable may stick out of the screen sideways, except in a row that scrolls.
    for (const el of document.querySelectorAll('button, a[href], input:not(.vh)')) {
      if (!el.checkVisibility() || el.closest('.chip-row, .wheel-stage, [inert]')) continue;
      const box = el.getBoundingClientRect();
      if (box.width && (box.right > innerWidth + 1 || box.left < -1)) out.push(`off the side: ${el.outerHTML.slice(0, 100)}`);
    }
    return out;
  });
  for (const problem of found) problems.push(`${where}: ${problem}`);
}
