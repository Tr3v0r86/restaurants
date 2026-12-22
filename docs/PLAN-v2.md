# Restaurant Wheel v2: the couple's restaurant app

Status: approved to build by the owner, 2026-12-22. Supersedes the scope and data sections of `PLAN.md`; the wheel, link rules and fairness rules there still hold.

## Thesis

One shared place that carries a restaurant from "we should try that" to "we loved that": **save, choose, plan, go, remember**. Every screen serves one of those five verbs. Two people, two phones, one list.

## What it does

**Save**
- Add box: paste a block of Maps links and typed names together. Reports added, already there (with a link to it) and failed (text kept to retry).
- Share straight from Google Maps. Android: the installed page is a share target. iPhone: a Shortcut posts the shared link to the API; the app shows the setup steps.
- After adding, one optional tap-only step: cuisine, price, occasion. Skippable; places missing tags show a quiet "Add details" prompt.

**Choose**
- The wheel, over exactly what the filters leave in.
- Filters: search, area, cuisine, price, occasion, "both keen", "new to us" / "been before". Live count. One tap to clear. Filters are shared between the wheel and the list, and remembered per phone.
- Keen: each person marks a place keen. "Both keen" is the shortcut that settles arguments.
- "Not tonight" on a winner leaves it out until tomorrow on that phone and spins again.
- Manual ticks remain: any place can be taken out of the wheel.

**Plan**
- Plan a place from the winner or its page: date, time, note, booked or not, and who is booking.
- Upcoming plans, soonest first; tonight's plan is pinned to the top of the first screen.
- Add to calendar (.ics file and Google Calendar link). Share the plan as text through the phone's share sheet.

**Go**
- Directions, open in Maps, call (when a phone number is saved), booking link (when saved).
- "We went" on the plan or place: one tap marks it done, then offers a review. A past plan asks "Did you go?" with Yes / No, it fell through.

**Remember**
- Each visit has a date, and each person leaves their own small review: 1 to 5, one line, what to order again. Spend for the visit is optional (THB).
- Would go back: yes / no / maybe, per person.
- Been: history by month with both reviews side by side; repeat visits stack under one place.
- Small stats: places tried, this year, average spend, top rated, most visited area, where the two disagree most.

**Everywhere**
- Edit any detail, remove with Undo, activity shown as "added by" with date.
- Works offline for reading and spinning, from the last copy. Saving needs a connection; typed text is never lost.
- Refreshes when the page comes back into view and every 30 s while visible. Never redraws under a spin, an open form or typed text.
- Private: everything needs the couple's key. Without it the page shows how to open it.
- Export everything as JSON.

**Out, on purpose**: photos (needs file storage and makes the private data heavier), distance sorting (shared links carry no coordinates), importing Google ratings (paid API), push notifications, more than one couple, automatic booking. Recorded in `ROADMAP.md`.

## Shape

```
site/                    static page on GitHub Pages at /restaurants/
api/handler.mjs          Request -> Response; all rules; no host-specific code
api/store.mjs            SQL over a small adapter {all, run, batch}
api/schema.sql           one file, idempotent
api/worker.mjs           Cloudflare Worker entry (D1 adapter)
api/node.mjs             Node entry (node:sqlite adapter); local use, tests, and a second hosting option
shared/maps.mjs          moved from tools/; parsing and link resolving
```

The page finds the API from `site/config.js` (`apiBase`). No framework, no build step, no runtime dependencies.

## Data

```
people(id 'a'|'b', name)
places(id, name, address, area, url, place_id, dedupe_key, cuisines JSON, occasions JSON,
       price 1-4 null, phone, booking_url, note, added_by, created_at, updated_at, removed_at)
keen(place_id, person)
plans(id, place_id, date 'YYYY-MM-DD', time 'HH:MM' null, note, booked 0|1, booker null|'a'|'b',
      status 'planned'|'went'|'cancelled', created_by, created_at, updated_at)
visits(id, place_id, plan_id null unique, date, spend null, created_by, created_at, removed_at)
reviews(visit_id, person, rating 1-5, line, order_again, go_back 'yes'|'no'|'maybe' null, updated_at; key visit+person)
```

- `dedupe_key` is unique among live places: `place:<placeId>`, else `name:<folded name>` for typed names, else `url:<normalised url>`. Inserts use ON CONFLICT DO NOTHING; zero rows changed means duplicate. Restoring a place that was re-added meanwhile answers "already on the list".
- A place's state is derived, never stored: been = has a live visit; planned = has a planned plan; want = neither.
- `area` is derived from the address on adding (Sukhumvit soi mapping plus district as fallback), and editable.
- Dates are plain local dates in Asia/Bangkok. "Tonight" and "past" are decided on the phone with that zone.
- Renaming a typed-name place rebuilds its Maps search link and dedupe key.

## API

All routes need `Authorization: Bearer <key>` except OPTIONS. CORS headers and `Vary: Origin` on every response including errors; `Cache-Control: no-store`. Errors are `{error}` in a plain sentence with the right status (400, 401, 404, 409, 413). Person is sent as `X-Person: a|b` and required on writes.

| Route | Body | Answer |
|---|---|---|
| GET /state | | `{people, places, plans, visits, today}`; each place carries `keen: ['a']`, each visit `reviews: {a, b}`; removed rows left out |
| PUT /people | `{a, b}` names | people |
| POST /places | `{text}` or text/plain | `{added, duplicates, failed, message}`; at most 20 entries |
| PATCH /places/:id | any editable fields | place |
| DELETE /places/:id, POST /places/:id/restore | | 204 / place |
| PUT /places/:id/keen | `{keen: true|false}` | place |
| POST /plans, PATCH /plans/:id | plan fields | plan |
| POST /visits | `{placeId, date, planId?, spend?}` | visit; marks the plan went, in one batch; repeating for the same plan returns the same visit |
| PATCH, DELETE /visits/:id, POST /visits/:id/restore | | visit / 204 / visit; deleting a visit returns its plan to planned |
| PUT /visits/:id/review | `{rating, line, orderAgain, goBack}` | visit; writes only the caller's own review |
| GET /export | | full JSON |

Limits: 64 KB bodies, 20 entries per add, 500 places, text lengths capped, 2 fetches per link with no retry on the Worker (50 subrequests a request on the free plan), 5 at once. A Google consent page, `/sorry`, 403 or 429 reads "Google blocked the lookup; type the name instead".

## Key

- 128 random bits, base64url, in the link's `#k=` part. Only its SHA-256 is held by the server, compared in constant time.
- The page keeps it in localStorage and **leaves it in the address**, because iPhone Safari clears storage after a week without use; a bookmark or Home Screen icon must carry it. Read at load and on `hashchange`.
- "Copy private link" in Settings. A 401 keeps typed text and explains how to reopen the link.
- localStorage is shared by every page on the same domain. Accepted: the key opens only this app and nothing more sensitive belongs in it.

## Moving from v1

1. Seed the database from `site/restaurants.json`, keeping ids (saved ticks survive).
2. `site/restaurants.json` is kept, frozen, for this release, so cached copies of the old page keep working. New page modules live under `site/app/`, never mixing with cached `site/js/`.
3. `npm run add` is retired; `npm run backup` saves an export to a gitignored folder.

## Hosting

Cloudflare Worker + D1 on a **personal** account (free, does not sleep). The Wrangler login on the development PC is a work account and must never be used: the deploy script requires `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` and stops without them. First step at deploy: run the six known short links through the hosted resolver.

## Screens

Bottom bar with four tabs and a centre Add: **Tonight · Places · (+) · Plans · Been**. A place opens as a sheet with everything about it. Settings behind the two people's initials at the top.

First run with the key: "Who is on this phone?" with the two names (typed once, by whoever is first).

## Done when

- `npm test` covers every route, rule and limit above, including: missing or wrong key on every route; simultaneous adds of one place; undo after re-add; visit twice for one plan; one person cannot overwrite the other's review; migration keeps ids; the same handler suite passes on node:sqlite and on local D1.
- A two-phone browser test: phone A pastes the nine places, both mark keen, B filters to both keen and spins, plans it, A sees the plan, marks went, both review, both reviews show in Been; remove and Undo; offline spin; wrong key.
- 320, 390 and 1280 px, light and dark, reduced motion, keyboard, no console errors, no horizontal scroll, axe-style checks on names, roles and contrast.
