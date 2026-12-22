# Restaurant Wheel v2: the couple's restaurant app

Status: approved to build by the owner, 2026-12-22. Supersedes the scope and data sections of `PLAN.md`; the wheel, link rules and fairness rules there still hold.

## Thesis

One shared place that carries a restaurant from "we should try that" to "we loved that": **save, choose, plan, go, remember**. Every screen serves one of those five verbs. Two people, two phones, one list.

## What it does

**Save**
- Add box: paste a block of Maps links and typed names together. Reports added, already there (with a link to it) and failed (text kept to retry).
- Share straight from Google Maps. Android: the installed page is a share target. iPhone: copy the link and paste it; the Add box offers a Paste button.
- After adding, one optional tap-only step: cuisine, price, occasion. Skippable; places missing tags show a quiet "Add details" prompt.

**Choose**
- The wheel, over exactly what the filters leave in.
- Filters: search, area, cuisine, price, occasion, "both keen", "new to us" / "been before". Live count. One tap to clear. Filters are shared between the wheel and the list, and remembered per phone.
- Keen: each person marks a place keen. "Both keen" is the shortcut that settles arguments.
- "Not tonight" on a winner leaves it out until tomorrow on that phone and spins again.
- Manual ticks remain: any place can be taken out of the wheel. The wheel always says what it holds: "12 match, 11 in the wheel", with what is left out and why one tap away. One place left is offered directly instead of a dead Spin button. "Start over" clears filters, ticks and skips.
- **Tonight's shortlist.** Each person privately picks up to three. When both are done the picks are revealed: one shared pick is the answer, several go in the wheel, none puts all picks in the wheel. Clears the next day; separate from keen.

**Plan**
- Plan a place from the winner or its page: date, time, note, booked or not, and who is booking.
- Upcoming plans, soonest first; tonight's plan is pinned to the top of the first screen.
- Add to calendar (.ics file and Google Calendar link). Share the plan as text through the phone's share sheet.

**Go**
- Directions, open in Maps, call (when a phone number is saved), booking link (when saved).
- "We went" on the plan or place: one tap marks it done, then offers a review. If a plan or visit for that place and day exists it is used, so one dinner never becomes two. A visit you have not reviewed keeps an "Add your review" prompt in Been. A past plan asks "Did you go?" with Yes / No, it fell through.

**Remember**
- Each visit has a date, and each person leaves their own small review: 1 to 5, one line, what to order again. Spend for the visit is optional (THB).
- Would go back: yes / no / maybe, per person.
- Been: history by month with both reviews side by side; repeat visits stack under one place.
- Small stats: places tried, this year, average spend, top rated, most visited area, where the two disagree most.

**Everywhere**
- Edit any detail, attach a Maps link to a typed place, remove with Undo. Removing hides a place from choosing but keeps its history; upcoming plans are named in a warning first. Adding a removed place again offers to bring it back.
- Works offline for reading and spinning, from the last copy. Saving needs a connection; typed text is never lost.
- Refreshes when the page comes back into view and every 30 s while visible. Never redraws under a spin, an open form or typed text.
- Shared data needs a private link; without one the app works on that phone only.
- Export everything as JSON.

**Out, on purpose**: photos (needs file storage and makes the private data heavier), distance sorting (shared links carry no coordinates), importing Google ratings (paid API), push notifications, more than one couple, automatic booking. Recorded in `ROADMAP.md`.

## Shape, data and access

See `docs/DATA.md`: a static page, one shared rules module, and `db.json` in a private git repo as the database. A hosted database can replace it later as one more backend.

## Offline and refresh

- A service worker caches a versioned app shell only. It never caches GitHub answers and never touches `site/js/` or other paths on the domain. A new version waits until the page is idle in the background. It also receives the Android share target (a POST), keeps the text on the phone and never sends it, or any page query, to the host.
- The page stores the last good `db.json` with its time, and drafts separately. Offline banner: "Offline. Showing the list from 18:40." Reading, filtering and spinning work; saving is refused with the text kept.
- Three different messages: offline, link no longer works, and first load failed.
- Refresh on becoming visible, on reconnect, and every 30 s while visible. An answer older than a later save is thrown away. A refresh never redraws under a spin or an open form; it waits.
- On 409 the form shows both versions and asks which to keep.

## Dates

Bangkok calendar throughout, whatever zone the phone is in; recomputed at midnight and on resume. "Tonight" is today's plan until 04:00 the next day. "Did you go?" appears 2 hours after a timed plan, or from the next morning for an untimed one. Confirming uses the plan's date, not today's. Calendar events last 2 hours, `Asia/Bangkok`; untimed plans are all-day.

## Moving from v1

1. `site/restaurants.json` seeds both the phone-only list and the shared `db.json`: ids kept, the three search-link entries marked `typed`, `addedBy` and `createdAt` null because they are unknown. Saved ticks (`restaurants:unticked:v1`) carry over.
2. `site/restaurants.json` is kept, frozen, for this release, so cached copies of the old page keep working. The original nine names therefore stay public until a later release removes the file. New page modules live under `site/app/`, never mixing with cached `site/js/`.
3. `npm run add` is retired. Every change is a commit in the data repo, which is the backup.

## Screens

Bottom bar with four tabs and a centre Add: **Tonight · Places · (+) · Plans · Been**. A place opens as a sheet with everything about it. Settings behind the two people's initials at the top.

First run: ask for the two names once, whoever is first.

Tonight has three layouts, each with one dominant action: choosing (Spin), winner (Plan it), booked (Directions). The dominant action is visible at 390x660 without scrolling. Everything secondary lives in sheets.

## Done when

- `npm test` covers every action, rule and limit in `DATA.md`, including: two phones saving at once against a fake GitHub that enforces `sha`; stale edits; undo after re-add; one visit per dinner; each person's own review; twins merged after lookup; seed keeps ids; the token never leaves through any output.
- A two-phone browser test: phone A pastes the nine places, both mark keen, B filters to both keen and spins, plans it, A sees the plan, marks went, both review, both reviews show in Been; remove and Undo; offline spin; dead token.
- 320, 390 and 1280 px, light and dark, reduced motion, keyboard, no console errors, no horizontal scroll, axe-style checks on names, roles and contrast.
