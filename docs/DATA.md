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
tools/seed.mjs        writes the first db.json from site/restaurants.json
site/app/dates.js     Bangkok calendar, did-you-go, calendar files and links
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
    "id": "…", "rev": 1, "name": "Kaiju", "address": "135 Sukhumvit Rd, …", "area": "Watthana",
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
  "shortlists": { "2026-12-24": { "a": { "placeIds": ["…"], "done": true }, "b": null } },
  "ops": [{ "op": "…", "id": "…" }] }                   // receipts, see below; may be absent
```

Optional values are `null`, never absent. Dates and times are Bangkok local; timestamps ISO UTC. A place's state is derived: been = live visit, planned = planned plan, want = neither. Only the last 7 days of shortlists are kept. Written as 2-space JSON with a final newline and stable key order, so git diffs read well.

Limits: name 120, address 300, area 60, url 2000, note 1000, line 280, orderAgain 200, phone 40, people 30; 6 cuisines and 6 occasions of 30; price 1-4; rating 1-5 whole; spend whole THB 0-1,000,000; 500 live places; 20 entries per add. Text is trimmed and empty becomes null; a name may not be empty; links must be http(s). `core.validate(db)` checks a whole file; a db that fails is never written and never shown as an empty list. `apply` runs it on every changed db and throws `bad_input`, so no route stores an invalid one. A `googlePlaceId` read from a link is `0x…:0x…` (at most 100 characters) or null. Unpaired surrogates in typed text become U+FFFD. A plan has at most one live visit; `validate` checks it.

A `googlePlaceId` is read only from a whole `!1s…` token in the `data=` part of a link's path, or from `ftid`. If these hold two different ids, the link has none.

## Receipts

Every action the page dispatches carries `op`, fixed before the first attempt. When an action changes the db, `apply` appends `{ op, id }` to `ops`: the id of the record it settled on, or null; for `addPlaces` a list aligned with the entries, null where nothing was added. The newest 60 are kept. `apply` on an `op` already there changes nothing and returns the current result for it (for `addPlaces`, `added` comes from the receipt and the other lists are worked out again). So a retry cannot undo or repeat what has happened since. A twin merge rewrites receipt ids from the removed record to the kept one. A db without `ops` is valid and reads as empty; `validate` checks it when there. No screen shows it (a downloaded copy of the whole file holds it). `resolvePlace` has no `op`, and `importDb` keeps the shared list's receipts. A replayed result can carry later changes: when its `rev` is more than one past the action's (past 1 for a new record), the page offers no Undo.

## Actions

`ctx = { me, now, newId }`. Ids are made before dispatch and carried in the action, so replaying it is harmless; `dispatch` fills in `op`, and `ids` (addPlaces) or `id` (savePlan, saveVisit) when the caller leaves them out. An edit whose values are already stored is a no-op, whatever its `rev`. Errors are `StoreError{code, message, current?}` with codes `bad_input`, `not_found`, `conflict`, `duplicate`, `limit`, and from a backend `offline`, `denied`, `busy`, `failed`.

| Action | Notes |
|---|---|
| `setPeople {a, b}` | |
| `addPlaces {text, mode, ids}` | result `{added, duplicates:[{input, place}], restorable:[{input, place}], failed:[{input, code, message}]}`. `mode: "share"` (Add sends it for shared text left as it arrived; nothing is saved without that tap): if there is a Maps link use only the first, ignore other text except as a suggested name. A full Maps link is parsed at once. A short link is added with `lookup: "pending"` and name "Looking up the name"; in share mode the suggested name (the first other line) is used instead and the lookup keeps it. Over 20 entries: the rest fail as `too_many`. |
| `editPlace {id, rev, changes}` | name, address, area, url, cuisines, occasions, price, phone, bookingUrl, note. Setting a Maps url makes `source: "link"`; a short one goes pending but keeps the typed name. A url already on another live place: `duplicate`. An empty url makes it a typed place again. A different url on a place that had a link clears the old address, and the area if it was read from that address, unless the same edit changes them; the new link or its lookup fills them. A hand-typed area stays. Sending a failed place its own url again retries the lookup. A hand-typed area survives an address change. Renaming a typed place rebuilds its search link. Naming a pending or failed place settles it. |
| `removePlace {id, rev}`, `restorePlace {id}` | Removal hides it from choosing; history stays. Restoring with a live twin: `duplicate` with it. |
| `setKeen {id, keen}` | own mark only |
| `savePlan {id, placeId, date, time, note, booked, booker}`, `editPlan {id, rev, changes}` | place must be live (cancelling is allowed for a removed one); status moves only between planned and cancelled |
| `saveVisit {id, placeId, planId, date, spend}` | sets the plan to went. A plan's existing visit, even removed, is reused with its reviews. Without a plan, a live visit to that place that day is reused; a planned plan for that place and day is attached, and a removed visit that pointed at it lets go. A live visit comes before a removed one; a plan whose dinner already has a visit from another plan is cancelled as a duplicate. `date` may be left out when `planId` is given: an existing visit then keeps its date, and only a new one takes the plan's. Moving a visit onto a day that has another live one: `duplicate` with it. The result has the action's own `id` only when this action made the visit; the page offers Undo only then, and only while the visit is still at `rev` 1 with no review. Answering a plan sends no `date`. |
| `editVisit {id, rev, changes: {date, spend}}`, `removeVisit {id, rev}`, `restoreVisit {id}` | moving a visit onto a day that has a live visit to that place: `duplicate` with it; removing returns its plan to planned; restoring sets it to went, or detaches it if the plan was cancelled meanwhile or has another live visit; `duplicate` if that place and day has been recorded again |
| `saveReview {visitId, rating, line, orderAgain, goBack}`, `removeReview` | own review only; `rating` is required, the rest optional |
| `saveShortlist {date, placeIds, done}`, `clearShortlist {date, both?}` | `clearShortlist` removes the acting person's picks, or with `both` the two of them ("Start again"). Up to 3 live places, not for a day older than the 7 kept. The page shows the other person's picks only when both are done. |
| `resolvePlace {id, url, outcome}` | used by the Action only: fills name (unless the user has named it), address, area, googlePlaceId; if it turns out to be a twin of a live place, moves keen marks, plans, visits and shortlist picks to the older one, fills its empty fields from the newer and deletes the newer; two live visits on one day become the one saved first, which takes the other's missing reviews, spend and plan (if one person reviewed both differently, both stay); or marks failed. Ignored if the place was settled or its url changed meanwhile |
| `importDb {db}` | replaces a shared list that is still its seed with a phone's list (names kept from whichever has them); otherwise `conflict`. The page sends `{type: "importLocal"}` and the store fills in the db |

Matching, live places first and then removed: same `googlePlaceId`; same normalised url; for typed names, same folded name against every place.
`rev` rises on each change to that record; keen and reviews do not raise it. A stale `rev`: `conflict` with `current`.

## Store surface

`createStore` takes `backend, me, storage, fetch, clock, timers, uuid, visibility, random, seedUrl, baseUrl`, all optional. It starts loading at once, from GitHub if a link is stored.

- `getState()` also carries `error` (`{code, message}` or null) and `repo`. `db` is null until something has loaded. Subscribers are not told when only `lastSync` moves.
- `subscribe(fn)` returns an unsubscribe function; `startAuto()` returns a stop function.
- `connect({repo, token, me})` resolves to `{canImport}`; a failure throws and leaves the phone as it was (nothing is cached until write access is proven). A later `connect` or `forget()` makes an unfinished one throw `failed`. `connect({me})` alone changes who is using this phone. The same link again writes nothing.
- `cancelConnect()` makes an unfinished `connect` throw when its answer comes (`failed` if the answer was good), with nothing written on this phone.
- `store.js` exports `parseLink(hash)` for the private link. The page calls `connect` with it; if that fails offline, the page tries again on reconnect.
- `forget()` clears token, cache, drafts and `me`. The phone-only list stays; a damaged one is cleared.
- Never put the token in a draft. `setDraft` ignores a value holding a private link, however encoded (`SECRET` in `store.js`); what was there stays.

## Saving to GitHub

- Connecting proves write access by saving `db.json` back unchanged (commit "Check access"). A missing file reads as a dead link; create it with `tools/seed.mjs`.
- Every write reads first. A file over 1 MB is fetched through `git/blobs/{sha}`.
- Read: `GET /repos/{repo}/contents/db.json`, `cache: 'no-store'`, `If-None-Match`. Write: `PUT` with the `sha` it was based on. A 409 or 422 for a stale sha: read again, re-apply the action, retry, up to 5 times with jitter. So two phones saving at once both succeed, and a real clash surfaces as `conflict` from `rev`.
- A `PUT` with no answer (dropped, timed out, unreadable, or 5xx) may have been saved: read again (up to 3 tries) and re-apply with the same ids. Its receipt, and so no change, means it landed and the save succeeds; otherwise the `PUT` is retried. If that cannot be settled, the error (code of the last failure) says "Could not confirm it was saved. Check before trying again.", carries `unconfirmed: true` and `action`, and dispatching the same content again (field order does not matter) as the same person on the same connection reuses its ids and `op` until the page is reloaded or a later change to the same record is saved. Changed content is a new action: if the first try had landed, `savePlan` under the same id answers the record as it is, and the form turns the difference into a revision-checked `editPlan`, asking where the other person has changed the same field.
- A save refused by a rule after a good read leaves status `ready`.
- One write at a time per phone, in order of dispatch. An edit with a `rev` made on top of a change to that record still being saved fails with `conflict` if that one fails. The change shows at once and is rolled back with a plain message if it cannot be saved. No silent offline queue: offline, saving is refused and the form keeps its text.
- Commit message: the action in plain words without personal text ("Add 2 places", "Save review").
- UTF-8 safe base64 both ways. 401 or 404: link no longer works; 403 on a write: the link can read but not save; 403 or 429 with no rate limit left or `Retry-After`: "GitHub is busy, try again in N minutes"; network failure: offline.
- Refresh on becoming visible, on reconnect, every 30 s while visible, and every 5 s for up to 2 minutes while a lookup is pending (a retried lookup gets a new 2 minutes). A dead link is not polled, and a busy answer is waited out. An answer that is older than the last save, or than a later read already taken, is thrown away, by the backend before it touches its copy or the cache. The first load is never held by `hold()`.

## The lookup Action (data repo)

`.github/workflows/lookup.yml` runs on a push touching `db.json` and by hand. It checks out this public repo for `tools/resolve.mjs` and the data repo, resolves each pending short link (host checks and hop limits as in `PLAN.md`, one retry), up to 10 at once with 60 s for the lot (one cut off is marked failed), applies `resolvePlace`, pushes, and repeats while links not yet tried remain; if the push is rejected it pulls the new file and re-applies. Runs do not overlap. Nothing from the data is printed in logs.

If lookups are off or slow, a pending place still works: it can be renamed, planned and spun, and opens the original link.
