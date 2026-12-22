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

// A house number sits BEFORE the word, so "1319 Sukhumvit Rd" is not a soi; nor is a 5-digit postcode.
const SOI = [
  // "Sukhumvit 61", "Sukhumvit Rd 26", "Soi Sukhumvit 34", "สุขุมวิท55"
  /(?:Sukhumvit(?:\s+(?:Rd|Road)\b\.?)?\s+|สุขุมวิท\s*)(\d{1,3})(?!\d)/iu,
  // "Sukhumvit Soi 11", "Sukhumvit Road Soi 23", "Sukhumvit Rd, Soi 11", "สุขุมวิท ซอย 23"
  /(?:Sukhumvit|สุขุมวิท)(?:\s+(?:Rd|Road)\b\.?)?\s*,?\s*(?:Soi\b|ซอย)\s*(\d{1,3})(?!\d)/iu,
  // "Soi 38 Sukhumvit Rd", only at the start of a part: "Thong Lor Soi 10, Sukhumvit" is another soi.
  /(?:^|,)\s*(?:\d+(?:[/-]\d+)*\s+)?(?:Soi|ซอย)\s*(\d{1,3})\s+(?:ถนน\s*)?(?:Sukhumvit|สุขุมวิท)/iu,
];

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
  [/\bPhra\s?Athit\b|\bKhao\s?San\b|\bPhra\s?Nakhon\b(?!\s*Si\s*Ayutthaya)|\bRattanakosin\b|พระนคร(?!ศรีอยุธยา)/iu, 'Old Town'],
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

const THAI_KHETS = Object.entries({
  บางบอน: 'Bang Bon', บางกะปิ: 'Bang Kapi', บางแค: 'Bang Khae', บางเขน: 'Bang Khen', บางคอแหลม: 'Bang Kho Laem',
  บางขุนเทียน: 'Bang Khun Thian', บางนา: 'Bang Na', บางพลัด: 'Bang Phlat', บางรัก: 'Bang Rak', บางซื่อ: 'Bang Sue',
  บางกอกน้อย: 'Bangkok Noi', บางกอกใหญ่: 'Bangkok Yai', บึงกุ่ม: 'Bueng Kum', จตุจักร: 'Chatuchak',
  จอมทอง: 'Chom Thong', ดินแดง: 'Din Daeng', ดอนเมือง: 'Don Mueang', ดุสิต: 'Dusit', ห้วยขวาง: 'Huai Khwang',
  คันนายาว: 'Khan Na Yao', คลองสามวา: 'Khlong Sam Wa', คลองสาน: 'Khlong San', คลองเตย: 'Khlong Toei',
  หลักสี่: 'Lak Si', ลาดกระบัง: 'Lat Krabang', ลาดพร้าว: 'Lat Phrao', มีนบุรี: 'Min Buri', หนองจอก: 'Nong Chok',
  หนองแขม: 'Nong Khaem', ปทุมวัน: 'Pathum Wan', ภาษีเจริญ: 'Phasi Charoen', พญาไท: 'Phaya Thai',
  พระโขนง: 'Phra Khanong', ป้อมปราบศัตรูพ่าย: 'Pom Prap Sattru Phai', ประเวศ: 'Prawet', ราษฎร์บูรณะ: 'Rat Burana',
  ราชเทวี: 'Ratchathewi', สายไหม: 'Sai Mai', สัมพันธวงศ์: 'Samphanthawong', สะพานสูง: 'Saphan Sung',
  สวนหลวง: 'Suan Luang', ตลิ่งชัน: 'Taling Chan', ทวีวัฒนา: 'Thawi Watthana', ธนบุรี: 'Thon Buri',
  ทุ่งครุ: 'Thung Khru', วังทองหลาง: 'Wang Thonglang', วัฒนา: 'Watthana', ยานนาวา: 'Yan Nawa',
});

export function areaFor(address) {
  if (typeof address !== 'string') return null;
  const soi = Number(SOI.map((pattern) => pattern.exec(address)).find(Boolean)?.[1]);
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
    // Thai addresses often have no commas, so "เขต…" is looked for anywhere in the part.
    const thai = THAI_KHETS.find(([name]) => part.trim() === name || part.replace(/\s+/g, '').includes(`เขต${name}`));
    if (thai) return thai[1];
  }
  return null;
}
