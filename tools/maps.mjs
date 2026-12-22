const MAX_NAME = 120;
const MAX_HOPS = 5;
const TIMEOUT_MS = 8000;

const TLDS = [
  'com', 'co.th', 'co.uk', 'co.jp', 'co.kr', 'co.in', 'co.id', 'co.nz',
  'com.au', 'com.sg', 'com.my', 'com.hk', 'com.tw', 'com.vn', 'com.ph',
  'ca', 'de', 'fr', 'es', 'it', 'nl', 'be', 'ch', 'at',
];
const GOOGLE_HOSTS = new Set(TLDS.flatMap((t) => [`google.${t}`, `www.google.${t}`, `maps.google.${t}`]));

const NUM = String.raw`\d+(?:[/-]\d+)*[A-Za-z]?`;
const W = String.raw`[^\s\d,]\S*`;
// "<name> <house number> <street>", anchored so that a bare number ("Saphan 55") stays in the name.
const GLUED_ADDRESS = new RegExp(
  String.raw`^(.*\S)\s+${NUM}\s+(?:(?:Soi|Thanon|ซอย|ถนน)\s*\S+.*|${W}(?:\s+${W}){0,2}\s+(?:Rd|Road|St|Street|Ave|Avenue|Alley|Lane)\b\.?.*|${W}(?:\s+${W}){0,2}\s+\d+(?:[/-]\d+)*(?:\s+(?:Alley|Rd|Road|Lane))?)$`,
  'iu',
);

const LINK = /https?:\/\/\S+/gi;
const COORDINATES = /^-?\d+(\.\d+)?,\s*[+-]?\d+(\.\d+)?$/;
// Degrees-minutes-seconds, the other way Maps writes a dropped pin.
const DMS_COORDINATES = /^\d+°\d+'[\d.]+"[NS]\s+\d+°\d+'[\d.]+"[EW]$/i;
const isCoordinates = (text) => COORDINATES.test(text) || DMS_COORDINATES.test(text);
const UNIT_NUMBER = /^\d+(?:[\/-]\d+)*$/;
const LOOKS_LIKE_ADDRESS = /^(?:\d+(?:[\/-]\d+)*[A-Za-z]?\s+\S|(?:Soi|Thanon|ซอย|ถนน))/iu;

export function cleanName(text) {
  return [...text.replace(/\s+/g, ' ').trim()].slice(0, MAX_NAME).join('').trim();
}

export function parseEntries(text) {
  const entries = [];
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const links = line.match(LINK);
    if (links) {
      for (const url of links) entries.push({ type: 'link', url });
    } else if (line.trim()) {
      entries.push({ type: 'name', name: cleanName(line) });
    }
  }
  return entries;
}

export function normaliseUrl(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    return input;
  }
  url.hash = '';
  if (url.searchParams.has('g_st')) url.searchParams.delete('g_st');
  return url.href;
}

export function searchUrl(name) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name}, Bangkok`)}`;
}

export function isAllowed(url) {
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password) return false;
  const { hostname, pathname } = url;
  if (hostname === 'maps.app.goo.gl') return true;
  if (hostname === 'goo.gl') return pathname.startsWith('/maps/');
  if (!GOOGLE_HOSTS.has(hostname)) return false;
  if (pathname === '/maps' || pathname.startsWith('/maps/')) return true;
  return hostname.startsWith('maps.') && pathname === '/' && url.searchParams.has('q');
}

function decode(segment) {
  const spaced = segment.replace(/\+/g, ' ');
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced;
  }
}

function splitPlace(text, joinable) {
  const parts = text.split(',').map((p) => p.trim()).filter(Boolean);
  if (!joinable || parts.length < 3) return { name: cleanName(text), address: null };

  let i = 0;
  while (UNIT_NUMBER.test(parts[i]) && i + 1 < parts.length && !LOOKS_LIKE_ADDRESS.test(parts[i + 1])) i++;
  const part = parts[i];
  const name = GLUED_ADDRESS.exec(part)?.[1] ?? part;
  const address = [part.slice(name.length).trim(), ...parts.slice(i + 1)].filter(Boolean).join(', ');
  return { name: cleanName(name), address: address || null };
}

/** @returns {{kind: 'place', name, address, placeId} | {kind: 'pin' | 'list' | 'none'}} */
export function parseMapsUrl(input) {
  const url = new URL(input);
  if (!GOOGLE_HOSTS.has(url.hostname)) return { kind: 'none' };

  const path = url.pathname;
  if (path.includes('/placelists/') || /!4m\d+!11m\d+!2s/.test(path)) return { kind: 'list' };

  const ftid = url.searchParams.get('ftid');
  const placeId = (/!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i.exec(path)?.[1] ?? ftid)?.toLowerCase() ?? null;

  const place = /\/maps\/place\/([^/]+)/.exec(path);
  let text = place ? decode(place[1]) : null;
  let joinable = !path.includes('/@');
  if (text === null) {
    const search = /\/maps\/search\/([^/]+)/.exec(path);
    if (search && isCoordinates(decode(search[1]).trim())) return { kind: 'pin' };
    text = url.searchParams.get('q') ?? url.searchParams.get('query');
    joinable = true;
  }

  if (!text?.trim()) return { kind: 'none' };
  if (isCoordinates(text.trim()) || text.startsWith('place_id:')) return { kind: 'pin' };
  const { name, address } = splitPlace(text, joinable);
  return name ? { kind: 'place', name, address, placeId } : { kind: 'none' };
}

async function request(url, fetch) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url.href, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
      await res.body?.cancel();
      if (res.status < 500) return res;
      if (attempt) throw new Error(`server error ${res.status}`);
    } catch (error) {
      if (attempt) throw new Error(`network failure: ${error.message}`);
    }
  }
}

const NO_NAME = 'no name in this link; type the restaurant name on its own line instead';

export async function resolveLink(input, { fetch = globalThis.fetch } = {}) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new Error('not a valid URL');
  }
  for (let hop = 0; ; hop++) {
    if (!isAllowed(url)) throw new Error('not an allowed Google Maps link');
    const parsed = parseMapsUrl(url);
    if (parsed.kind === 'place') return parsed;
    if (parsed.kind === 'list') throw new Error('this is a whole shared list; add the places one by one');
    if (parsed.kind === 'pin') throw new Error(NO_NAME);

    const res = await request(url, fetch);
    if (![301, 302, 303, 307, 308].includes(res.status)) {
      throw new Error(res.status === 200 ? NO_NAME : `link returned status ${res.status}`);
    }
    if (hop === MAX_HOPS) throw new Error('too many redirects');
    const location = res.headers.get('location');
    if (!location) throw new Error('redirect with no destination');
    url = new URL(location, url);
  }
}
