# Data and store contract

Binding for every module. Where `PLAN-v2.md` differs, this wins. Owner's ruling, 2026-12-22: a git-backed database for now, no server.

## Shape

```
site/app/core.js      pure rules: apply(db, action, ctx) -> {db, result}. No I/O, no clock, no randomness of its own.
site/app/maps.js      parsing pasted text and Maps links (moved from tools/maps.mjs); no fetching
site/app/area.js      area from a Bangkok address
site/app/store.js     createStore({backend, me, ...}): load, dispatch, subscribe, refresh, status
site/app/backends/local.js    db in localStorage: "on this phone only"
site/app/backends/github.js   db.json in a private GitHub repo, through api.github.com
tools/resolve.mjs     run by a GitHub Action in the data repo: follows short links, fills names
```

The page always talks to `store`. A hosted database later is one more backend.

## Three ways in

1. **This phone only** (default, no link): everything works, saved in localStorage, seeded from `../restaurants.json`. Settings and a quiet line on Places say "Only on this phone. Connect to share".
2. **Connect**: the owner makes a fine-grained GitHub token limited to the one data repo (Contents: read and write), and pastes repo and token into Connect. The page checks it can read and write, offers to bring this phone's data in if the shared list has not been changed from its seed, and then shows the other person's private link.
3. **Private link**: `#repo=<owner/name>&token=<token>&me=a|b`. Read at load and on `hashchange`, stored, and left in the address (iPhone Safari clears storage after a week without use). `me` decides who is acting; this is honour-based, and accepted.

The token opens only the data repo. It never appears in shared plans, exports, errors, logs or the public repo. "Forget this phone" clears token, cache and drafts. Revoking the token on GitHub ends access for both phones. Anything on the same domain can read localStorage; accepted for a token this narrow.

## db.json

```jsonc
{ "version": 2, "seeded": true,                       // seeded: true until the first user change
  "people": { "a": null, "b": null },
  "places": [{
    "id": "…", "rev": 1, "name": "Kaiju", "address": "135 Sukhumvit Rd, …", "area": "Thong Lo",
    "url": "https://maps.app.goo.gl/…", "googlePlaceId": "0x…:0x…", "source": "link",   // "link" | "typed"
    "lookup": null,                                    // null | "pending" | "failed" (short link not yet read)
    "lookupError": null,                               // plain sentence when failed
    "cuisines": ["Japanese"], "occasions": ["date night"], "price": 2,
    "phone": null, "bookingUrl": null, "note": null,
    "keen": ["a"], "addedBy": "a", "createdAt": "…", "removedAt": null }],
  "plans": [{ "id": "…", "rev": 1, "placeId": "…", "date": "2026-12-24", "time": "19:30", "note": null,
    "booked": true, "booker": "a", "status": "planned", "createdBy": "a" }],            // planned | went | cancelled
  "visits": [{ "id": "…", "rev": 1, "placeId": "…", "planId": null, "date": "2026-12-24", "spend": 1800,
    "createdBy": "b", "removedAt": null,
    "reviews": { "a": { "rating": 4, "line": "…", "orderAgain": "…", "goBack": "yes", "updatedAt": "…" }, "b": null } }],
  "shortlists": { "2026-12-24": { "a": { "placeIds": ["…"], "done": true }, "b": null } } }
```

Optional values are `null`, never absent. Dates and times are Bangkok local; timestamps ISO UTC. A place's state is derived: been = live visit, planned = planned plan, want = neither. Only the last 7 days of shortlists are kept. Written as 2-space JSON with a final newline and stable key order, so git diffs read well.

Limits: name 120, address 300, area 60, url 2000, note 1000, line 280, orderAgain 200, phone 40, people 30; 6 cuisines and 6 occasions of 30; price 1-4; rating 1-5 whole; spend whole THB 0-1,000,000; 500 live places; 20 entries per add. Text is trimmed and empty becomes null; a name may not be empty; links must be http(s). `core.validate(db)` checks a whole file; a db that fails is never written and never shown as an empty list.

## Actions

`ctx = { me, now, newId }`. Ids are made before dispatch and carried in the action, so replaying it is harmless. Errors are `StoreError{code, message, current?}` with codes `bad_input`, `not_found`, `conflict`, `duplicate`, `limit`.

| Action | Notes |
|---|---|
| `setPeople {a, b}` | |
| `addPlaces {text, mode, ids}` | result `{added, duplicates:[{input, place}], restorable:[{input, place}], failed:[{input, code, message}]}`. `mode: "share"`: if there is a Maps link use only the first, ignore other text except as a suggested name. A full Maps link is parsed at once. A short link is added with `lookup: "pending"` and name "Looking up the name". Over 20 entries: the rest fail as `too_many`. |
| `editPlace {id, rev, changes}` | name, address, area, url, cuisines, occasions, price, phone, bookingUrl, note. Setting a Maps url makes `source: "link"`; a short one goes pending but keeps the typed name. Renaming a typed place rebuilds its search link. Naming a pending or failed place settles it. |
| `removePlace {id, rev}`, `restorePlace {id}` | Removal hides it from choosing; history stays. Restoring with a live twin: `duplicate` with it. |
| `setKeen {id, keen}` | own mark only |
| `savePlan {id, …}`, `editPlan {id, rev, …}` | place must be live; status moves only between planned and cancelled |
| `saveVisit {id, placeId, planId, date, spend}` | sets the plan to went. A plan's existing visit, even removed, is reused with its reviews. Without a plan, a live visit to that place that day is reused; a planned plan for that place and day is attached. |
| `editVisit`, `removeVisit`, `restoreVisit` | removing returns its plan to planned; restoring sets it to went, or detaches it if the plan was cancelled meanwhile |
| `saveReview {visitId, rating, line, orderAgain, goBack}`, `removeReview` | own review only |
| `saveShortlist {date, placeIds, done}`, `clearShortlist {date}` | up to 3 live places. The page shows the other person's picks only when both are done. |
| `resolvePlace {id, url, outcome}` | used by the Action only: fills name (unless the user has named it), address, area, googlePlaceId; if it turns out to be a twin of a live place, moves keen marks, plans, visits and shortlist picks to the older one and removes the newer; or marks failed |

Matching, live places first and then removed: same `googlePlaceId`; same normalised url; for typed names, same folded name against every place.
`rev` rises on each change to that record; keen and reviews do not raise it. A stale `rev`: `conflict` with `current`.

## Saving to GitHub

- Read: `GET /repos/{repo}/contents/db.json`, `cache: 'no-store'`, `If-None-Match`. Write: `PUT` with the `sha` it was based on. A 409 or 422 for a stale sha: read again, re-apply the action, retry, up to 5 times with jitter. So two phones saving at once both succeed, and a real clash surfaces as `conflict` from `rev`.
- One write at a time per phone, in order. The change shows at once and is rolled back with a plain message if it cannot be saved. No silent offline queue: offline, saving is refused and the form keeps its text.
- Commit message: the action in plain words without personal text ("Add 2 places", "Save review").
- UTF-8 safe base64 both ways. 401 or 404: link no longer works; 403 with no rate limit left: "GitHub is busy, try again in N minutes"; network failure: offline.
- Refresh on becoming visible, on reconnect, every 30 s while visible, and every 5 s for up to 2 minutes while a lookup is pending. An answer that is older than the last save is thrown away.

## The lookup Action (data repo)

`.github/workflows/lookup.yml` runs on a push touching `db.json` and by hand. It checks out this public repo for `tools/resolve.mjs` and the data repo, resolves each pending short link (host checks and hop limits as in `PLAN.md`, one retry), applies `resolvePlace`, and pushes; if the push is rejected it pulls the new file and re-applies. Runs do not overlap. Nothing from the data is printed in logs.

If lookups are off or slow, a pending place still works: it can be renamed, planned and spun, and opens the original link.
