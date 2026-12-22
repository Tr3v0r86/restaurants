# Restaurant Wheel

A public static page (`site/`) for two people to save, choose, plan and remember restaurants. Contract: `docs/DATA.md` (binding). Looks and words: `docs/DESIGN.md` (binding; section 14 wins). Plan: `docs/PLAN-v2.md`, link rules in `docs/PLAN.md`. Left out: `docs/ROADMAP.md`. Usage: `README.md`.

## Rules

- **Push only on explicit instruction.** A push to `main` deploys the site.
- This repo is public: no personal names, private paths or email addresses in any file.
- No dependencies and no build step. All page URLs are relative (it is served under `/restaurants/`).
- LF line endings, UTF-8.
- Test with `npm test` (offline); after a page change also `npm run test:e2e`.

## Module boundaries

| File | Owns |
|---|---|
| `site/app/core.js` | pure rules over `db.json`: actions, limits, matching, validation, serialising, the seed |
| `site/app/maps.js` | parsing pasted text and Maps links; which hosts may be fetched; no fetching |
| `site/app/area.js` | area from a Bangkok address |
| `site/app/dates.js` | Bangkok calendar, did-you-go, .ics and Google Calendar; the clock is passed in |
| `site/app/main.js` | starts the page; builds the `ctx` every screen is given; tabs, banners, sheets |
| `site/app/screens/` | one file per screen or sheet; each is given `ctx` and writes only through it |
| `site/app/{dom,icons,mark,sheet,toast,wheel,pick,parts}.js`, `styles.css` | the parts; `gallery.html` shows each one |
| `site/app/{act,history,prefs,filters,stats}.js` | saving with toast and undo; the Back button; choices kept on this phone; filter rules; Been figures |
| `site/sw.js` | the offline app shell; `VERSION` is its fingerprint |
| `site/app/store.js` | the only thing the page talks to: state, dispatch, refresh, connect, drafts |
| `site/app/backends/local.js` | db in localStorage, seeded from `site/restaurants.json` |
| `site/app/backends/github.js` | `db.json` through api.github.com; the only code that sends the token |
| `tools/resolve.mjs` | follows short links for the lookup Action; logs no data |
| `tools/seed.mjs` | writes the first shared `db.json` |
| `tools/serve.mjs` | local preview |
| `datarepo/` | what the private data repo holds: README and lookup workflow |
| `test/fake-github.mjs` | in-memory GitHub for Node and browser tests |
| `test/e2e-all.mjs` | `npm run test:e2e`: the four browser files below, side by side |
| `test/e2e.mjs` | two phones through the whole app, then every screen for sideways scroll and unnamed controls |
| `test/e2e-app.mjs` | the app shell: forgetting, sharing in, version updates, joining, sheets and small phones |
| `test/e2e-edits.mjs` | two phones saving at cross purposes, lost answers, double taps |
| `test/e2e-forms.mjs` | plan, review and shortlist forms on small phones, with a keyboard up |
| `test/e2e-kit.mjs` | what they share; finds an installed Playwright |

`site/app/` imports nothing outside itself. `site/js/` and `site/restaurants.json` are the v1 page, frozen: cached copies still load them.
