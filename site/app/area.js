// The area of a Bangkok address, from tables. Pure.

// [first soi, last soi, area] on Sukhumvit: odd numbers are the north side, even the south.
const ODD = [
  [1, 11, 'Nana'], [13, 23, 'Asok'], [25, 47, 'Phrom Phong'], [49, 59, 'Thong Lo'], [61, 65, 'Ekkamai'],
  [67, 75, 'Phra Khanong'], [77, 81, 'On Nut'], [83, 101, 'Punnawithi'], [103, 107, 'Bang Na'],
];
const EVEN = [
  [2, 10, 'Nana'], [12, 18, 'Asok'], [20, 34, 'Phrom Phong'], [36, 40, 'Thong Lo'], [42, 42, 'Ekkamai'],
  [44, 48, 'Phra Khanong'], [50, 66, 'On Nut'], [68, 118, 'Bang Na'],
];

// "Sukhumvit 61", "Soi Sukhumvit 34", "Sukhumvit Soi 11". A house number sits BEFORE the word, so
// "1319 Sukhumvit Rd" does not match.
const SOI = /(?:Sukhumvit|สุขุมวิท)(?:\s+Soi\s+|\s+ซอย\s*|\s+)(\d{1,3})(?!\d)/iu;

// Named sois, roads and neighbourhoods, checked in this order.
const NAMED = [
  [/\bThong\s?[Ll]or?\b|ทองหล่อ/iu, 'Thong Lo'],
  [/\bEkk?amai\b|เอกมัย/iu, 'Ekkamai'],
  [/\bPhrom\s?Phong\b|พร้อมพงษ์/iu, 'Phrom Phong'],
  [/\bAsoke?\b|อโศก/iu, 'Asok'],
  [/\bOn\s?Nut\b|อ่อนนุช/iu, 'On Nut'],
  [/\bAri\b|อารีย์/iu, 'Ari'],
  [/\bSath[oō]r?n\b|สาทร/iu, 'Sathon'],
  [/\bSi\s?[Ll]om\b|\bSala\s?Daeng\b|สีลม/iu, 'Silom'],
  [/\bCharoen\s?Krung\b|เจริญกรุง/iu, 'Charoen Krung'],
  [/\bYaowarat\b|เยาวราช/iu, 'Chinatown'],
  [/\bPhra\s?Athit\b|\bKhao\s?San\b|\bPhra\s?Nakhon\b|\bRattanakosin\b|พระนคร/iu, 'Old Town'],
  [/\bLang\s?[Ss]uan\b|\bChit\s?[Ll]om\b|\bPhloen\s?[Cc]hit\b|\bPloen\s?[Cc]hit\b/iu, 'Chit Lom'],
];

const KHETS = new Map(
  [
    'Bang Bon', 'Bang Kapi', 'Bang Khae', 'Bang Khen', 'Bang Kho Laem', 'Bang Khun Thian', 'Bang Na',
    'Bang Phlat', 'Bang Rak', 'Bang Sue', 'Bangkok Noi', 'Bangkok Yai', 'Bueng Kum', 'Chatuchak', 'Chom Thong',
    'Din Daeng', 'Don Mueang', 'Dusit', 'Huai Khwang', 'Khan Na Yao', 'Khlong Sam Wa', 'Khlong San',
    'Khlong Toei', 'Lak Si', 'Lat Krabang', 'Lat Phrao', 'Min Buri', 'Nong Chok', 'Nong Khaem', 'Pathum Wan',
    'Phasi Charoen', 'Phaya Thai', 'Phra Khanong', 'Pom Prap Sattru Phai', 'Prawet', 'Rat Burana',
    'Ratchathewi', 'Sai Mai', 'Samphanthawong', 'Saphan Sung', 'Suan Luang', 'Taling Chan', 'Thawi Watthana',
    'Thon Buri', 'Thung Khru', 'Wang Thonglang', 'Watthana', 'Yan Nawa',
  ].map((name) => [name.replace(/ /g, '').toLowerCase(), name]),
);

export function areaFor(address) {
  if (typeof address !== 'string') return null;
  const soi = Number(SOI.exec(address)?.[1]);
  if (soi) {
    const found = (soi % 2 ? ODD : EVEN).find(([from, to]) => soi >= from && soi <= to);
    if (found) return found[2];
  }
  const named = NAMED.find(([pattern]) => pattern.test(address));
  if (named) return named[1];
  // The khet is the last part that names one; earlier parts can be sub-districts with the same name.
  for (const part of address.split(',').reverse()) {
    const key = part.replace(/^\s*(?:Khet|เขต)\s*/iu, '').replace(/\s+\d{5}\s*$/, '').replace(/\s+/g, '').toLowerCase();
    if (KHETS.has(key)) return KHETS.get(key);
  }
  return null;
}
