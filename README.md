# Dirtillion website source mirror

A local copy and a GitHub Pages copy of the public browser files from <https://dirtillion.com/>. Both run the real game and connect to the real official Dirtillion server for everything: the game, accounts, chat, friends, shop, and replays.

The local copy stays on the latest game version. When the official site updates, a normal reload of the local page loads the new version at once. The GitHub Pages copy checks the live site every 2 minutes while its watch workflow runs, and refreshes itself when the game changes.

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
- `watch-live.mjs` — checks the live home page and starts a refresh when the game changes
- `.github/workflows/pages.yml` — deploys the GitHub Pages copy and keeps it up to date
- `.github/workflows/watch.yml` — runs `watch-live.mjs` and keeps one watch run going

All mirrored site files are byte-identical to the live site when synced. `serve.mjs` adds no scripts, styles, or controls to the game page. The GitHub Pages copy adds `pages-host.js` to the page (see below).

## GitHub Pages

The static copy is at <https://racerj1981-hue.github.io/dirtillion-local/>.

GitHub Pages serves files only, so this copy works a little differently:

- `build-pages.mjs` builds a `_site/` folder from the mirror files. It puts the `/dirtillion-local/` path in front of root-relative links and copies `pages-host.js` into the page.
- `pages-host.js` points the game connection to the real server: WebSocket `wss://dirtillion.com/ws...`, and error reports to `https://dirtillion.com/api/err`. The official server still runs the game.
- When the server is full, the game asks `/room` before it retries. Other sites cannot read that endpoint, so `pages-host.js` makes the game retry the WebSocket. The real server still decides who can enter.
- Replay links (`?replay=...`) open on <https://dirtillion.com/>, because the official server does not let another site read replay files.
- `.github/workflows/pages.yml` runs on every push to `main`, when the watch workflow starts it, on a 10-minute GitHub timer, and when started by hand. A timer run checks the live home page once; the other runs check every live file. When the game changed, it refreshes the mirror and commits the changed mirror files to `main`. It builds `_site/` every run and deploys it when the built files differ from `.pages-deployed`, which records the last good deploy. If a deploy fails, the next run tries again.
- `.github/workflows/watch.yml` runs `watch-live.mjs`. It checks the live home page every 2 minutes and starts `pages.yml` when the page changes, then waits for the new site to deploy. At the start of every watch run it queues the next watch run, and when the mirror already matches the live page it starts `pages.yml` once to repair a deploy that failed earlier. The workflow's concurrency setting makes the queued run wait until the current run ends, so the watch keeps going with no gap, and a canceled run still has a waiting successor. GitHub stops a job after 6 hours, so each watch run works for 5 hours 20 minutes and ends well before that limit. The watch starts on every push to `main` (commits made by GitHub Actions do not trigger it) and by hand from the Actions tab (Watch for game updates, then Run workflow). To stop it, cancel the running watch run and the waiting one. The timer in `pages.yml` stays as a backup because GitHub can delay or skip timed runs; the watch is what keeps the copy current.

While the watch is running, it checks for a game update every 2 minutes. After a check finds a change, the refresh and deploy take about 1 minute, plus GitHub Pages cache time (up to 10 minutes for a cached address). Until the new copy is live, the official server tells the page to reload. `pages-host.js` then opens a fresh copy of the page (the changed URL skips the browser cache). If the copy is still old after 3 tries, it opens <https://dirtillion.com/> so play can continue. The local server loads the new version at once.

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
- The GitHub Pages watch is a GitHub Actions job. Each watch run queues the next one at its start, so the watch keeps going as long as GitHub Actions runs it. If GitHub Actions is down, or the watch is stopped, the Pages copy does not update until the next push to `main` or a run started by hand. During that time, `pages-host.js` opens <https://dirtillion.com/> on a game update as described above.
