# Dirtillion website source mirror

A local copy of the publicly served browser files from <https://dirtillion.com/>, fetched on 2026-12-29. Local files add a proxy for the official servers, an optional server selector, and a bundled community server for offline or custom play.

## What is here

- `index.html`, `about/index.html`, `manifest.webmanifest`, `robots.txt`, and `style.css`
- `main.js`, `spritework.js`, and `voice.js` (the exact minified production bundles the site serves)
- Icons, social image, and the site font in `assets/`
- `assets/music/theme.mp3` and `assets/sfx/` (manifest, credits, and all 210 sound files)
- 257 country and region flags in `flags/`
- `mirror-manifest.json` — source URL, size, and SHA-256 for every mirrored site file
- `serve.mjs`, `servers.json`, and `local/` — local additions for running the copy and choosing a server
- `custom-server/server.mjs` and `custom-server/game-data.mjs` — a standalone community game server with no dependencies, and its pack, item, and price data from the game client
- `render.yaml` — Render Blueprint for putting the community server online

Query strings are omitted from local file names. All mirrored site files are otherwise unchanged. `serve.mjs` adds local scripts and one CSS rule to the game HTML when it serves the page; the saved `index.html` file is not changed. With one configured server, the injected page has no visible local controls and matches the live site.

## What is not here

The original TypeScript source, source maps, official server code, accounts, chat history, voice service, payments, and replay data are not published by the site and are not in this copy. The three JavaScript files are the site's minified bundles, not unminified source. The default copy uses the live official Dirtillion server. The community server in `custom-server/` is optional and separate. It is not the official Dirtillion server.

The game, art, and audio belong to their respective authors. Sound credits are in `assets/sfx/LICENSES.md`.

## Run locally

```sh
bun serve.mjs
```

This copy is tested with Bun. Node.js is not required.

Open <http://127.0.0.1:8080/>. Set `DIRTILLION_PORT` to use another port, for example `DIRTILLION_PORT=8090 bun serve.mjs`.

`serve.mjs` serves the mirrored files from this folder. By default, `servers.json` uses only the official Dirtillion server at `https://dirtillion.com`. The local copy passes the game's server routes through to it: WebSocket `/ws` and `/ws/<region>`, `/room`, `/api/*`, and `/replay/*`. The game page matches the live site, with no local server controls.

The official server needs an internet connection. The **Servers** page at <http://127.0.0.1:8080/servers> is always available.

`serve.mjs` can also start the bundled community server when a server entry has `"autostart": true` and a local `http://` URL. It restarts the community server if it stops unexpectedly, and stops it cleanly (with a final save) when `serve.mjs` stops. With two or more configured servers, a **Servers** button and a **Change server** link appear.

## Community server

`custom-server/server.mjs` is an optional standalone server. It serves the game files and one shared world, so any player can open its URL in a browser and play. The default `servers.json` does not use it. To use it on your computer, add the community entry from [Custom servers](#custom-servers) to `servers.json`. It needs Node.js 18 or later, or Bun. It has no npm dependencies.

What it does:

- Shared terrain and digging for all connected players
- Player movement, names, player tags, and global chat
- Guest profiles saved to disk, including position, items, dirt, worn clothes, active pets, home preferences, friends, and name-change time
- Packs: all 228 standard tools, clothes, and pets, with the game's odds, luck, prices, discounts, and scrap values
- Equipping tools and clothes, selecting pets in the inventory, and scrapping spare items for dirt or toward a pack
- Profile panel: dirt broken, time played, items found, join date, ranks, and name change
- Leaderboards: dirt broken, time played, countries, and guilds (guild list is empty because guilds are not available)
- Achievements panel: shows every achievement and its goal. Progress and unlocks are not tracked, so it lists 0 earned.
- Friends: send, accept, remove, and cancel requests, with online status and saved relationships
- Preferences: hide teleport requests and hide trade requests are saved
- Teleporting from the map, plus chat commands for help, rules, friends, private messages, teleport requests, and prefs
- Three saved outfit layouts in the bag: save the current tool, clothes, and pets, then restore them later
- Content Creator panel: shows the application form instead of hanging, and explains that applications are closed
- Player cards for yourself and other players; searching names in chat commands
- Boomerang throws with the rock and boomerang pick, movement digging with ghost or dash-break boots, and ground pounds with pound boots persist and give dirt
- Hiding buttons and dialogs that the client marks as hidden (the live stylesheet otherwise overrides some of them)
- Online player count and world dirt left

What it does not do:

- No accounts. Profiles are guests on this computer. Sign-in, sign-up, password reset, and e-mail forms show a message instead of changing the profile.
- No guilds, trading, voice chat, events, pet summoning, replays, chess, Shop purchases, or Content Creator applications. These controls either show a message or are disabled by the guest profile state.
- No tool levels, auto-scrap, or set bonuses. Each normal hit breaks one block and gives 1 dirt. Multi-block tool shapes, extra yield, crit, echo, set bonuses, most special tool powers, pet digging, and pet bag size are not applied.
- Pets can be selected in the inventory. Active pets add their luck to pack odds, but they do not appear or dig in the world.
- Achievements are not tracked.
- Chat is Global only. Typing in the Guild or Friends tab shows a message; those channels are not separate here.
- Guild names and guild levels do not exist, so the guild leaderboard is empty.
- World and guest profiles are saved to disk while the server runs: at most about once every 2 seconds while changes continue, and once more on a normal stop. A crash, forced kill, or power loss can lose the last few seconds of changes.
- Saved data lives in `data/` by default, or in `DATA_DIR`. On Render without a persistent disk, this folder is temporary: sleeping, restarts, and deploys clear the saved world and guest profiles.
- If saved files cannot be read, the server logs an error and turns saving off so it does not overwrite them. If a save fails, it logs the error and tries again after the save delay.
- Run one server instance per data folder. Two servers on the same folder can overwrite each other's saves. On Render, a persistent disk can attach to only one instance.
- No chat moderation

### Test it on your computer

```sh
bun custom-server/server.mjs
```

Open <http://127.0.0.1:9000/>. The community server reads:

- `PORT` (default `9000`) and `HOST` (default `0.0.0.0`)
- `DATA_DIR` (default `data/` in the project folder): folder for `world.json` and `profiles.json`
- `SAVE_DELAY_MS` (default `2000`): wait time in milliseconds before a save after a change

Health check: <http://127.0.0.1:9000/healthz>. With Node.js, run `node custom-server/server.mjs` instead.

The server creates `DATA_DIR` and saves the shared world (`world.json`) and guest profiles (`profiles.json`) there. Stop and start the server to keep them. Delete the folder contents, or set `DATA_DIR` to another folder, to start with fresh data. The default `data/` folder is ignored by git. If the folder cannot be created or the saved files cannot be read, the server still runs, but it logs an error and turns saving off. If a save fails, it logs the error and tries again.

When run by `serve.mjs`, the child server gets HOST `127.0.0.1` and a random shutdown token in `DIRTILLION_CONTROL_TOKEN`. The token protects `/__shutdown` so only the parent process can ask it to save and stop. Do not set that variable yourself.

### Put it online with Render (free plan)

1. In [Render](https://dashboard.render.com), sign in with GitHub. Allow Render to read the private repo `racerj1981-hue/dirtillion-local` (install the Render GitHub App for this repo).
2. Click **New > Blueprint**, connect the repo `racerj1981-hue/dirtillion-local`, and use branch `main` and the default Blueprint path (`render.yaml`). Or use this shortcut: [Deploy to Render](https://render.com/deploy?repo=https://github.com/racerj1981-hue/dirtillion-local).
3. Check the service on the review page, then click **Deploy Blueprint**. Render runs `node custom-server/server.mjs` and checks `/healthz`.
4. When the deploy finishes, copy the service URL, for example `https://dirtillion-racerj.onrender.com`. Open it to test. If Render says the name is taken, change `name:` in `render.yaml` to another name, push, and deploy again.
5. Share the URL. Everyone can open it in a browser and play together. No local copy is needed.

To make your local copy use this hosted server instead of the official one, edit `servers.json` and set the community URL to your Render URL:

```json
{
  "default": "community",
  "servers": [
    {
      "id": "community",
      "name": "Community Server",
      "url": "https://dirtillion-racerj.onrender.com"
    }
  ]
}
```

Replace `https://dirtillion-racerj.onrender.com` with your real Render URL, and restart `serve.mjs`. Each push to `main` deploys again. If you want both the local community server and the online server in the picker, add both entries and keep `"autostart": true` on the local one. With more than one entry, the **Servers** button appears again.

Render free plan notes:

- A free web service sleeps after 15 minutes with no HTTP requests or WebSocket messages. The next visitor waits about one minute while it starts. Render shows a loading page during this time.
- The game sends a WebSocket message every 15 seconds while a player has it open in a visible browser tab. Render counts these messages as traffic, so the server stays awake while at least one player has the game open. It sleeps about 15 minutes after the last player leaves.
- Free services share 750 instance hours each month in a Render workspace. A free service that stays awake all month uses most of these hours. Render can also restart free services at any time. For guaranteed always-on hosting, change `plan: free` in `render.yaml` to `plan: starter` (about $7 per month).
- Without a persistent disk, sleeping, restarts, and deploys clear the saved world and guest profiles, because the default `data/` folder is temporary on the free plan.

### Keep the world and guest profiles on Render (persistent disk)

Render persistent disks need a paid instance type (Starter or higher) and cost $0.25 per GB each month. The free plan cannot attach a disk.

1. Change the service to a paid instance type: change `plan: free` to `plan: starter` in `render.yaml`, push, and deploy. Or change the instance type in the Render Dashboard.
2. Add a persistent disk to the service in the Render Dashboard: name `dirtillion-data`, mount path `/var/data`, size `1` GB.
3. Add an environment variable `DATA_DIR` with value `/var/data`.
4. Deploy again.

Or use this Blueprint:

```yaml
services:
  - type: web
    name: dirtillion-racerj
    runtime: node
    plan: starter
    buildCommand: echo "No dependencies to install"
    startCommand: node custom-server/server.mjs
    healthCheckPath: /healthz
    disk:
      name: dirtillion-data
      mountPath: /var/data
      sizeGB: 1
    envVars:
      - key: DATA_DIR
        value: /var/data
```

The server writes `world.json` and `profiles.json` under `/var/data`. Render keeps this disk across restarts and deploys. If the disk is missing, cannot be written, or its saved files cannot be read, the server logs an error and runs without saving. To start with a fresh world, delete the files in the disk folder (or remove the disk).

## Custom servers

The default `servers.json` uses only the official Dirtillion server:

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

To use the bundled community server on this computer, add its entry to the `servers` array:

```json
{
  "id": "community",
  "name": "Community Server",
  "url": "http://127.0.0.1:9000",
  "autostart": true
}
```

Restart `serve.mjs`, then open <http://127.0.0.1:8080/servers> and click **Play on this server**. You can also set `"default": "community"` in `servers.json` before restarting.

To add another custom server, add an entry to `servers.json`, restart `serve.mjs`, and open <http://127.0.0.1:8080/servers>:

```json
{
  "id": "my-server",
  "name": "My Server",
  "url": "http://127.0.0.1:9001"
}
```

With two or more servers, a **Servers** button appears at the top left and a **Change server** link appears on the loading screen. **Play on this server** sets the choice for this local copy and opens the game.

Server rules:

- `id`: 1-32 lowercase letters, digits, `_` or `-`. Each id must be unique.
- `name`: 1-60 characters, shown in the picker.
- `url`: an `http://` or `https://` address. Do not add a query string or hash. A path prefix, such as `https://example.com/dirtillion`, is allowed.
- `default`: the id of the server used before a choice is saved. It must exist in `servers`.
- `autostart`: optional. When `true` and `url` is a local `http://` address (`127.0.0.1`, `localhost`, or `::1`) with no path, `serve.mjs` starts `custom-server/server.mjs` on that port with `HOST=127.0.0.1` and waits for `/healthz`. Other entries are ignored with a warning. The child is stopped when `serve.mjs` exits. If a community server already answers `/healthz` on that port, it is reused and not stopped by this process.
- A custom server must speak Dirtillion's server protocol: WebSocket `/ws` and `/ws/<region>`, plus `/room`, `/api/*` and `/replay/*`. `custom-server/server.mjs` does this.
- For `https://` servers, the TLS certificate must be trusted by your runtime. Plain `http://` works for local servers.
- The official server is included by default. Remove it if you want to use only custom servers.

Login tokens are stored separately for each server id. A game page keeps using the server that loaded it, even if another tab changes the selection. A custom server cannot read the token from another server. The token name in the client stays `dt.token`.

Advanced settings:

- `DIRTILLION_SERVERS`: path to another server list file. Default: `servers.json`.
- `DIRTILLION_DEFAULT_SERVER`: id to use when no server cookie is set. This overrides `default` in the file.
- `DIRTILLION_PORT`: local website port. Default: `8080`. The bundled community server port comes from its URL in `servers.json` (default `9000` when added with `autostart`).
