# Dirtillion website source mirror

A local copy of the publicly served browser files from <https://dirtillion.com/>, fetched on 2026-12-28. Local files also add a server selector and a proxy for custom servers.

## What is here

- `index.html`, `about/index.html`, `manifest.webmanifest`, `robots.txt`, and `style.css`
- `main.js`, `spritework.js`, and `voice.js` (the exact minified production bundles the site serves)
- Icons, social image, and the site font in `assets/`
- `assets/music/theme.mp3` and `assets/sfx/` (manifest, credits, and all 210 sound files)
- 257 country and region flags in `flags/`
- `mirror-manifest.json` — source URL, size, and SHA-256 for every mirrored site file
- `serve.mjs`, `servers.json`, and `local/` — local additions for running the copy and choosing a server

Query strings are omitted from local file names. All mirrored site files are otherwise unchanged. `serve.mjs` adds two local scripts to the game HTML when it serves the page; the saved `index.html` file is not changed.

## What is not here

This is the public client only. The original TypeScript source, source maps, server code, accounts, chat, voice service, multiplayer server, payments, and replay data are not published by the site and are not in this copy. The three JavaScript files are the site's minified bundles, not unminified source.

The game, art, and audio belong to their respective authors. Sound credits are in `assets/sfx/LICENSES.md`.

## Run locally

```sh
bun serve.mjs
```

This copy is tested with Bun. Node.js is not required.

Open <http://127.0.0.1:8080/>. Set `DIRTILLION_PORT` to use another port, for example `DIRTILLION_PORT=8090 bun serve.mjs`.

`serve.mjs` serves the mirrored files from this folder. It also passes the game's live server routes through to the selected server:

- WebSocket `/ws` and `/ws/<region>`
- `/room`
- `/api/*`
- `/replay/*`

The default server is `https://dirtillion.com`. The game needs internet access to reach that server. If the selected server is down or the computer is offline, the game stays on its loading screen. The loading screen has a **Change server** button for choosing another server.

## Custom servers

`servers.json` lists the servers in the picker. It starts with the official server:

```json
{
  "default": "official",
  "servers": [
    {
      "id": "official",
      "name": "Official Dirtillion",
      "url": "https://dirtillion.com"
    }
  ]
}
```

To add a custom server, add an entry to `servers.json`, restart `serve.mjs`, and open <http://127.0.0.1:8080/servers>:

```json
{
  "id": "my-server",
  "name": "My Server",
  "url": "http://127.0.0.1:9000"
}
```

You can also use the **Servers** button at the top left of the game. **Play on this server** sets the choice for this local copy and opens the game.

Server rules:

- `id`: 1-32 lowercase letters, digits, `_` or `-`. Each id must be unique.
- `name`: 1-60 characters, shown in the picker.
- `url`: an `http://` or `https://` address. Do not add a query string or hash. A path prefix, such as `https://example.com/dirtillion`, is allowed.
- `default`: the id of the server used before a choice is saved. It must exist in `servers`.
- A custom server must speak Dirtillion's server protocol: WebSocket `/ws` and `/ws/<region>`, plus `/room`, `/api/*` and `/replay/*`. The server software is not included.
- For `https://` servers, the TLS certificate must be trusted by Bun. Plain `http://` works for local servers.

Login tokens are stored separately for each server id. A game page keeps using the server that loaded it, even if another tab changes the selection. A custom server cannot read the token from another server. The token name in the client stays `dt.token`.

Advanced settings:

- `DIRTILLION_SERVERS`: path to another server list file. Default: `servers.json`.
- `DIRTILLION_DEFAULT_SERVER`: id to use when no server cookie is set. This overrides `default` in the file.
- `DIRTILLION_PORT`: local port. Default: `8080`.
