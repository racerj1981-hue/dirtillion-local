# Dirtillion website source mirror

A local copy and a GitHub Pages copy of the public browser files from <https://dirtillion.com/>. Both run the real game and connect to the real official Dirtillion server for everything: the game, accounts, chat, friends, shop, and replays.

The local copy stays on the latest game version. When the official site updates, a normal reload of the local page loads the new version at once. The GitHub Pages copy refreshes itself on a timer.

## What is here

- `index.html`, `about/index.html`, `manifest.webmanifest`, `robots.txt`, and `style.css`
- `main.js` and `spritework.js` (the exact minified production bundles the site serves)
- Icons, social image, and the site font in `assets/`
- `assets/music/theme.mp3` and `assets/sfx/` (manifest, credits, and all 210 sound files)
- 257 country and region flags in `flags/`
- `mirror-manifest.json` — source URL, size, and SHA-256 for every mirrored site file
- `.pages-deployed` — fingerprint of the built Pages site that was last deployed
- `serve.mjs` — a small local web server that serves the site and passes all game traffic to the official server
- `sync.mjs` — refreshes the mirror files from the live site
- `build-pages.mjs` and `pages-host.js` — make the GitHub Pages copy
- `.github/workflows/pages.yml` — deploys the GitHub Pages copy and keeps it up to date

All mirrored site files are byte-identical to the live site when synced. `serve.mjs` adds no scripts, styles, or controls to the game page. The GitHub Pages copy adds `pages-host.js` to the page (see below).

## GitHub Pages

The static copy is at <https://racerj1981-hue.github.io/dirtillion-local/>.

GitHub Pages serves files only, so this copy works a little differently:

- `build-pages.mjs` builds a `_site/` folder from the mirror files. It puts the `/dirtillion-local/` path in front of root-relative links and copies `pages-host.js` into the page.
- `pages-host.js` points the game connection to the real server: WebSocket `wss://dirtillion.com/ws...`, and error reports to `https://dirtillion.com/api/err`. The official server still runs the game.
- When the server is full, the game asks `/room` before it retries. Other sites cannot read that endpoint, so `pages-host.js` makes the game retry the WebSocket. The real server still decides who can enter.
- Replay links (`?replay=...`) open on <https://dirtillion.com/>, because the official server does not let another site read replay files.
- `.github/workflows/pages.yml` is set to run on every push to `main` and every 10 minutes. On the timer it checks the live home page once. When the game changed, it refreshes the mirror and commits the changed mirror files to `main`. It builds `_site/` every run and deploys it when the built files differ from `.pages-deployed`, which records the last good deploy. If a deploy fails, the next run tries again. GitHub can delay or skip timed runs when its runners are busy. You can also start a run by hand from the Actions tab (Run workflow).

A game update can take 10–20 minutes to show on the GitHub Pages copy, because the timer, the deploy, and GitHub Pages caching each add time. Until the new copy is live, the official server tells the page to reload. `pages-host.js` then opens a fresh copy of the page (the changed URL skips the browser cache). If the copy is still old after 3 tries, it opens <https://dirtillion.com/> so play can continue. The local server loads the new version at once.

To build the folder by hand, run `bun build-pages.mjs`. The default base path is `/dirtillion-local/`. Set `PAGES_BASE=/` to build for a user site or a custom domain.

## How updates work

- Website files (HTML, CSS, JavaScript, images, sounds, flags) come from <https://dirtillion.com/> first and go to your browser unchanged. The page always gets the current live version, even when the game updates during a session.
- If the live site cannot be reached, `serve.mjs` serves the last saved copy from this folder.
- On start, `serve.mjs` checks all live files and updates the mirrored files and `mirror-manifest.json` where they changed. While it runs, every 15 minutes it checks the live home page; when the game changed, it refreshes the full mirror. A sync that runs while the site is being updated stops without saving a mixed version and tries again later.
- To update the folder by hand, run `bun sync.mjs`. It checks every live file. `bun sync.mjs --quick` checks only the live home page and runs a full sync when it changed.

## What is not here

The original TypeScript source, source maps, official server code, accounts, and replay data are not published by the site and are not in this copy. The JavaScript files are the site's minified bundles, not unminified source. There is no local or community game server in this copy.

The game, art, and audio belong to their respective authors. Sound credits are in `assets/sfx/LICENSES.md`.

## Run locally

```sh
bun serve.mjs
```

This copy is tested with Bun. Node.js is not required.

Open <http://127.0.0.1:8080/>. Set `DIRTILLION_PORT` to use another port, for example `DIRTILLION_PORT=8090 bun serve.mjs`.

The local copy needs an internet connection to play. `serve.mjs` passes these routes to `https://dirtillion.com`:

- WebSocket `/ws` and `/ws/<region>`
- `/room`
- `/api/*`
- `/replay/*`

It sets the upstream `Host`, `Origin`, and `Referer` headers to the official site, so the real server treats the traffic like traffic from <https://dirtillion.com/>. It does not send your browser's cookies to the official server.

Because the page is loaded from `http://127.0.0.1:8080/`, the browser keeps the login key and settings for this copy separate from the ones at <https://dirtillion.com/>. A new guest starts fresh on this address. Create an account or sign in to use the same account on both.

## Settings

- `DIRTILLION_PORT`: local website port. Default: `8080`.
- `DIRTILLION_HOST`: local bind address. Default: `127.0.0.1`.
- `PAGES_BASE`: URL path for `build-pages.mjs`. Default: `/dirtillion-local/`.

## Limits

- Accounts, sign-in, password reset, chat, friends, guilds, trades, shop payments, and replays all use the real official server, so they need internet access and follow that server's rules and availability.
- While the live site is reachable, paths that are not part of the public site return the same 404 as the live site. Local project files such as `serve.mjs` and `.git` are never served.
- If the live site cannot be reached, only the files saved in this folder are available, and the game cannot connect until the internet connection returns.
- The game opens Xsolla in an iframe for shop payments, the same as the live site. Your browser must allow third-party frames from `secure.xsolla.com` for payments to work.
- On GitHub Pages, replay links open on <https://dirtillion.com/>. If the Pages copy is still behind a game update after 3 fresh reloads, the game opens on <https://dirtillion.com/> instead; a guest login from the Pages address does not move to the official site, but the login key stays saved on the Pages address if you come back later. Shop payments on the GitHub Pages copy were not tested. The browser keeps the login key and settings for the Pages address separate from the ones at <https://dirtillion.com/> and `http://127.0.0.1:8080/`.
