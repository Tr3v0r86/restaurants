# API contract

The one source for both the page and the server. Where this and `PLAN-v2.md` differ, this wins.

## Rules for every route

- `Authorization: Bearer <key>`. There are two keys, one per person. **The key decides who is acting** (`a` or `b`); no request says who it is. Hashes arrive as config `KEY_HASH_A`, `KEY_HASH_B` (hex SHA-256), compared in constant time, before any database or Google work.
- `OPTIONS` needs no key. CORS headers and `Vary: Origin` are on every response, errors included. Allowed origins come from config `ALLOWED_ORIGINS`. `Cache-Control: no-store`.
- JSON in and out, camelCase. Unknown fields: 400. Missing optional values are `null`, never absent.
- Error: `{"error": {"code": "...", "message": "Plain sentence.", "current": {...}?}}`. Codes: `bad_request` 400, `unauthorized` 401, `not_found` 404, `conflict` 409, `duplicate` 409, `too_large` 413, `limit` 409, `server` 500.
- Every place, plan and visit has integer `rev`, starting at 1 and raised by each change to it. `PATCH` and `DELETE` must send the `rev` they were based on (`DELETE` as `?rev=3`). A stale one gets 409 `conflict` with `current`. Keen, reviews and shortlist are per person, so they take no `rev`; keen and reviews do not raise it.
- Timestamps are ISO UTC. Dates are `YYYY-MM-DD` and times `HH:MM`, both Bangkok local. The server never decides what "today" is; the page sends dates.
- Ids are UUIDs. `POST` that creates a plan or visit takes a client-made `id`; repeating the same id returns the existing row with 200, so retries are safe.

## Shapes

```jsonc
// place
{ "id": "…", "rev": 1, "name": "Kaiju", "address": "135 Sukhumvit Rd, …", "area": "Thong Lo",
  "url": "https://maps.app.goo.gl/…", "googlePlaceId": "0x…:0x…", "source": "link",      // "link" | "typed"
  "cuisines": ["Japanese"], "occasions": ["date night"], "price": 2,                      // price 1-4 or null
  "phone": null, "bookingUrl": null, "note": null,
  "keen": ["a"], "addedBy": "a", "createdAt": "…", "removedAt": null }                    // addedBy, createdAt null when unknown

// plan
{ "id": "…", "rev": 1, "placeId": "…", "date": "2026-12-24", "time": "19:30", "note": null,
  "booked": true, "booker": "a", "status": "planned", "createdBy": "a" }                  // "planned" | "went" | "cancelled"

// visit
{ "id": "…", "rev": 1, "placeId": "…", "planId": null, "date": "2026-12-24", "spend": 1800, "createdBy": "b",
  "reviews": { "a": { "rating": 4, "line": "Get the clams", "orderAgain": "clams", "goBack": "yes", "updatedAt": "…" }, "b": null } }
```

Limits: name 120 characters, address 300, area 60, url 2000, note 1000, line 280, orderAgain 200, phone 40, people names 30; at most 6 cuisines and 6 occasions of 30 characters; spend 0 to 1,000,000 whole THB; rating 1 to 5 whole; 500 live places; body 64 KB; 20 entries per add. Text is trimmed; empty becomes null; a name may not be empty. `url` and `bookingUrl` must be http(s).

## Routes

**GET /state?date=YYYY-MM-DD** -> `{ "me": "a", "people": {"a": "Sam", "b": null}, "places": [...], "plans": [...], "visits": [...], "shortlist": {...} }`. `places` includes removed ones (`removedAt` set) so history never points at nothing. Removed visits are left out. `date` picks the shortlist day.

**PUT /people** `{"a": "Sam", "b": "Alex"}` -> `{"a": …, "b": …}`

**POST /places** `{"text": "…"}`, or the same text as `text/plain` (iPhone Shortcut). `{"text": "…", "mode": "share"}` or `?mode=share` means: if there is an allowed Maps link, use only the first and ignore all other text. -> 200
```jsonc
{ "added": [place], "duplicates": [{ "input": "…", "place": place }],
  "restorable": [{ "input": "…", "place": place }],      // matches a removed place: not added, offered for restore
  "failed": [{ "input": "…", "code": "not_maps" | "no_name" | "shared_list" | "blocked" | "network" | "too_many", "message": "…" }],
  "message": "Added Kaiju" }                              // one line, for the Shortcut
```
More than 20 entries: the first 20 are handled and the rest come back as `too_many`. Links resolve 5 at a time under one budget of 45 fetches per request, with no retry.
Matching, against live places first and then removed ones: same `googlePlaceId`; else same normalised URL; else, for a typed name only, same folded name against every place whatever its source. The check and insert are one atomic statement (`INSERT … SELECT … WHERE NOT EXISTS`), backed by unique indexes, so two phones adding at once give one row and one duplicate.

**PATCH /places/:id** `{"rev": 1, …any of name, address, area, url, cuisines, occasions, price, phone, bookingUrl, note}` -> place. Setting `url` to a Maps link resolves it and fills `googlePlaceId`, and `address` and `area` when those are empty; `source` becomes `link`. Renaming a typed place rebuilds its search link. A clash with another live place: 409 `duplicate` with `current` = that place.

**DELETE /places/:id?rev=1** -> place with `removedAt`. Its plans, visits and reviews stay. **POST /places/:id/restore** -> place; already live: returned unchanged; a live twin exists: 409 `duplicate` with it.

**PUT /places/:id/keen** `{"keen": true}` -> place

**POST /plans** `{"id", "placeId", "date", "time", "note", "booked", "booker"}` -> plan. The place must be live. **PATCH /plans/:id** `{"rev", …date, time, note, booked, booker, status}` -> plan; status may only move between `planned` and `cancelled` here.

**POST /visits** `{"id", "placeId", "planId", "date", "spend"}` -> visit. In one batch: creates the visit and sets the plan to `went`. The plan must belong to the same place and not be cancelled. If the plan already has a visit, including a removed one, that visit is returned or revived with its reviews. Without a `planId`, if a live visit to that place on that date exists, it is returned instead of making a second.
**PATCH /visits/:id** `{"rev", "date", "spend"}` -> visit.
**DELETE /visits/:id?rev=1** -> 204; its plan goes back to `planned`. **POST /visits/:id/restore** -> visit; its plan returns to `went`; if that plan has since been cancelled the visit comes back with `planId: null`.

**PUT /visits/:id/review** `{"rating": 4, "line": null, "orderAgain": null, "goBack": "yes"}` -> visit. Writes only the caller's review. **DELETE /visits/:id/review** -> visit.

**PUT /shortlist** `{"date": "2026-12-24", "placeIds": ["…"], "done": true}` -> shortlist. Up to three live places.
```jsonc
{ "date": "…", "mine": { "placeIds": ["…"], "done": true }, "theirs": { "done": true, "placeIds": ["…"] } }
```
`theirs.placeIds` is `null` until **both** are done, so nobody sees the other's picks first. **DELETE /shortlist?date=…** clears both people's picks for that day.

**GET /export** -> `{"version": 2, "exportedAt", "people", "places", "plans", "visits"}`, removed rows included.

## Config

`DB`, `KEY_HASH_A`, `KEY_HASH_B`, `ALLOWED_ORIGINS` (comma separated). Missing or malformed hashes: every request answers 500 and nothing is readable.
