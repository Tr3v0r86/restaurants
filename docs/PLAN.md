# Restaurant Wheel: MVP plan

## Goal

Two people keep a list of restaurants they want to try, mostly as Google Maps links. The app answers "where are we eating?": select all (or some), spin a wheel, open the winner in Maps. It lives at `/restaurants/` on the owner's custom domain, public but not linked from the main site.

## Scope

In:

1. A command that takes a pasted block of Google Maps links and plain names and adds them to the list with proper names.
2. A page showing the list with a checkbox each and one "Select all" control (checked / mixed / unchecked).
3. A wheel holding the selected restaurants. Spin picks one uniformly at random.
4. A result showing the winner with "Open in Maps" and "Spin again".

Out (later; do not build or stub): adding from the page, accounts, visited/ratings, tags/cuisine/price filters, distance, photos, Google Places API.

## Decisions

| # | Decision | Why |
|---|---|---|
| 1 | Static page: plain HTML/CSS/ES modules, no framework, no build step, no dependencies. | GitHub Pages has no server. Nothing to install or keep patched. |
| 2 | Hosted as its own GitHub repo named `restaurants` with Pages on. | A project repo is served under the account's custom domain at `/<repo>/`, so the main site is untouched. |
| 3 | The list is `site/restaurants.json`, written by `npm run add`. | Short links (`maps.app.goo.gl`) contain no name and browsers cannot follow them (CORS). Resolving when the list is built means the page needs no backend and both phones see one list. |
| 4 | The page reads the list only through `site/js/source.js`. | Adding from the phone later needs a backend; that swap then touches one file. |
| 5 | Ticks are per device (localStorage), stored as the set of UNticked ids. | New restaurants start ticked; two people can narrow without fighting. |
| 6 | The winner is chosen first with `crypto.getRandomValues` (rejection sampling), then the wheel animates to it. | Fairness never depends on animation and the pointer always matches. |

## Layout

```
site/index.html
site/styles.css
site/restaurants.json
site/js/source.js     loadRestaurants()
site/js/pick.js       pickIndex(n), targetRotation(...), sliceAtPointer(...)  pure
site/js/selection.js  tick state and persistence  pure apart from injected storage
site/js/wheel.js      draws and spins; knows only {id, name}
site/js/app.js        state and rendering
tools/maps.mjs        parseEntries(text), parseMapsUrl(url), resolveLink(url, {fetch})
tools/list.mjs        load, validate, merge, save (atomic)
tools/add.mjs         CLI: `npm run add -- file.txt`, or piped stdin
tools/serve.mjs       tiny static preview on 127.0.0.1:4321, mounted at /restaurants/
test/*.test.mjs       node --test
.github/workflows/pages.yml   test, then deploy site/ only, on push to main or manual run
```

All page URLs are relative, so it works under `/restaurants/`.

## Data

`{ "version": 1, "restaurants": [ { "id", "name", "address", "url", "placeId" } ] }`

- `id` is `crypto.randomUUID()`, assigned once on add, so saved ticks never move to another restaurant. `address` and `placeId` may be null. Nothing private goes in this file: it is public.
- `url` is the link as pasted without the `g_st` tracking parameter, or for a plain name a Maps search link (`https://www.google.com/maps/search/?api=1&query=<name>, Bangkok`, encoded).
- Names are corrected by editing the JSON. Re-adding never overwrites an edited name.
- A corrupt file stops the tool with a clear error and is never overwritten.

## Link rules

Observed on real links, 2026-12-22. One 302 from the short link gives one of:

- `/maps/place/<Name>/@lat,lng,17z/data=!...!1s0xAAA:0xBBB!8m2!3dLAT!4dLNG...`
- `/maps/place/Somsak,+1319+Sukhumvit+Rd,+Phra+Khanong+Nuea,+.../data=!4m2!3m1!1s0xAAA:0xBBB!18m1!1e1?...` (name and address joined, no `@`)
- `/maps/place/the+sparrow+28%2F12+Sukhumvit+61,+Phra+Khanong+Nuea,+.../data=...` (house number glued to the name, no comma)
- `/maps/place/2,+Sorellina,+7+Soi+Sukhumvit+34,+.../data=...` (floor or unit number before the name)
- `/maps/search/13.735009,+100.579001?...` (dropped pin, no name)

Rules:

- Names are percent-encoded with `+` for spaces and may be Thai. Malformed encoding must not throw.
- The raw path segment after `/place/` is split off first, then `+` becomes a space, then it is percent-decoded. `q` / `query` values go through the same splitter.
- Joined form (no `@`, three or more comma parts): skip leading unit numbers (digits, unless the next part looks like an address); the next part is the name, the rest is the address. If that part contains a house number followed by a street (`the sparrow 28/12 Sukhumvit 61`, `Kaiju 135 Sukhumvit Rd`, `Rangoon Tea House Bangkok 6 Soi Sangchai`, `Toritaro bangkok 124 Sukhumvit 53 Alley`), cut the name before the number. Numbers not followed by a street (`Saphan 55`, `Bar 335 Bangkok`) stay in the name. The exact pattern is `GLUED_ADDRESS` in `tools/maps.mjs`. Known ambiguity: `Studio 54 Soi 11` becomes `Studio`; fix such names in the JSON.
- Otherwise the whole text is the name.
- Also accept full `google.<tld>/maps` links and `?q=` / `?query=` forms.
- A line with no link is a restaurant name, kept as typed (trimmed, inner spaces collapsed, at most 120 characters). Other text on a line with a link is ignored. Blank lines are skipped.
- Reported as failed, not added: a URL that is not an allowed Maps link, a link with no name in it (say so and suggest typing the name instead), a link to a whole shared list, a network failure. The rest of the block still goes in, and the command exits non-zero if anything failed.
- Duplicates match on the same `placeId`, OR the same URL (without `g_st` and hash), OR (new plain-name lines) the same name ignoring case and spacing, both against the list and within one paste. A known URL is not fetched again.
- Fetch only https URLs on `maps.app.goo.gl`, `goo.gl/maps`, and `google.<tld>` / `www.` / `maps.` from a fixed TLD list. Follow redirects by hand, at most 5, checking each hop. Google hosts must have a `/maps` path; https only, no port or credentials. Stop as soon as a hop has a name. Never read bodies. 8 s timeout, one retry on network errors and 5xx.
- The list is saved through a temp file in the same folder, retrying the rename when Windows reports the target busy, and only when something was added.

## Screen

Phone first. In order: one-line heading "Where are we eating?", wheel (`min(100vw - 32px, 340px, 48svh)`), result slot (at least 96px), one 56px Spin button, "Select all" with "N of M", list. At 800px and wider: two columns, with wheel, slot and button on the left (sticky when the window is at least 660px tall) and the list on the right.

- Result slot: "N in the wheel" when idle; the name under the pointer during a spin; then the winner (28px, up to 3 lines), address and "Open in Maps". The same button becomes "Spin again", outlined; "Open in Maps" is the filled one.
- No ticks: empty circle and "Tick at least two places". One tick: full circle and "Only <name> is ticked. Tick one more to spin." Spin is disabled in both.
- Loading: "Loading the list". Failed: "Could not load the list. Check your connection." with "Try again". Empty: "No restaurants yet." Without JavaScript: "This page needs JavaScript."
- Select all is a native checkbox with a mixed state: mixed or clear ticks all, all ticked clears all. Any tick change drops the winner and resets the wheel.
- While spinning, checkboxes are disabled and Spin uses `aria-disabled` so focus stays. The spin finishes once, on animation end, a timeout, or the page being hidden.
- `prefers-reduced-motion` (read at each spin) goes straight to the result. A hidden status element announces "<name> it is"; the wheel is `aria-hidden`.
- Angle convention: pointer at top, slice 0 starts there, slices and rotation clockwise (`site/js/pick.js`). A spin lasts 3.5 s, 5 full turns, `cubic-bezier(0.12, 0.7, 0.1, 1)`, and rests within the middle 70% of the slice.
- Labels run along the radius up to 24 slices, cut on graphemes with an ellipsis; above 24 slices are colour only. With n mod 3 = 1 the last slice takes the second colour so neighbours differ.
- Restaurant text is inserted with `textContent`, never HTML. Only http(s) links are rendered.
- Hit areas at least 44 px, visible focus, light and dark themes, `noindex`, no third-party requests. The list is fetched with `cache: 'no-cache'`. Ticks are stored under `restaurants:unticked:v1` (the origin is shared with the main site).

Look: a printed bistro menu rather than a casino. A flat plate wheel, list rows as menu lines, 2px corners, no cards, shadows, gradients, emoji or glow. Colour, type and spacing values are in `site/styles.css`; the accent is only for the pointer, the primary button and the winning slice.

## First list (acceptance data)

```
https://maps.app.goo.gl/S1TS6sjngfrax16eA?g_st=aw
https://maps.app.goo.gl/bZFPX6tyRX7NDoNG6?g_st=aw
https://maps.app.goo.gl/ozqiauXJWeqkVHtG9?g_st=aw
https://maps.app.goo.gl/WZgmj8PJnazKFpkMA?g_st=aw
saphan 55
pizza masallia food truck on 49
https://maps.app.goo.gl/aZ3fGy4VSQUzSc2T9?g_st=aw
chez Papa
https://maps.app.goo.gl/TqVupSWmESNLsezC7?g_st=aw
```

Expected, in order: the sparrow, Kaiju, Sorellina, Rangoon Tea House Bangkok, saphan 55, pizza masallia food truck on 49, Somsak, chez Papa, Toritaro bangkok. Nine added, none failed. Adding again gives nine duplicates and leaves the file byte-identical.

## Done when

- `npm test` passes offline: every link form above, redirect host checks, duplicates, corruption, atomic save, uniform pick, pointer/winner agreement for many list sizes, tick persistence, storage failures, the preview redirect.
- In a real browser under `/restaurants/`: nine names, select all, spin, pointer rests on the announced winner, ticks survive reload, at phone and desktop widths. At 390x660 everything down to the Spin button is visible without scrolling.
