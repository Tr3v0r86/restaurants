# Restaurant Wheel

Keep a list of restaurants to try, tick some or all of them, spin the wheel, open the winner in Maps.

Static page, no build step, no dependencies. Needs Node 24 for the tools.

## Add restaurants

Put Google Maps links and plain names in a text file, one per line:

```
https://maps.app.goo.gl/...
chez Papa
```

```
npm run add -- new.txt
```

Piping the lines into `npm run add` also works. Use a file for Thai or other non-Latin names, because some Windows shells mangle piped text.

- Each line is reported as added, duplicate or failed. The command exits non-zero if anything failed; the other lines are still added.
- A link with no name in it (a dropped pin) or a whole shared list is rejected. Type the name on its own line instead.
- To correct a name or remove a restaurant, edit `site/restaurants.json`. Adding again never overwrites your edit. Do not change `id` values.
- The list is public once deployed. Keep private notes out of it.

Then commit `site/restaurants.json` and push to publish.

## Preview

```
npm run preview
```

Open http://127.0.0.1:4321/restaurants/

## Test

```
npm test
```

Runs offline.

## Deploy

A push to `main` (or a manual run of the workflow) runs the tests and publishes `site/` to GitHub Pages. A phone picks up a new list on the next reload, though a fresh deploy can take a few minutes to appear.

One-time setup by the owner, in this order:

1. Create a public repository named `restaurants` under the same account as the user site (`<user>.github.io`), so it is served at `/restaurants/` on that site's domain.
2. In the new repository, set Settings > Pages > Source to **GitHub Actions**, BEFORE the first push. The workflow cannot enable Pages itself.
3. Leave the custom domain field blank and add no `CNAME` file.
4. Add the remote and push `main`.
