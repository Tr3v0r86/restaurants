# Restaurant Wheel

A public static page (`site/`) that picks a restaurant by spinning a wheel, plus Node tools that maintain its list. Design: `docs/PLAN.md`. Usage: `README.md`.

## Rules

- **Push only on explicit instruction.** A push to `main` deploys the site.
- This repo is public: no personal names, private paths or email addresses in any file.
- No dependencies and no build step. All page URLs are relative (it is served under `/restaurants/`).
- LF line endings, UTF-8.
- Test with `npm test` (offline).

## Module boundaries

| File | Owns |
|---|---|
| `site/js/source.js` | the only way the page reads the list |
| `site/js/pick.js` | random pick and wheel angles (pure) |
| `site/js/selection.js` | tick state; storage is injected |
| `site/js/wheel.js` | drawing and spinning; knows only `{id, name}` |
| `site/js/app.js` | page state and rendering; restaurant text goes in with `textContent` only |
| `tools/maps.mjs` | parsing pasted text and Maps links; which hosts may be fetched |
| `tools/list.mjs` | load, validate, duplicates, atomic save of `site/restaurants.json` |
| `tools/add.mjs` | the `npm run add` command |
| `tools/serve.mjs` | local preview |
