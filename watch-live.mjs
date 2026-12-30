// Watches the live Dirtillion home page while this job runs. When the live page differs
// from the mirror in the repository, it starts the Pages workflow to refresh and deploy
// the mirror. At the start it queues the next watch run, so updates keep getting picked
// up even when GitHub's own timer does not run.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.WATCH_REPO_DIR || SCRIPT_DIR;
const LIVE_URL = process.env.WATCH_LIVE_URL || 'https://dirtillion.com/';
const API_URL = (process.env.WATCH_API_URL || 'https://api.github.com').replace(/\/+$/, '');
const REPOSITORY = process.env.GITHUB_REPOSITORY || '';
const TOKEN = process.env.GH_TOKEN || '';
const BRANCH = process.env.WATCH_BRANCH || 'main';
const REMOTE = process.env.WATCH_REMOTE || 'origin';
const REFRESH_WORKFLOW = process.env.WATCH_REFRESH_WORKFLOW || 'pages.yml';
const SELF_WORKFLOW = process.env.WATCH_SELF_WORKFLOW || 'watch.yml';

function num(value, fallback, min, max) {
  // Workflow inputs arrive as empty strings when the workflow starts from a push.
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

// The job stops at 355 minutes. A watch run of at most 320 minutes leaves time for a
// last refresh and for the next watch run to start well before that limit.
const MAX_MINUTES = 320;
const minutes = num(process.env.WATCH_MINUTES, MAX_MINUTES, 0, MAX_MINUTES);
const pollSeconds = num(process.env.WATCH_POLL_SECONDS, 120, 1, 900);
const renew = String(process.env.WATCH_RENEW ?? 'true').trim().toLowerCase() !== 'false';
const startupCheck = String(process.env.WATCH_STARTUP_CHECK ?? 'true').trim().toLowerCase() !== 'false';
const markerWaitSeconds = num(process.env.WATCH_MARKER_WAIT_SECONDS, 240, 1, 1200);
const markerPollSeconds = num(process.env.WATCH_MARKER_POLL_SECONDS, 10, 0.1, 120);
const maxAttempts = Math.round(num(process.env.WATCH_MAX_ATTEMPTS, 3, 1, 10));
const renewAttempts = Math.round(num(process.env.WATCH_RENEW_ATTEMPTS, 5, 1, 20));
const renewRetrySeconds = num(process.env.WATCH_RENEW_RETRY_SECONDS, 15, 0, 300);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
const log = (...parts) => console.log(`[watch ${new Date().toISOString().slice(11, 19)}Z]`, ...parts);
const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');
const short = (hash) => (hash ? hash.slice(0, 10) : 'none');

function git(args, options = {}) {
  return execFileSync('git', args, {
    cwd: ROOT,
    maxBuffer: 64 * 1024 * 1024,
    timeout: 120000,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  });
}

let cachedTip = null;
let cachedOrigin = null;

// Reads index.html and .pages-deployed from the newest commit on the branch in origin.
function readOrigin() {
  const line = git(['ls-remote', REMOTE, `refs/heads/${BRANCH}`], { encoding: 'utf8' }).trim();
  const tip = line.split(/\s+/)[0];
  if (!tip) throw new Error(`no refs/heads/${BRANCH} on ${REMOTE}`);
  if (!cachedOrigin || cachedTip !== tip) {
    git(['fetch', '--quiet', '--no-tags', REMOTE, `+refs/heads/${BRANCH}:refs/remotes/${REMOTE}/${BRANCH}`]);
    const show = (file) => {
      try {
        return git(['show', `${tip}:${file}`]);
      } catch {
        return null;
      }
    };
    const index = show('index.html');
    const marker = show('.pages-deployed');
    const version = index ? index.toString('utf8').match(/main\.js\?v=([0-9A-Za-z]+)/)?.[1] || null : null;
    cachedOrigin = {
      tip,
      indexHash: index ? sha256(index) : null,
      version,
      marker: marker ? marker.toString('utf8').trim() || null : null,
    };
    cachedTip = tip;
  }
  return cachedOrigin;
}

async function readLive() {
  try {
    // Use the same Accept header as sync.mjs. The live site sends a different page to
    // browsers (Accept: text/html) than to plain fetches, and the mirror holds the plain
    // page that sync.mjs saves.
    const res = await fetch(LIVE_URL, {
      headers: { 'cache-control': 'no-cache', pragma: 'no-cache', accept: '*/*' },
      redirect: 'follow',
      signal: AbortSignal.timeout(30000),
    });
    const type = (res.headers.get('content-type') || '').toLowerCase();
    if (res.status !== 200) {
      log(`live site answered HTTP ${res.status}; will retry`);
      return null;
    }
    if (!type.includes('text/html')) {
      log(`live site answered ${type || 'no content type'}; will retry`);
      return null;
    }
    const body = Buffer.from(await res.arrayBuffer());
    const version = body.toString('utf8').match(/main\.js\?v=([0-9A-Za-z]+)/)?.[1] || null;
    if (!version) {
      log('live page does not look like the game page; will retry');
      return null;
    }
    return { hash: sha256(body), version };
  } catch (error) {
    log(`live site check failed (${error?.message || error}); will retry`);
    return null;
  }
}

// Starts a workflow in this repository through the GitHub API.
async function dispatch(workflow, inputs) {
  if (!REPOSITORY || !TOKEN) {
    throw new Error('GITHUB_REPOSITORY and GH_TOKEN are needed to start workflows');
  }
  const payload = { ref: BRANCH };
  if (inputs) {
    payload.inputs = Object.fromEntries(Object.entries(inputs).map(([key, value]) => [key, String(value)]));
  }
  const res = await fetch(`${API_URL}/repos/${REPOSITORY}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000),
  });
  if (res.status === 204 || res.status === 200) return;
  const detail = (await res.text().catch(() => '')).slice(0, 200);
  throw new Error(`could not start ${workflow}: HTTP ${res.status}${detail ? ` ${detail}` : ''}`);
}

// Starts the refresh workflow and waits for a good deploy. A run is done when
// .pages-deployed changes, because the Pages workflow writes that file only after a
// successful deploy. Returns true when the marker changed.
async function refresh(markerBefore) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let started = false;
    try {
      await dispatch(REFRESH_WORKFLOW, null);
      started = true;
    } catch (error) {
      log(`could not start ${REFRESH_WORKFLOW}: ${error?.message || error}`);
    }
    if (!started) {
      await sleep(5000);
      continue;
    }
    const waitUntil = Date.now() + markerWaitSeconds * 1000;
    while (Date.now() < waitUntil) {
      await sleep(markerPollSeconds * 1000);
      try {
        const origin = readOrigin();
        if (origin.marker && origin.marker !== markerBefore) {
          log(`new Pages site is deployed (fingerprint ${short(origin.marker)}, mirror ${short(origin.indexHash)})`);
          return true;
        }
      } catch (error) {
        log(`could not read the repository: ${error?.message || error}`);
      }
    }
    log(`no new Pages site yet (attempt ${attempt}/${maxAttempts})`);
  }
  return false;
}

// Queues the next watch run. The workflow's concurrency group makes the new run wait
// until this run finishes, so there is no gap and no overlap. Because this runs at the
// start of a watch run, a waiting successor exists even if this run is canceled or
// stopped early.
async function renewRun() {
  // Never renew with a run shorter than a minute or a poll shorter than a minute. A
  // chain of tiny runs or very fast polls would put a steady load on the live site.
  const inputs = {
    minutes: String(Math.min(MAX_MINUTES, Math.max(1, minutes))),
    poll_seconds: String(Math.max(60, pollSeconds)),
    renew: 'true',
  };
  for (let attempt = 1; attempt <= renewAttempts; attempt++) {
    try {
      await dispatch(SELF_WORKFLOW, inputs);
      log(`started the next watch run (${SELF_WORKFLOW})`);
      return true;
    } catch (error) {
      log(`renew attempt ${attempt}/${renewAttempts} failed: ${error?.message || error}`);
      if (attempt < renewAttempts) await sleep(renewRetrySeconds * 1000);
    }
  }
  return false;
}

// Starts one Pages run when the mirror already matches the live page. That run compares
// the built site with .pages-deployed: it deploys again if an earlier deploy failed, and
// deploys nothing when the copy is current.
async function healthCheck() {
  let origin;
  let live;
  try {
    origin = readOrigin();
    live = await readLive();
  } catch (error) {
    log(`could not read the state for the deploy health check: ${error?.message || error}`);
    return false;
  }
  if (!live || !origin.indexHash || live.hash !== origin.indexHash) return false;
  try {
    await dispatch(REFRESH_WORKFLOW, null);
    log(`started ${REFRESH_WORKFLOW} to check that the deployed site is current`);
    return true;
  } catch (error) {
    log(`could not start the deploy health check: ${error?.message || error}`);
    return false;
  }
}

async function main() {
  const deadline = Date.now() + minutes * 60 * 1000;
  log(`watching ${LIVE_URL} for ${minutes} min (poll ${pollSeconds}s, renew ${renew})`);
  try {
    const origin = readOrigin();
    log(`mirror home page ${short(origin.indexHash)} (${origin.version ? `v${origin.version}` : 'no version'}, ${origin.tip.slice(0, 7)}); deployed fingerprint ${short(origin.marker)}`);
  } catch (error) {
    log(`could not read the repository at start: ${error?.message || error}`);
  }

  // Queue the next watch run now, not at the end of this run, so a waiting successor
  // exists even if this run is canceled or stopped. If starting it fails, try again
  // before this run ends.
  let successor = false;
  if (renew) {
    successor = await renewRun();
    if (!successor) log('could not start the next watch run yet; will try again before this run ends');
  }
  if (startupCheck) await healthCheck();

  // When set, a changed live page has not reached the deployed Pages site yet. The
  // marker from before the change stays the test for success until a deploy lands.
  let pending = null;

  while (Date.now() < deadline) {
    try {
      const origin = readOrigin();
      const hadPending = Boolean(pending);
      if (!pending) {
        const live = await readLive();
        if (live && origin.indexHash && live.hash !== origin.indexHash) {
          const liveVer = live.version ? ` v${live.version}` : '';
          const mirrorVer = origin.version ? ` v${origin.version}` : '';
          log(`live site changed (live ${short(live.hash)}${liveVer}, mirror ${short(origin.indexHash)}${mirrorVer}); starting ${REFRESH_WORKFLOW}`);
          pending = { markerBefore: origin.marker, indexHashBefore: origin.indexHash };
        } else if (live && !origin.indexHash) {
          log('the repository has no index.html on the branch; will retry');
        } else if (live) {
          const ver = live.version ? `, v${live.version}` : '';
          log(`live home page matches the mirror (${short(live.hash)}${ver})`);
        }
      }
      if (pending) {
        if (origin.marker && origin.marker !== pending.markerBefore) {
          log(`new Pages site is deployed (fingerprint ${short(origin.marker)}, mirror ${short(origin.indexHash)})`);
          pending = null;
        } else {
          if (hadPending) log(`waiting for ${REFRESH_WORKFLOW} to deploy the new site`);
          if (await refresh(pending.markerBefore)) {
            pending = null;
          } else {
            // If the mirror did not change and the live page now matches it, the earlier
            // difference was a one-time response and there is nothing to deploy.
            const liveNow = await readLive();
            const now = readOrigin();
            if (now.indexHash === pending.indexHashBefore && liveNow && liveNow.hash === now.indexHash) {
              log('live home page matches the mirror again; nothing to deploy');
              pending = null;
            }
          }
        }
      }
    } catch (error) {
      log(`watch step failed: ${error?.message || error}`);
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await sleep(Math.min(pollSeconds * 1000, remaining));
  }

  if (!renew) {
    log('watch finished; renew is off');
  } else if (successor) {
    log(`watch finished; the next watch run is waiting (${SELF_WORKFLOW})`);
  } else if (!(await renewRun())) {
    log('could not start the next watch run');
    process.exitCode = 1;
  }
}

await main();
