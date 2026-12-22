# Restaurant Wheel

A public static page (`site/`) for two people to save, choose, plan and remember restaurants. Contract: `docs/DATA.md` (binding). Design: `docs/PLAN-v2.md`, link rules in `docs/PLAN.md`. Usage: `README.md`.

## Rules

- **Push only on explicit instruction.** A push to `main` deploys the site.
- This repo is public: no personal names, private paths or email addresses in any file.
- No dependencies and no build step. All page URLs are relative (it is served under `/restaurants/`).
- LF line endings, UTF-8.
- Test with `npm test` (offline).

## Module boundaries

| File | Owns |
|---|---|
| `site/app/core.js` | pure rules over `db.json`: actions, limits, matching, validation, serialising, the seed |
| `site/app/maps.js` | parsing pasted text and Maps links; which hosts may be fetched; no fetching |
| `site/app/area.js` | area from a Bangkok address |
| `site/app/dates.js` | Bangkok calendar, did-you-go, .ics and Google Calendar; the clock is passed in |
| `site/app/store.js` | the only thing the page talks to: state, dispatch, refresh, connect, drafts |
| `site/app/backends/local.js` | db in localStorage, seeded from `site/restaurants.json` |
| `site/app/backends/github.js` | `db.json` through api.github.com; the only code that sends the token |
| `tools/resolve.mjs` | follows short links for the lookup Action; logs no data |
| `tools/seed.mjs` | writes the first shared `db.json` |
| `tools/serve.mjs` | local preview |
| `datarepo/` | what the private data repo holds: README and lookup workflow |
| `test/fake-github.mjs` | in-memory GitHub for Node and browser tests |

`site/app/` imports nothing outside itself. `site/js/` and `site/restaurants.json` are the v1 page, frozen: cached copies still load them.
