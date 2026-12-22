// Parsing pasted text and Google Maps links. Pure and browser-safe: nothing here fetches.
const MAX_NAME = 120;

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

// Half an emoji (a truncated paste) would make encodeURIComponent throw.
export const wellFormed = (text) => text.replace(/\p{Surrogate}/gu, '\uFFFD');

/** A Maps feature id, lower-cased, or null for anything else. */
export function featureId(value) {
  return typeof value === 'string' && value.length <= 100 && /^0x[0-9a-f]+:0x[0-9a-f]+$/i.test(value)
    ? value.toLowerCase()
    : null;
}

export function cleanName(text) {
  return [...wellFormed(text).replace(/\s+/g, ' ').trim()].slice(0, MAX_NAME).join('').trim();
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

// The id from the data part of the path only: a name can hold look-alike text. Two different ids: neither.
function placeIdFrom(url) {
  const rest = url.pathname.replace(/^.*?\/maps\/(?:place|search)\/[^/]*/, '');
  const data = rest.split('/').filter((segment) => segment.startsWith('data='));
  const tokens = data.flatMap((segment) => segment.slice(5).split('!')).filter((t) => t.startsWith('1s'));
  const found = [...tokens.map((t) => t.slice(2)), ...url.searchParams.getAll('ftid')].map(featureId);
  const ids = new Set(found.filter(Boolean));
  return ids.size === 1 ? [...ids][0] : null;
}

/** @returns {{kind: 'place', name, address, placeId} | {kind: 'pin' | 'list' | 'none'}} */
export function parseMapsUrl(input) {
  const url = new URL(input);
  if (!GOOGLE_HOSTS.has(url.hostname)) return { kind: 'none' };

  const path = url.pathname;
  if (path.includes('/placelists/') || /!4m\d+!11m\d+!2s/.test(path)) return { kind: 'list' };

  const placeId = placeIdFrom(url);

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

/** A link that says nothing by itself; only following it (tools/resolve.mjs) gives the name. */
export function isShortLink(url) {
  const { hostname, pathname } = new URL(url);
  return hostname === 'maps.app.goo.gl' || (hostname === 'goo.gl' && pathname.startsWith('/maps/'));
}
