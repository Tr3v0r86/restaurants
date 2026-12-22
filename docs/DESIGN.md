# Design: Spoon and Fork

Build spec for the v2 page. Product scope, data and API are in `PLAN-v2.md`; this file decides how it looks, moves and reads. Placeholder people: **Sam** (person `a`) and **Alex** (person `b`). Real names come from the API and never appear in the repo.

## 1. The idea

The app is a shared table seen from above. The wheel is its turntable. Every place is a plate with its own fixed colour. One person is the fork, the other the spoon: a piece of cutlery beside a plate means that person is keen, and the two laid together on the plate, the Thai way of saying "finished", means you have been.

Five rules hold it together:

1. **Only places have colour.** Table, sheets, buttons and text are blue-grey, white and ink. Colour appears on a wheel slice, a plate, the top of a place's sheet and the winner screen, and nowhere else.
2. **Ink means act.** One solid ink button per view. Everything else is outlined or plain text.
3. **Shape and side identify a person, never colour.** Fork is `a` and always left. Spoon is `b` and always right.
4. **Circles are plates.** The wheel, its hub, the place mark and the rating are round. Controls have small square-ish corners.
5. **Every picture is also written.** "Both keen", "Been twice", "4" always sit next to the drawing.

Do not add: food pictures, steel or paper texture, gradients, blur, soft shadows, fake Thai lettering, emoji, confetti, capitals-only labels, a coloured strip down the side of a row, cards inside cards.

## 2. Tokens

### 2.1 Colour roles

```css
:root {
  color-scheme: light dark;
  --table: #DDEBF0;    /* page */
  --board: #FFFFFF;    /* sheets, tab bar, fields, pinned plan */
  --press: #C9DCE4;    /* pressed and hovered rows; keen button when on */
  --ink: #13252E;      /* text, icons, focus */
  --quiet: #46606B;    /* secondary text, placeholder, disabled text */
  --edge: #5C7681;     /* borders of controls and fields */
  --line: #B4C9D1;     /* dividers only, never the edge of a control */
  --solid: #13252E;    /* primary button, chosen chip, hub, toast */
  --on-solid: #FFFFFF;
  --problem: #B3201A;  /* error text and field border, Remove */
  --scrim: rgb(15 29 36 / .55);

  /* Plates: the same in light and dark, always with --plate-ink on them */
  --plate-0: #FFB81F;  /* turmeric */
  --plate-1: #FF8A70;  /* coral */
  --plate-2: #5FC48C;  /* pandan */
  --plate-3: #74B8F0;  /* sky */
  --plate-4: #F59AC0;  /* pink */
  --plate-5: #C9DB4A;  /* lime */
  --plate-ink: #13252E;
}
@media (prefers-color-scheme: dark) {
  :root {
    --table: #0F1D24;
    --board: #1A2D36;
    --press: #27404B;
    --ink: #EDF5F7;
    --quiet: #A3B9C2;
    --edge: #78929E;
    --line: #33505C;
    --solid: #EDF5F7;
    --on-solid: #13252E;
    --problem: #FF9C8F;
    --scrim: rgb(0 0 0 / .6);
  }
}
/* Anything sitting on a plate colour: winner screen, place sheet header */
.on-plate {
  --ink: #13252E; --quiet: #13252E; --edge: #13252E; --line: #13252E;
  --solid: #13252E; --on-solid: #FFFFFF; --problem: #13252E;
  color: var(--ink);
}
```

`<meta name="theme-color">`: `#DDEBF0` light, `#0F1D24` dark. There is no theme switch; the phone decides.

### 2.2 Contrast, computed (WCAG 2)

| Text or edge | on table, light | on board, light | on press, light | on table, dark | on board, dark | on press, dark | Needs |
|---|---|---|---|---|---|---|---|
| `--ink` | 12.92 | 15.76 | 11.14 | 15.55 | 12.90 | 9.89 | 4.5 |
| `--quiet` | 5.47 | 6.67 | 4.71 | 8.41 | 6.97 | 5.34 | 4.5 |
| `--problem` | 5.48 | 6.69 | 4.72 | 8.51 | 7.06 | 5.41 | 4.5 |
| `--edge` | 3.94 | 4.81 | 3.40 | 5.24 | 4.34 | 3.33 | 3 (not text) |
| `--line` | 1.40 | 1.71 | 1.21 | 1.99 | 1.65 | 1.27 | none |
| `--on-solid` on `--solid` | 15.76 | | | 14.27 | | | 4.5 |

| Plate | `--plate-ink` text on it (both modes) | against table, light | against table, dark | against board, light | against board, dark |
|---|---|---|---|---|---|
| 0 turmeric `#FFB81F` | 9.10 | 1.41 | 9.92 | 1.73 | 8.23 |
| 1 coral `#FF8A70` | 6.84 | 1.88 | 7.46 | 2.30 | 6.19 |
| 2 pandan `#5FC48C` | 7.32 | 1.76 | 7.99 | 2.15 | 6.62 |
| 3 sky `#74B8F0` | 7.40 | 1.74 | 8.06 | 2.13 | 6.69 |
| 4 pink `#F59AC0` | 7.70 | 1.67 | 8.40 | 2.04 | 6.97 |
| 5 lime `#C9DB4A` | 10.29 | 1.25 | 11.22 | 1.53 | 9.31 |

White text on `--plate-ink` buttons over a plate: 15.76:1. A `--plate-ink` button against the plate behind it: at least 6.84:1.

- `--line` is below 3:1 on purpose; it only separates rows and is never the only sign of a control.
- In light mode the plate colours are only 1.2 to 2.3:1 against the page or a sheet, so **every plate-coloured shape has a 2px `--plate-ink` outline in light mode**. In dark mode the plate has no outer outline (it is at least 6:1 against the page); wheel dividers stay `--plate-ink` in both modes.
- Errors on a plate colour use ink plus the `warning` icon.

### 2.3 Which plate a place gets

Fixed by its id, so it is the same on both phones and never changes. No API field is needed. The offset basis was chosen so the nine starting places spread over all six colours (2, 5, 0, 1, 0, 2, 3, 1, 4).

```js
export function placeColour(id) {
  let h = 2166136293;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619) >>> 0;
  return (h >>> 16) % 6;
}
```

The colour has no meaning (not cuisine, not rating). Do not explain it in the interface.

## 3. Type

### 3.1 Files

Copy from the npm packages `@fontsource-variable/bricolage-grotesque` and `@fontsource-variable/hanken-grotesk` (already on disk in the sibling site's `node_modules`) into `site/app/fonts/`, with each package's `LICENSE` beside them.

| Copy to | From | Size | Axes |
|---|---|---|---|
| `bricolage.woff2` | `bricolage-grotesque/files/bricolage-grotesque-latin-wdth-normal.woff2` | 78 KB | weight 200 to 800, width 75% to 100% |
| `bricolage-ext.woff2` | `.../bricolage-grotesque-latin-ext-wdth-normal.woff2` | 32 KB | same |
| `hanken.woff2` | `hanken-grotesk/files/hanken-grotesk-latin-wght-normal.woff2` | 35 KB | weight 100 to 900 |
| `hanken-ext.woff2` | `.../hanken-grotesk-latin-ext-wght-normal.woff2` | 20 KB | same |

```css
@font-face { font-family: "Bricolage"; src: url(fonts/bricolage.woff2) format("woff2"); font-weight: 200 800; font-stretch: 75% 100%; font-display: swap;
  unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD; }
@font-face { font-family: "Bricolage"; src: url(fonts/bricolage-ext.woff2) format("woff2"); font-weight: 200 800; font-stretch: 75% 100%; font-display: swap;
  unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF; }
/* The same two rules for "Hanken" with hanken.woff2 and hanken-ext.woff2, font-weight 100 900, no font-stretch. */
:root {
  --thai: "Sukhumvit Set", "Noto Sans Thai", Thonburi, "Leelawadee UI";
  --display: "Bricolage", var(--thai), system-ui, sans-serif;
  --text: "Hanken", var(--thai), system-ui, sans-serif;
}
```

Preload the two Latin files. The baht sign is not in either file's range and comes from the Thai font; that is expected.

### 3.2 Scale

Bricolage is always weight 750, `font-stretch: 80%`, `letter-spacing: -.01em`. Hanken weights: 400 text, 600 controls, 650 emphasis.

| Role | Font | Size / line | Where |
|---|---|---|---|
| `winner` | Bricolage | clamp(40px, 15.4vw, 64px) / 1.0 | winner screen |
| `readout` | Bricolage | 44 / 1.05; 36 with a pinned plan or below 380px wide; 30 below 340px | above the wheel |
| `place` | Bricolage | 46 / 1.0; 36 when the name is over 24 characters | place sheet header |
| `title` | Bricolage | 32 / 1.1 | tab titles, form titles |
| `date` | Bricolage | 26 / 1.15 | plan dates, stats numbers |
| `month` | Bricolage | 22 / 1.2 | month headings |
| `row` | Bricolage | 21 / 1.15 | place names in rows; 19 in the pinned plan |
| `hub` | Bricolage | 28 / 1; 24 when the hub radius is under 52 | Spin |
| `button` | Hanken 650 | 17 / 1.2 | main buttons; 15 in rows of three |
| `body` | Hanken 400 | 16 / 1.45 | text, fields (never below 16, or iPhone zooms in) |
| `head` | Hanken 700 | 17 / 1.3 | section headings inside sheets |
| `small` | Hanken 400 or 650 | 14 / 1.4 | row meta and status |
| `tab` | Hanken 600 | 12 / 1.2 | tab labels only |

- When a string contains Thai (`/[\u0E00-\u0E7F]/`), add `lang="th"` and use line height 1.4 and no negative tracking, so tone marks are not clipped.
- Names appear as typed. They wrap (`overflow-wrap: anywhere; text-wrap: balance`), never truncate, except on wheel labels and in the readout after three lines.
- `font-variant-numeric: tabular-nums` on times, money and stats.
- Size in `rem` with 1rem = 16px so the phone's text-size setting works. Layout must survive 200%.

## 4. Space, shape, layers

- Steps: 4, 8, 12, 16, 24, 32, 48. Page side margin 16 (12 for list rows, because the place mark has its own margin).
- Touch targets at least 44 x 44, with 8 between neighbours. Main buttons 52 high, buttons in a row of three 48, chips 40 high in a 48 row.
- Corners: 6px on buttons, chips, fields, toast; 4px on checkboxes; 0 on rows, bars and banners.
- **Sheet top edge is a shallow arc**, the rim of a plate: `border-radius: 50% 50% 0 0 / 32px 32px 0 0`. All sheets use it. Content starts 36px below the top of the arc.
- Borders: 1.5px `--edge` on fields and chips, 2px on buttons. Dividers 1px `--line`.
- No shadows. Depth comes from the scrim and the arc.
- Focus: `outline: 3px solid var(--ink); outline-offset: 2px` on `:focus-visible`. On solid buttons the 2px gap separates it.
- Layers: page 0, wheel pointer 2, tab bar 5, winner flood 4, scrim 10, sheet 11, toast 20.
- Safe areas: tab bar height is `60px + env(safe-area-inset-bottom)`; the top bar adds `env(safe-area-inset-top)`. `--tabs` below means that full height.

## 5. Icons

One set, 24 x 24, `fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`, `aria-hidden="true"`. Sizes used: 24 (tabs, icon buttons), 22 (main buttons), 20 (chips, small buttons, people). Put them in one module, `site/app/icons.js`, as below; build nodes with `createElementNS`, or one constant `<symbol>` sprite, never from user text.

```html
<!-- fork       --> <path d="M8 3v6a4 4 0 0 0 8 0V3M12 3v18"/>
<!-- spoon      --> <ellipse cx="12" cy="7.5" rx="3.6" ry="4.7" fill="currentColor"/><path d="M12 12v9"/>
<!-- wheel      --> <path d="M3 18a9 9 0 0 1 18 0zM12 18V9M12 18 5.6 11.6M12 18l6.4-6.4M12 3v2.5"/>
<!-- places     --> <circle cx="5.5" cy="6.5" r="2.5"/><circle cx="5.5" cy="17.5" r="2.5"/><path d="M12 6.5h9M12 17.5h9"/>
<!-- add        --> <path d="M12 4v16M4 12h16"/>
<!-- calendar   --> <path d="M4 6h16v14H4zM4 10.5h16M8 3v5M16 3v5"/>
<!-- been       --> <circle cx="12" cy="12" r="9"/><path d="M8.5 7v2.2a1.6 1.6 0 0 0 3.2 0V7M10.1 7v10M15 11v6"/><ellipse cx="15" cy="9" rx="1.2" ry="2" fill="currentColor"/>
<!-- filter     --> <path d="M3 7h9M18 7h3M3 17h3M12 17h9"/><circle cx="15" cy="7" r="3"/><circle cx="9" cy="17" r="3"/>
<!-- search     --> <circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>
<!-- close      --> <path d="m5 5 14 14M19 5 5 19"/>
<!-- check      --> <path d="m4 12.5 5.5 5.5L20 6.5"/>
<!-- back       --> <path d="m14.5 5-7 7 7 7"/>
<!-- next       --> <path d="m9.5 5 7 7-7 7"/>
<!-- down       --> <path d="m5 9 7 7 7-7"/>
<!-- directions --> <path d="M5 21V12a3 3 0 0 1 3-3h11M14.5 4.5 19 9l-4.5 4.5"/>
<!-- map        --> <path d="M12 21.5c4.5-5 7-8.5 7-12a7 7 0 0 0-14 0c0 3.5 2.5 7 7 12z"/><circle cx="12" cy="9.5" r="2.5"/>
<!-- phone      --> <path d="M5 3.5h4l1.5 5-2.2 1.7a13 13 0 0 0 5.5 5.5l1.7-2.2 5 1.5v4a1.5 1.5 0 0 1-1.5 1.5A15.5 15.5 0 0 1 3.5 5 1.5 1.5 0 0 1 5 3.5z"/>
<!-- link       --> <path d="M13 5h6v6M19 5l-9 9M10 6H5v13h13v-5"/>
<!-- share      --> <path d="M12 15V3.5M7.5 8 12 3.5 16.5 8M6 12H4.5v8.5h15V12H18"/>
<!-- copy       --> <path d="M9 9h11v11H9zM5.5 15H4V4h11v1.5"/>
<!-- edit       --> <path d="M4 20l1-4.5L16.5 4 20 7.5 8.5 19zM14 6.5l3.5 3.5"/>
<!-- remove     --> <path d="M4 6.5h16M9 6.5V4h6v2.5M6 6.5 7 20h10l1-13.5M10.5 10.5v5.5M13.5 10.5v5.5"/>
<!-- undo       --> <path d="M8.5 4.5 4 9l4.5 4.5M4 9h10a5.5 5.5 0 0 1 0 11h-4"/>
<!-- warning    --> <path d="M12 3.5 21.5 20h-19zM12 10v4.5M12 17.2v.1"/>
<!-- offline    --> <path d="M3 3l18 18M2.5 9.5a14 14 0 0 1 4-2.6M10.5 5.6a14 14 0 0 1 11 3.9M6 13.5a9 9 0 0 1 4-2.2M15.5 12a9 9 0 0 1 2.5 1.5M12 18.5v.1"/>
<!-- clock      --> <circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2.5"/>
<!-- download   --> <path d="M12 3.5V15M7.5 10.5 12 15l4.5-4.5M4.5 20.5h15"/>
<!-- lock       --> <path d="M5 11h14v10H5zM8 11V7.5a4 4 0 0 1 8 0V11M12 15v2.5"/>
<!-- busy       --> <path d="M12 3a9 9 0 1 1-9 9"/>
```

`busy` turns once every 900ms, linear; with reduced motion it stands still and the button text says "Saving".

### 5.1 The place mark

56 x 44, `viewBox="0 0 56 44"`, same stroke settings. It is decoration (`aria-hidden`); the row's text says the same thing.

```html
<!-- Not been yet: plate, plus one piece per keen person -->
<circle cx="28" cy="22" r="15" fill="var(--plate-N)" stroke="var(--plate-ink)"/>   <!-- dark mode: stroke="none" -->
<circle cx="28" cy="22" r="9.5" stroke="var(--plate-ink)" stroke-width="1" opacity=".45"/>
<path d="M2.5 7v6a3.5 3.5 0 0 0 7 0V7M6 7v30"/>                                       <!-- fork, if a is keen -->
<ellipse cx="50" cy="13" rx="3.4" ry="5.5" fill="currentColor"/><path d="M50 18v19"/>  <!-- spoon, if b is keen -->

<!-- Been: larger plate, the two laid together. Replaces the drawing above whatever the keen state -->
<circle cx="28" cy="22" r="18" fill="var(--plate-N)" stroke="var(--plate-ink)"/>
<g color="#13252E">
  <g class="fork"><path d="M20 12v4.5a3 3 0 0 0 6 0V12M23 12v28"/></g>
  <g class="spoon"><ellipse cx="32" cy="16" rx="3" ry="4.5" fill="currentColor"/><path d="M32 20v20"/></g>
</g>
```

Cutlery outside the plate is `currentColor` (`--ink`); on the plate it is always `--plate-ink`.

### 5.2 The rating plate

A plate cut into five equal wedges, starting at 12 o'clock and running clockwise. Wedges 1 to the score are filled with the place's plate colour and outlined `--plate-ink`; the rest are `--board` outlined `--ink`. Draw empty wedges first, then filled ones. Sizes: 208 in the form with a numeral in each wedge (Bricolage 30, at 64% of the radius), 24 beside a score in lists with no numerals. The number is always written next to it.

### 5.3 App icon and favicon

512 x 512, full bleed `#DDEBF0`, artwork inside the central 80% so it survives masking. Export PNG at 512, 192 and 180, and use the SVG as the favicon.

```html
<svg viewBox="0 0 56 56" fill="none" stroke-linecap="round" stroke-linejoin="round">
  <rect width="56" height="56" fill="#DDEBF0"/>
  <circle cx="28" cy="28" r="18" fill="#FFB81F" stroke="#13252E" stroke-width="2"/>
  <g stroke="#13252E" stroke-width="2.4"><path d="M20 18v4.5a3 3 0 0 0 6 0V18M23 18v21"/><ellipse cx="32" cy="22" rx="3" ry="4.5" fill="#13252E"/><path d="M32 26v13"/></g>
</svg>
```

## 6. Motion

| Name | Duration | Easing | Used for | Reduced motion |
|---|---|---|---|---|
| `tap` | 90ms | linear | background to `--press` | same |
| `lay` | 180ms | cubic-bezier(.2,.8,.2,1) | keen cutlery slides 8px in from its own side and fades in | appears |
| `sheet-in` | 280ms | cubic-bezier(.2,.8,.2,1) | sheet rises from 100%; scrim fades | 120ms fade |
| `sheet-out` | 200ms | cubic-bezier(.4,0,1,1) | sheet drops | 120ms fade |
| `toast` | 180ms | cubic-bezier(.2,.8,.2,1) | rises 12px and fades | fade |
| `spin` | 4200ms from the button; 3600 to 5000ms from a push | 1-(1-t)^4 | wheel | none, straight to the winner |
| `flood` | 380ms | cubic-bezier(.3,0,.1,1) | winner colour spreads from the pointer: `clip-path: circle(0 at 50% var(--pointer-y))` to `circle(150vmax at ...)` | 120ms fade |
| `finish` | 450ms | cubic-bezier(.5,0,.2,1) | We went | static, then the form |

- Animate only `transform`, `opacity` and the one `clip-path`. Read `prefers-reduced-motion` each time, not once at load.
- Tabs change instantly. Lists do not animate in.
- Vibration (`navigator.vibrate?.(12)`): wheel lands, cutlery meets. Nowhere else, and not with reduced motion.

## 7. The wheel

### 7.1 Geometry at the bottom of Tonight

- `W` = width of the wheel's column, `S` = height left between the chips (or pinned plan) and the tab bar.
- Radius `R = clamp(150px, min(0.62 * W, S - 144px), 300px)`. Centre is on the column's midline, 72px above the tab bar. The disc runs off both sides and under the tab bar; clip it, with no horizontal scroll.
- 390 x 664 (Safari with its bars showing): R = 242. 320 x 454: R = 150. If the total does not fit, the page scrolls; nothing shrinks further.
- The readout fills the space above the wheel, at least 72px high, centred both ways.
- Hub: radius 52; 44 when R is under 200; 40 when under 170. It is a real `<button>`, solid ink, with a 6px `--table` gap and a 2px `--plate-ink` ring outside it.
- The rest of the wheel is `aria-hidden`.

### 7.2 Slices

- Every place on the wheel has an equal share. With 2 to 7 places, repeat the whole set until there are at least 8 slices (2 places become 8, 3 become 9, 5 become 10, 7 become 14), so the visible part always has several slices.
- Order them so neighbours differ in colour, including last and first. The function below does it whenever no colour holds more than half the places (checked over 40,000 random sets of 2 to 60). Otherwise the divider separates them; never recolour a place.

```js
export function arrange(items) {
  const groups = [[], [], [], [], [], []];
  for (const item of items) groups[placeColour(item.id)].push(item);
  const out = [];
  let previous = -1, first = -1;
  while (out.length < items.length) {
    const left = groups.map((g, c) => c).filter((c) => groups[c].length);
    const free = left.filter((c) => c !== previous);
    const pool = free.length ? free : left;
    // Largest group first; on a tie, the first slice's colour, so it is used up before the seam.
    pool.sort((a, b) => groups[b].length - groups[a].length || (b === first) - (a === first) || a - b);
    out.push(groups[pool[0]].shift());
    previous = pool[0];
    if (first < 0) first = previous;
  }
  return out;
}
export function wheelSlices(items) {
  const order = arrange(items);
  const n = order.length;
  const repeats = n > 1 && n < 8 ? Math.ceil(8 / n) : 1;
  return Array.from({ length: n * repeats }, (_, i) => order[i % n]);
}
```

- Slices are flat sectors of radius R - 2 with 2px `--plate-ink` dividers and rim. Above 60 slices the divider is 1px; above 120 there is none.
- **Labels**: Hanken 650, 15px up to 24 slices, 13px above (18px when R is over 300). One line along the slice's middle, reading outwards, ending 26px inside the rim so the pointer never covers it (`text-anchor="end"`, `rotate(middle - 90)`). Inner limit = max(hub + 12, size x 1.25 x slices / 2π). Shorten with "…" by grapheme, as v1's `fitLabel` does. If less than 60px is left for text, draw no labels on that wheel. At R = 242 labels last to roughly 60 slices; at R = 150 to roughly 21.
- `T` slices of `360 / T` degrees; slice 0 starts at 12 o'clock and runs clockwise, as in v1's `pick.js`.

### 7.3 Pointer

28 x 36, at 12 o'clock, its tip 20px inside the rim: `<path d="M4 2h20v15L14 33 4 17z" fill="var(--ink)" stroke="var(--table)" stroke-width="2"/>`. It bends as dividers pass: rotate about its top centre, to 16 degrees in the wheel's direction at each divider, easing back to 0 over 90ms. Above 20 dividers a second hold it at 12 degrees. No bend with reduced motion.

### 7.4 Spinning

1. Pick the winner first from the **distinct places** with `pickIndex`, then pick one of its repeats the same way. The animation never decides.
2. From the button: clockwise, at least 5 turns, 4200ms. Rest inside the middle 70% of the slice.
3. From a push: the disc follows the finger. On release at 90 degrees a second or more it spins that way: 4 turns plus `min(3, floor(speed / 500))`, 3600ms plus 350ms per extra turn. Slower than that it just stops, with no winner. Use `touch-action: pan-y`, and take the gesture only when the first 8px are more sideways than vertical, so the page still scrolls.
4. While it turns, the readout shows the name under the pointer, changing at each divider without animation. The hub reads "Skip"; a tap on the hub or wheel goes to the result. Chips, the pinned plan and the tab bar stay usable; leaving the tab finishes the spin silently.
5. Landing: hold 250ms, vibrate, then the flood.
6. If the page is hidden during a spin, finish at once (as v1 does).
7. Screen readers: a `role="status"` element says "Spinning" and then "It's Sorellina". Focus moves to the winner's name (`tabindex="-1"`).

## 8. Shared parts

**Top bar** (52 high, all tabs). Left: the tab title in `title`; on Tonight, the wheel count button instead. Right: the people button, 44 high: `fork` icon, "S", 12px gap, `spoon` icon, "A" (first letters, 650). It opens Settings. Accessible name: "Settings. This phone is Sam's." This phone's person has a 2px underline.

**Chips row** (48 high, scrolls sideways, last chip cut off to show there is more). Order: Filter, then "From the shortlist" and one chip per filter set in the sheet or search ("Thai or Japanese", "Ari", "฿฿") with "Clear" after them, then Both keen, New to us, Been before; with none of the former, "Clear" comes last. The row returns to its start when the former change. Outlined; when on, solid ink with a `check` icon. New to us and Been before switch each other off. The Filter chip shows a count of what the sheet has set: "Filter, 2". Chips use `aria-pressed`.

**Place row** (at least 76 high, padding 10 12, 1px `--line` below, on the table, no card).
- Place mark 56 wide, 12 gap, text, 12 gap, keen button 44 x 44.
- Line 1: name (`row`). Line 2: `small`, quiet: area, cuisines, price joined by commas, leaving out what is missing: "Khlong Tan, Italian, ฿฿฿".
- Line 3: `small` 650, the first that applies: "Planned tonight, 19:30" / "Planned Fri 25 Dec, 19:30" / "Been twice, Sam 5, Alex 4" / "Both keen" / "Sam is keen" / "Add details" (no cuisine and no price) / nothing.
- Been text: "Been once", "Been twice", "Been 3 times". Scores are from the latest visit. Waiting for a review: "Been once, Sam 5".
- The row opens the sheet; the keen button only changes your own keen. Off: 1.5px `--edge`, your cutlery in `--quiet`. On: 2px `--ink` border, `--press` fill, cutlery in `--ink`. Your cutlery then slides onto the row's plate (`lay`). Name: "Keen on Sorellina", `aria-pressed`.
- Pressed row: `--press`.

**Buttons.** Primary: solid. Secondary: 2px `--edge`, no fill. Plain: text only, 44 high, underlined on hover and focus. Working: `busy` icon plus "Saving", width unchanged, `aria-disabled`. Disabled: `--quiet` text, 1.5px `--edge`, no fill, with the reason written underneath.

**Fields.** Label above in 650, 6px gap; 48 high; 1.5px `--edge`; `--board` fill; 12px side padding. Optional fields say so in the label: "Phone (optional)". Error: 2px `--problem` border, `warning` icon and text below.

**Choice rows** (radio or checkbox groups shown as buttons). 48 high, 2px `--edge`; chosen is solid ink with `check` where several can be chosen. Real inputs underneath, visually hidden.

**Sheets.** `<dialog>` opened with `showModal()`. Top edge at least 40px below the top of the screen; the sheet scrolls inside. Close button 44 x 44 top right, 12px in, named "Close". Closes by button, scrim, Escape, the phone's Back button (push one history entry), or dragging the header down by 96px. A sheet without a plate header keeps its title in place while the rest scrolls. A form with typed text asks first: "Leave without saving?" with "Keep editing" (primary) and "Leave". Focus returns to what opened it.

**Toast.** Bottom, 12px above the tab bar, 16px sides, solid ink, 52 high, text left, one text button right in 650 with underline. 6 seconds, longer while focused or touched. One at a time; the newest replaces the last. `role="status"`. In an open sheet it sits 16px above the bottom of the sheet.

| After | Text | Button |
|---|---|---|
| Go here tonight | Planned for tonight | Undo |
| Plan saved | Planned for Fri 25 Dec | Undo |
| Plan removed | Plan removed | Undo |
| Place removed | Removed Sorellina | Undo |
| Fell through | Marked as fell through | Undo |
| We went, form closed | Saved. You can review it later | Undo, only when this We went made the visit |
| Visit removed | Visit removed | Undo |
| Review saved | Review saved | none |
| Not tonight | Kaiju is out until tomorrow | Undo |
| Copied | Link copied | none |
| Undo refused (place re-added meanwhile) | Sorellina is already on the list | Open |

**Banners.** Under the top bar, full width, `--board`, 1px `--line` top and bottom, 44 high minimum, 20px icon, `small` text, optional text button right.

| When | Icon | Text | Button |
|---|---|---|---|
| Offline | offline | Offline. You can read and spin, but not save. | none |
| Refresh failed, old copy shown | warning | Could not refresh. This list is from 18:42. | Try again |
| Key refused | lock | This private link has stopped working. Open the latest link from Alex's phone. | How |

Older than today, the time becomes a date: "from Sun 20 Dec". While offline, Save buttons are disabled with "You are offline. Your text is safe here." under them. A failed save keeps the form open and shows, above the button: `warning` "Not saved. " plus the server's sentence, and the button reads "Try again".

**Loading.** With a saved copy, show it at once and refresh silently. With none: the tab's title, then nothing for 400ms, then "Getting your list" in quiet text. No grey placeholder blocks.

**New data while busy.** Hold it during a spin, an open form or a winner screen; apply it when that ends.

## 9. Screens at 390

### 9.1 Locked (no key)

Table colour, no tab bar. From the top at 25% of the height, left aligned, 24px sides:
1. Place mark drawing at 112 x 88, plate 0, both pieces beside it.
2. `title`: "This list is private"
3. `body`: "Open it with the private link. Ask the person who set it up to send it again, then save it to your Home Screen."
4. Label "Or paste the link here", field, primary "Open the list".

Wrong key: under the field, "That link does not open this list. Check that you copied all of it." Offline: "You are offline, so the link cannot be checked yet."

### 9.2 First run

**Names, only if both are empty.** No tab bar.
1. `title`: "Who is at the table?"
2. Two fields side by side, each under its cutlery at 40px: label "Fork" with `fork`, label "Spoon" with `spoon`. Placeholder "Name". At most 20 characters.
3. Quiet text: "The fork or the spoon marks what each of you likes."
4. Primary "Save names". Empty field: "Type both names." Same name twice: "Use two different names." Same first letter is allowed; show two letters everywhere.

**Which phone, whenever this phone has no person.**
1. `title`: "Whose phone is this?"
2. Two buttons, each 112 high, side by side: cutlery at 40px, name in `row` size. Tapping one enters the app; no further button.

### 9.3 Tonight

Order: top bar, banner if any, chips, pinned plan if any, readout, pointer and wheel, tab bar.

**Wheel count button** (top bar, left): "9 places on the wheel" with `down`; "7 of 9 on the wheel" when any are unticked or out for tonight. Opens **On the wheel** (9.4).

**Idle.** Readout: "Where tonight?" and, quiet, "Push the wheel or tap Spin." Before 15:00 the line reads "Where next?". Hub: "Spin".

**After a slow push with no winner.** The readout keeps the name under the pointer, with "Tap Spin to let it choose."

**Tonight's plan pinned.** 64 high, `--board`, 1px `--line` above and below: place mark; name (19) over "Tonight, 19:30, booked" (`small`); one outlined button, 44 high. The button is "Go" with `directions` (opens directions) until 30 minutes after the time, or until 20:30 when no time is set; then "We went". The rest opens the place sheet. Two plans tonight: show the earlier and add "and 1 more" to its second line. The wheel stays as it is.

**Spinning.** As 7.4. Nothing dims.

**Winner.** The flood covers all but the tab bar, in the place's plate colour, class `on-plate`. Left aligned, 16px sides.
1. Top bar: `close` at left, "Close" (back to idle); people button at right.
2. 20px down: name in `winner`.
3. 14px: "Phra Khanong, Burmese, ฿฿" (17px).
4. 650: "You are both keen" / "Alex is keen" / nothing.
5. If been: "Last here 12 November. Sam 5, Alex 4." and, if given, "Order again: cacio e pepe".
6. At the bottom, 16px above the tab bar, 10px gaps: primary "Go here tonight"; then "Directions" and "Plan it" side by side; then plain "Not tonight, spin again".

- Go here tonight saves a plan for today with no time, closes the flood, pins the plan and shows the toast. If that place is already planned tonight it reads "Directions" and the second row holds only "Plan it". Offline it is disabled with its reason; Directions still works.
- Not tonight takes the place out until midnight on this phone, closes the flood in 200ms, redraws the wheel without it, and spins again straight away.
- When the text is taller than the space, the page scrolls and the buttons stay at the bottom on the flood colour.

**Nothing matches.** Wheel: one empty circle, 2px `--edge` outline, no pointer; hub disabled "Spin". Readout: "Nothing matches" and "No place fits all of these filters." Button under it: outlined "Clear filters".

**Everything unticked.** "The wheel is empty" / "Every place has been taken off." / "Put all 9 back".

**All out for tonight.** "That was all of them" / "You have said not tonight to every place." / "Bring them back".

**One left.** One full disc in its colour, no divider, its label once at 12 o'clock. Readout: the name, and "The only one left." Hub: "See it", which opens the winner screen without a spin. "Not tonight, spin again" becomes "Not tonight".

**No places at all.** "Nothing to choose from yet" / "Add the places you keep talking about." / primary "Add places". No wheel.

### 9.4 On the wheel (sheet)

Title "On the wheel". Quiet: "9 of 9 places. Only on this phone." Two buttons: "Select all" and "Select none". Then rows, as place rows but with a 24px checkbox (44 target) in place of the keen button: 4px corners, 2px `--edge`; ticked is solid with `check`. The whole row toggles. It lists what the filters leave in; if any are filtered out, the last line says "3 more are hidden by filters." with "Clear filters". Out for tonight: unticked, line 3 "Not tonight"; ticking brings it back. Changes apply at once; `close` ends it.

### 9.5 Places

Order: top bar "Places"; search; chips; rows.

- **Search**: 48 high field with `search` inside at left, placeholder "Search places", `close` to clear when it has text. Matches name, area, cuisine, occasion and note, ignoring case and accents. Same filter state as the wheel; on Tonight it shows as a chip: "Matching “thai”". It scrolls away with the page; the chips row sticks to the top.
- Line above the rows, only when filtered: "4 of 9 places", `small`, with "Clear" at right.
- Rows as in section 8, newest first.
- **No match**: "Nothing matches" / "No place fits all of these filters." / outlined "Clear filters". With search text: "Nothing called “thai”" and also "Add “thai” as a new place", which fills the Add box.
- **Empty**: a bare place mark at 112 x 88, `title` "No places yet", "Paste a Google Maps link or just type a name.", primary "Add places".

**Filter sheet.** Title "Filter". Groups, each a heading and wrapping chips; several choices in a group mean any of them, and groups combine:
1. Who is keen: Both, Sam, Alex (one choice)
2. Been: New to us, Been before (one choice)
3. Area: the areas in use, most used first, with counts: "Khlong Tan Nuea, 3"
4. Cuisine: those in use, with counts
5. Price each: ฿, ฿฿, ฿฿฿, ฿฿฿฿, with 14px text beneath: "under 300", "300 to 700", "700 to 1,500", "over 1,500"
6. Occasion: those in use
7. Order: Newest first, By name, Both keen first (one choice; affects the list only)

If a chosen group leaves out places with no value: "4 places have no cuisine yet and are left out." Groups with nothing in use are hidden. Stuck to the bottom on `--board`: plain "Clear all", primary "Show 6 places" ("Nothing matches", disabled, at zero). Choices apply as they are tapped.

### 9.6 Add (sheet, from any tab)

**Entry.** Title "Add places". Label "Google Maps links or names, one per line". Text area 160 high, focused, text kept on this phone until it is added. Under it, quiet: "You can paste several at once." Primary "Add" (disabled when empty; no reason needed). Then plain "Share straight from Google Maps", which opens that part of Settings. "Add", with its error and offline lines, is fixed in the sheet foot; where the browser allows it the keyboard shrinks the page rather than covering it. Over 20 lines: "That is 24 lines. Add up to 20 at a time." Clipboard is never read without a tap; offer an outlined "Paste" button in the box's corner where the browser allows it.

**Working.** Text area read-only; button "Adding 3 places" with `busy`; after 4 seconds, quiet: "Looking up the Maps links. This can take a few seconds."

**Result.** Title says the outcome: "Added 3 places", "Added Sorellina", "Nothing new to add" or "Nothing was added". Then, in this order, only the parts that apply:
- Added: each as place mark, name, area.
- "Already on the list": each with "Open".
- "Could not add": the text as typed, the reason under it with `warning`, for example "Google blocked the lookup. Type the name instead." Button "Try these again" returns to Entry with only those lines.
- If anything was added: primary "Add details" and plain "Done". Otherwise primary "Done".

**Quick details**, one place at a time, taps only. Header: "1 of 3" (none if one), the name in `title`. Three groups of chips: Cuisine (several), Price each (one), Occasion (several). Bottom: plain "Skip", primary "Next" ("Done" on the last). Each place saves when you move on.

- Cuisines: Thai, Isan, Japanese, Korean, Chinese, Vietnamese, Burmese, Indian, Middle Eastern, Italian, Pizza, French, European, American, Mexican, Grill and steak, Seafood, Vegetarian, Cafe, Dessert, Bar.
- Occasions: Quick bite, Date night, With friends, With family, Brunch, Late night, Celebration, Takeaway.
- If the place already has a value that is not in these lists, show it as an extra chosen chip.

### 9.7 Place sheet

**Header**, full bleed in the plate colour, class `on-plate`, under the arc: name (`place`), Close at right; then "Khlong Tan, Italian, ฿฿฿". 36px above, 18px below. It scrolls with the content; after 120px a 52px bar in the plate colour with the name at 19 stays on top.

**Actions.** One primary, then the secondary pair.

| State | Primary | Pair |
|---|---|---|
| Not planned | Plan it | Directions, We went |
| Planned, not yet due | Directions | Change plan, We went |
| Tonight 30 minutes after its time (or after 20:30), or past | We went | Directions, It fell through |
| Been, not planned | Plan it again | Directions, We went again |

Then a row of small outlined buttons, only those that exist: "Maps" (`map`), "Call" (`phone`), "Book" (`link`). With one or two they share the width.

**Sections**, 24px apart, `head` headings, 1px `--line` between, no boxes:
1. **Who is keen.** Two halves. Yours is a button: "Sam is keen" (solid) or "I'm keen" (outlined), with your cutlery. The other is text: "Alex is keen" or "Alex, not yet". Fork half always left.
2. **Plan**, if any. `date`: "Friday 25 December, 19:30" (no time: "Friday 25 December"). Then "Booked by Alex" / "Booked" / "Alex is booking" / "Not booked", then the note. Buttons, small and outlined: "Add to calendar" (opens two choices: "Phone calendar", "Google Calendar"), "Share", "Change".
3. **Details.** Address (tap to copy), occasions, phone, note. If cuisine and price are both missing: outlined "Add details". Nothing at all: "No details yet."
4. **Visits**, newest first, as in 9.9 without the place name. None: "Not been yet."
5. Plain "Edit place", plain "Remove from the list" in `--problem` with `remove`, then quiet: "Added by Sam, 22 December".

Remove acts at once, closes the sheet and offers Undo. If the place has visits, ask first: "Remove Sorellina and its 2 visits from view?" with "Keep it" (primary) and "Remove".

**Edit place** (same sheet, plain header "Edit place"): Name, Area, Cuisine, Price each, Occasion, Address, Phone, Booking link, Maps link, Note. Primary "Save". Errors: "A place needs a name.", "That does not look like a web link.", "You already have a place called Sorellina."

### 9.8 Plan form (sheet) and Plans

**Form.** Title "Plan Sorellina" or "Change the plan".
1. Day: choice row "Tonight", "Tomorrow", then the next "Friday" and "Saturday" not already covered ("Sunday" too when today is Friday), two per row when there are four, and a native date field labelled "Another day". Starts on Tonight.
2. Time (optional): chips 18:00, 18:30, 19:00, 19:30, 20:00, and a native time field "Another time". Tapping a chosen chip clears it.
3. Booking: checkbox "Booked". Then "Who is booking?" (becomes "Who booked?" when ticked): Sam, Alex, No one.
4. Note (optional), one line that grows, placeholder "Table outside, bring cash".
5. If there is a plan for the same day: quiet, "You also have Kaiju that day."
6. Primary "Save plan". When changing: plain "Remove plan" in `--problem`. "Save plan", with its error and offline lines, is fixed in the sheet foot and stays above the keyboard.

After saving, the sheet shows the place with its plan. A past date: "That day has passed. Use We went instead."

**Plans tab.** Top bar "Plans". The tab icon has a solid dot when a past plan needs an answer; its accessible name ends "1 needs an answer".
1. **Needs an answer**, if any: each on `--board`, full width: `row` "Did you go to Sorellina?", quiet "Friday 18 December", then "Yes, we went" (primary for the first, outlined for the rest) and "No, it fell through".
2. **Upcoming**, soonest first, grouped by day; day heading in `month`: "Tonight", "Tomorrow", "Friday 25 December". Row: place mark, name, "19:30, Khlong Tan" (no time: "Any time"), booking line in 650, and a 44px `directions` button named "Directions to Sorellina".
3. **Empty**: "Nothing planned" / "Spin the wheel or pick a place." / primary "Go to the wheel", outlined "See places".

Shared text: "Sorellina, Friday 25 December, 19:30. Booked by Alex. " plus the Maps link.

### 9.9 We went, the review, and Been

**The signature moment.** On "We went", save the visit (plan's date, or today). As soon as the save starts, the sheet's plate colour fills the sheet and the 5.1 Been drawing appears centred at 280 x 220. The fork group starts 14 units left at -24 degrees and the spoon group 14 units right at 24 degrees, both turning about the bottom of their handles; over 450ms (`finish`) they come together. Vibrate on contact, hold 250ms, then the review form replaces it. Any tap skips. If the save fails, the pieces part again in 200ms and the error shows in the sheet. With reduced motion the finished drawing shows for 400ms. From then on that place's row shows the finished plate.

**Review form** (sheet, `--board`):
1. `title`: "How was Sorellina?"
2. Quiet: "Sam's review, Friday 25 December", with plain "Change date".
3. Rating plate, 208, at left; at right the number (Bricolage 64) and its word (18, 650). Nothing chosen: "Tap the plate". 1 "Bad", 2 "Not great", 3 "Fine", 4 "Really good", 5 "Loved it". It is a radio group named "Rating"; tap a wedge, or drag round the plate. The wedges fill one after another, 40ms apart (at once with reduced motion). Below 360px wide the number sits under the plate.
4. "Go back?" (optional): Yes, Maybe, No. Tapping the chosen one clears it.
5. "What do we order again?" (optional), one line.
6. "Anything to remember?" (optional), one line, 200 characters.
7. "What did it cost, for both?" (optional), number field with "฿" inside at left. Belongs to the visit: whoever fills it, both see it.
8. Primary "Save review", plain "Later". "Save review", with its error and offline lines, is fixed in the sheet foot and stays above the keyboard; a missing score, a bad cost or a missing date is scrolled into view.

Only the rating is needed. No rating on save: "Tap the plate to give a score." The other person's review stays covered until yours is saved: "Alex has scored it. Save yours to see." Then both show.

**A visit** (in Been and in the place sheet):
- Place mark (finished), name in 24px Bricolage, "Fri 25 Dec, ฿2,400".
- Two equal columns, 16px apart, fork left, spoon right. Each: cutlery (20), name in 650, rating plate (24) and number (24 Bricolage) at the right; then the comment; then "Order again: cacio e pepe"; then "Would go back" / "Might go back" / "Would not go back".
- Missing review: yours, outlined "Add yours"; theirs, "Waiting for Alex". Covered: "Scored. Add yours to see."
- Scores two or more apart: "You disagree on this one", 650, below both. Both 5: "You both loved it".
- Below 360px wide, or at large text sizes, the columns stack.
- Tapping the name opens the place. Your own review has a 44px `edit` button. The visit's `remove` is inside that form: "Remove this visit".

**Been tab.** Top bar "Been"; the tab has a dot when a visit needs your review.
1. **Waiting for your score**, if any: rows with "Add yours", oldest first.
2. **Stats**: a plain two-column list, label left in `body`, value right in `date` size, 1px `--line` between, 44 high. Leave out any line that has no value.

| Label | Value |
|---|---|
| Places tried | 23 |
| This year | 9 |
| Average spend, for two | ฿1,850 |
| Top rated | Sorellina, 4.5 |
| Where you go most | Khlong Tan Nuea, 6 |
| Where you disagree most | Kaiju, 5 and 2 |

   Values that name a place open it. Top rated uses the average of both scores over all visits, and needs both people's scores; on a tie, the most recent.
3. **History** by month: `month` heading "December 2026", then visits, newest first. A place visited more than once adds "2nd visit" to its date line.
4. **Empty**: finished place mark at 112 x 88 in plate 0, `title` "Nowhere yet", "Places move here once you have been.", outlined "See your plans".

### 9.10 Settings (sheet)

Title "Settings". Sections with `head` headings and 1px lines:
1. **This phone.** "This phone is Sam's." Choice row: Sam, Alex. Changing it is immediate.
2. **Names.** Two fields beside `fork` and `spoon`, "Save names". Quiet: "Renaming keeps each person's reviews. Do not swap the two names here."
3. **Private link.** "Anyone with this link can see and change your list." Buttons "Copy private link", "Share it".
4. **Save from Google Maps.**
   - Android: "Install this app, then choose it when you tap Share in Google Maps." Button "Install" when the browser offers it; otherwise "Open the browser menu and tap Add to Home screen."
   - iPhone: a numbered list.
     1. In the Shortcuts app, tap + and name it "Save to our list".
     2. Open its details and turn on Show in Share Sheet.
     3. Add the action Get Contents of URL. Paste this address. (button "Copy address")
     4. Set Method to POST. Add the header Authorization and paste this value. (button "Copy value")
     5. Add the header X-Person with the value `a` (or `b`, matching this phone).
     6. Set Request Body to JSON. Add a text field named text and choose Shortcut Input.
     7. Add Get Dictionary Value for message, then Show Notification.
     8. In Google Maps, tap Share, then Save to our list.
   - Show the block for this phone first; the other is behind "Using an Android phone?" / "Using an iPhone?".
5. **Home Screen** (iPhone only). "Tap Share in Safari, then Add to Home Screen. Do it from this page, so the icon keeps the private link."
6. **Your data.** "Download everything" with `download`. Quiet: "Last updated 18:42."

## 10. Wider screens

**720 to 1079.** The tab bar becomes a 104px rail at the left: `--board`, 1px `--line` right edge, icons over labels at 13px, current one marked with a 3px ink bar on its left edge, people button at the bottom. Content is at most 640 wide, centred. Sheets become a 440px panel on the right edge, full height, over the scrim, square corners; only the place header keeps its colour. The arc is dropped.

**1080 and up (drawn at 1280 x 800).** Three columns: rail 104, main (776), side panel 400 with a 1px `--line` left edge. The panel replaces the top bar's wheel count and all place, plan, review, add, filter and settings sheets: they open **in the panel**, without a scrim, as non-modal regions with a Close button.

| Tab | Main | Panel at rest |
|---|---|---|
| Tonight | chips (72 high), readout at 64px, wheel with R = min(380, 0.49 x main width, height left - 252) and hub 64, centre 72px above the bottom edge | On the wheel, always visible: "On the wheel, 9 of 9", Select all, Select none, rows with checkboxes |
| Places | search and chips on one line; rows in one column up to 760 wide | "Pick a place to see it here." |
| Plans | needs an answer, then upcoming | same |
| Been | history, up to 760 wide | stats |

- A pinned plan sits under the chips, at most 760 wide.
- The winner floods the main column only; name at 88px; buttons in one row at most 640 wide.
- Hover: rows and outlined buttons take `--press`. Pointer cursor on all controls.
- Keys: `/` focuses search, `Escape` closes the panel, Space or Enter on the hub spins. No other shortcuts.

## 11. Small screens and large text

- 320 wide: rows keep the 56 mark and 44 button and give the name what is left (176px). The three small buttons (Maps, Call, Book) drop their icons before they wrap. Winner buttons keep two in a row.
- Text at 200%: button rows of two or three stack, the tab bar grows, review columns stack, the pinned plan's button goes under its text.
- Landscape phones (height under 480): readout at left, wheel at right, both 50% wide; centre 40px above the tab bar.

## 12. Words

- Sentence case everywhere, no full stop on buttons, headings or toasts without a second sentence. Full stop on sentences.
- Dates: "Friday 25 December" in sheets, "Fri 25 Dec" in rows, a year only when it is not this one. "Tonight", "Tomorrow", "Yesterday" where true. Times are 24-hour: 19:30. Money: ฿2,400.
- People by name, never "partner" or "user". In the first person only on your own button: "I'm keen".
- Say what happened and what to do: "Not saved. You are offline." Never "Oops", "Something went wrong" or an error code alone.
- The same act keeps the same word throughout: Plan it, planned; We went, been; Keen, both keen; Not tonight; Remove.

## 13. Check before calling it done

1. The five mark states at 56 x 44 (bare, fork, spoon, both, finished) can be told apart at arm's length, light and dark.
2. Wheel with 1, 2, 3, 7, 9, 24, 40 and 60 places at 390 and 320: no two touching colours except where one colour holds over half, no label under the pointer or hub, the resting name matches the winner.
3. 390 x 664 and 320 x 454: the Spin button is fully visible without scrolling at 390, with and without a pinned plan. At 320 with a pinned plan the page may scroll.
4. A 60-character name and a Thai name with stacked tone marks on the wheel, readout, winner, row, sheet header and toast.
5. Every contrast pair in 2.2 measured again in the built page.
6. Reduced motion: spin, flood, finish, keen and sheets all in their still form.
7. No requests to any other host from the page except the API.

## 14. Changes after the storage decision

This section wins over anything above that disagrees. Storage is `docs/DATA.md`: a list on this phone until it is connected, then a private git repo. There is no API and no iPhone Shortcut.

**14.1 No lock screen.** Without a private link the app opens straight into Tonight, on this phone's own list. Section 9.1 is used only when a link was opened and is refused: the same layout, title "This link has stopped working", text "Ask for a new private link, or carry on with a list kept only on this phone.", field "Or paste a new link here", primary "Open the list", plain "Use this phone only".

**14.2 First run.** Names are not asked on opening. Ask the first time they matter: the first keen tap, review, shortlist or Connect. Until then use "Fork" and "Spoon" as names. "Whose phone is this?" is asked with the names in phone-only mode; a private link already says.

**14.3 Not shared yet.** In phone-only mode, one quiet line at the end of the Places list, never on Tonight: "This list is only on this phone." with plain "Share it with someone".

**14.4 Connect (sheet, from that line and Settings).** Title "Share one list". Three numbered steps on one screen:
1. "Make a GitHub token." Text: "It opens only your list, nothing else." Outlined "Open GitHub" (new tab, prefilled as far as GitHub allows). Under it, a short list: Repository access, "Only select repositories", choose your data repo; Permissions, Contents, "Read and write"; copy the token.
2. "Fill these in." Fields "Data repo" (placeholder `name/restaurants-data`) and "Token" (type password with a show button, `autocomplete="off"`).
3. Names and "Whose phone is this?" as in 9.2, if not set.
Primary "Connect" (working: "Checking"). Errors under the field they belong to: "GitHub does not accept this token.", "This token cannot see that repo.", "This token can read the list but not save to it. Set Contents to Read and write."
If this phone has changes of its own and the shared list is untouched: "Use the list on this phone?" primary "Yes, use it", outlined "No, use the shared one". If both have changes, the shared one is used, and Settings keeps "Download this phone's old list".
Done: title "Alex can join now", text "Send Alex this private link. Anyone who has it can see and change your list.", primary "Send the link" (share sheet, or copy), plain "Done". The link sent is always the other person's.

**14.5 Settings.** Section 3 becomes, when connected: "Shared through name/restaurants-data", "Send Alex's link", "Copy my link", "Forget this phone" (asks first: "This phone will lose the list until you open your private link again."). When not connected: "Share one list" with the button "Connect". Section 4 for iPhone is one line: "In Google Maps tap Share, Copy link, then paste it here under Add." Section 6 also shows "Every change is saved in your data repo's history."

**14.6 Looking up a name.** A pasted short link has no name until it is looked up (about half a minute when shared). Row line 1: "Looking up the name" in `--quiet`, line 2: "Added just now". It is on the wheel only once it has a name. In phone-only mode there is no lookup: the Add result lists it under "Needs a name" with a name field for each link and primary "Save names". Failed lookup: line 3 "Could not find its name" and "Name it" opens Edit place on the name field.

**14.7 Tonight's shortlist.** For nights when both want a say. Entry: a chip at the start of the chips row, "Shortlist", and in the empty space under the readout nothing extra. Sheet title "Tonight's shortlist", text "Pick up to three each. You see each other's picks when you have both finished." Rows as in 9.4 with checkboxes, count "2 of 3" beside the primary "Done picking". At three, other rows are disabled with "Three is the limit."
- Waiting: chip reads "Shortlist, waiting for Alex". Sheet: your picks, "Alex has not finished picking." and plain "Change my picks".
- Ready: chip is solid, "Shortlist ready". Sheet opens on the reveal: both people's picks as two columns, fork left, spoon right; shared ones first with both pieces of cutlery laid on the plate (`finish` motion once). One shared: "You both picked Sorellina" and primary "Go here tonight". Several shared: "You both picked 2 places", primary "Spin between them". None: "No match", primary "Spin all 6". Spinning puts only those on the wheel, with a chip "From the shortlist" that clears it.
- Plain "Start again" clears both people's picks. It resets by itself the next day.
- In phone-only mode it is passed between hands: after "Done picking", the sheet says "Now pass the phone to Alex" with primary "Alex is ready", and hides the first picks.

**14.8 Someone changed it first.** When saving an edit is refused because the other person changed the same thing: the form stays, with a `warning` line "Alex changed this while you were editing." and, for each field that differs, both values as a two-way choice, "Yours" and "Alex's". Primary "Save this version". The plan form, Edit place and a visit's date and cost all work this way. A plan that has since been cancelled or gone to is not saved over: the form says "This plan was cancelled, so your changes were not saved." or "This dinner has already happened, so the plan was not changed.", and Save is off.

**14.9 The spin says what is in it.** The On the wheel sheet starts with one line: "12 match your filters, 11 are on the wheel." and ends with plain "Start over", which clears filters, ticks and not-tonights.

**14.10 A removed place added again.** In the Add result: "You removed these before", each with "Bring back".

**14.11 Shared text is never saved by itself.** What arrives from another app, or in a `?text=` address, fills the Add box and waits for a tap on "Add". Text holding a private link is dropped with the toast "That is a private link. It was not added." Pasted or typed into Add, the box says the same, "Add" is off, and it is never written to the draft.

**14.12 Leaving things.** "Done", "Add details" and "Try these again" ask "Leave without saving?" while a name typed in the Add result is unsaved. Quick details asks as in 14.8. After "Forget this phone", Back and reload never reconnect: only a link opened or pasted anew does. Where storage is blocked this rests on the open tab's history, so an old entry loaded as a new page (picked from the Back list after leaving the site) cannot be told from a link just opened, and joins.

**14.13 Covered things.** On Tonight a toast takes its own strip above the tab bar, so it covers no control. While the winner is up, what it covers cannot be focused; the tab bar still can. A sheet's close button sits below the curved top edge on phones and shows its ring only for the keyboard.

**14.14 A new version.** A new one is kept only when all its files match its fingerprint. An open page keeps the version it started with. The new one is let in while the page is in the background with nothing open (no sheet, winner, spin, save or Undo) and no other window of the app is open, followed by one reload; otherwise at the next launch.

**14.15 A link that cannot be checked yet.** A phone with no shared list yet shows the reason in place of the list, with "Try again" and "Use this phone only", and tries again by itself (the button reads "Checking" meanwhile; "Use this phone only" drops that check); until then Add and Settings wait. On joining, a phone with places of its own is asked "Use the list on this phone?" or told "This is the shared list now. Your old one is in Settings."

**14.16 A page that does not start.** If the app has not drawn after 4 seconds: "Still loading. If this stays, reload the page." No link, because one would drop a private link from the address.

**14.17 While it saves.** The sheet's fields and buttons, all but Close, are frozen until the save is through. If it fails they are usable again, with the text and the focus where they were.

**14.18 Whose form.** A review is saved only as the person it was opened for. If the phone has changed hands meanwhile it says "This is Sam's review. Set this phone back to Sam in Settings to save it." Shortlist ticks not yet saved are cleared when the phone changes hands.

**14.19 Undo.** It is offered only for the record as this action left it. A save confirmed on a second try, after someone else has changed the record, has none; nor has a visit that has since been edited or scored.
