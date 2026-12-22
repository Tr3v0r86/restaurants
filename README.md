# Restaurant Wheel

A shared restaurant list for two: save places, choose one with a wheel, plan it, go, remember it.

Static page, no build step, no dependencies. Node 24 for the tools and tests.

## Where the list lives

- **This phone only** (default): saved in the browser, starting from `site/restaurants.json`.
- **Shared**: one `db.json` in a private GitHub repository. Each phone connects with a token limited to that repository. Set-up steps are in [`datarepo/README.md`](datarepo/README.md).

`site/restaurants.json` is public and frozen. New restaurants are added in the app. The contract for data and saving is [`docs/DATA.md`](docs/DATA.md).

## Preview

```
npm run preview
```

Open http://127.0.0.1:4321/restaurants/

## Test

```
npm test
npm run test:e2e
```

`npm test` runs offline. `npm run test:e2e` drives two phones in a real browser against a local copy of GitHub, checks every screen at 320, 390 and 1280 wide in light and dark, then tries the app shell, edits made at cross purposes and the forms on small phones. It adds no dependency: it uses a Playwright and Chromium already on the machine (or `PLAYWRIGHT_CORE`, the folder of a `playwright-core` package) and says it is skipping if there is none. Set `E2E_SHOTS` to a folder outside the repository to keep screenshots. One scenario alone: `node test/e2e.mjs tour`.

A change to any file the app shell holds needs a new `VERSION` in `site/sw.js`; `npm test` prints it.

What is left out, and why: [`docs/ROADMAP.md`](docs/ROADMAP.md).

## Deploy

A push to `main` (or a manual run of the workflow) runs the tests and publishes `site/` to GitHub Pages. A fresh deploy can take a few minutes to appear.

One-time setup by the owner, in this order:

1. Create a public repository named `restaurants` under the same account as the user site (`<user>.github.io`), so it is served at `/restaurants/` on that site's domain.
2. In the new repository, set Settings > Pages > Source to **GitHub Actions**, BEFORE the first push. The workflow cannot enable Pages itself.
3. Leave the custom domain field blank and add no `CNAME` file.
4. Add the remote and push `main`.
