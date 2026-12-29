# Dirtillion website source mirror

A local copy of the public browser files from <https://dirtillion.com/>, fetched on 2026-12-29. It runs the real game files unchanged and connects to the real official Dirtillion server for everything: the game, accounts, chat, friends, shop, and replays.

## What is here

- `index.html`, `about/index.html`, `manifest.webmanifest`, `robots.txt`, and `style.css`
- `main.js`, `spritework.js`, and `voice.js` (the exact minified production bundles the site serves)
- Icons, social image, and the site font in `assets/`
- `assets/music/theme.mp3` and `assets/sfx/` (manifest, credits, and all 210 sound files)
- 257 country and region flags in `flags/`
- `mirror-manifest.json` — source URL, size, and SHA-256 for every mirrored site file
- `serve.mjs` — a small local web server that serves the mirror and passes backend traffic to the official server

All mirrored site files are byte-identical to the live site. `serve.mjs` adds no scripts, styles, or controls to the game page. It serves the same HTML, JavaScript, and CSS that <https://dirtillion.com/> serves.

## What is not here

The original TypeScript source, source maps, official server code, accounts, and replay data are not published by the site and are not in this copy. The three JavaScript files are the site's minified bundles, not unminified source. There is no local or community game server in this copy.

The game, art, and audio belong to their respective authors. Sound credits are in `assets/sfx/LICENSES.md`.

## Run locally

```sh
bun serve.mjs
```

This copy is tested with Bun. Node.js is not required.

Open <http://127.0.0.1:8080/>. Set `DIRTILLION_PORT` to use another port, for example `DIRTILLION_PORT=8090 bun serve.mjs`.

The local copy needs an internet connection. `serve.mjs` serves the mirrored files from this folder and passes these routes to `https://dirtillion.com`:

- WebSocket `/ws` and `/ws/<region>`
- `/room`
- `/api/*`
- `/replay/*`

It sets the upstream `Host`, `Origin`, and `Referer` headers to the official site, so the real server treats the traffic like traffic from <https://dirtillion.com/>. It does not send your browser's cookies to the official server.

Because the page is loaded from `http://127.0.0.1:8080/`, the browser keeps the login key and settings for this copy separate from the ones at <https://dirtillion.com/>. A new guest starts fresh on this address. Create an account or sign in to use the same account on both.

## Settings

- `DIRTILLION_PORT`: local website port. Default: `8080`.
- `DIRTILLION_HOST`: local bind address. Default: `127.0.0.1`.

## Limits

- Accounts, sign-in, password reset, chat, friends, guilds, trades, voice chat, shop payments, and replays all use the real official server, so they need internet access and follow that server's rules and availability.
- The local folder only serves files that exist in the mirror. Paths that are not part of the public site, such as `/servers` or project files, return 404 like they do on the live site.
- The game opens Xsolla in an iframe for shop payments, the same as the live site. Your browser must allow third-party frames from `secure.xsolla.com` for payments to work.
