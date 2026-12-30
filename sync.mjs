import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const ORIGIN = 'https://dirtillion.com';
const MANIFEST_FILE = path.join(ROOT, 'mirror-manifest.json');
const FETCH_TIMEOUT_MS = 60000;
const CONCURRENCY = 8;
const SFX_MANIFEST = 'assets/sfx/manifest.json';

// The page routes and the top-level files the live site serves.
export const CORE = [
  ['index.html', '/'],
  ['about/index.html', '/about'],
  ['manifest.webmanifest', '/manifest.webmanifest'],
  ['robots.txt', '/robots.txt'],
  ['style.css', '/style.css'],
  ['main.js', '/main.js'],
  ['spritework.js', '/spritework.js'],
];
const CORE_FILES = new Set(CORE.map(([file]) => file));
// Older game versions loaded voice.js. The live site dropped it in version 171, but it can return.
const OPTIONAL_FILES = new Set(['voice.js']);

export const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
};

// Words that a live Content-Type must contain for each file type.
const TYPE_HINTS = {
  '.js': ['javascript', 'ecmascript'],
  '.css': ['text/css'],
  '.json': ['json'],
  '.webmanifest': ['json'],
  '.svg': ['svg'],
  '.png': ['png'],
  '.jpg': ['jpeg'],
  '.ttf': ['font', 'ttf'],
  '.mp3': ['audio/', 'mpeg'],
  '.txt': ['text/plain', 'text/'],
  '.md': ['text/plain', 'text/'],
};

// Mirror files can only live at the fixed top-level paths or under assets/ and flags/.
// This keeps project files such as serve.mjs, sync.mjs, and .git private. The Pages
// build uses the same rule, so both always agree on which files are public site files.
export function isMirrorFile(file) {
  if (typeof file !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(file)) return false;
  if (file.includes('..') || file.includes('//') || file.endsWith('/')) return false;
  if (CORE_FILES.has(file) || OPTIONAL_FILES.has(file)) return true;
  if (!file.startsWith('assets/') && !file.startsWith('flags/')) return false;
  return path.posix.normalize(file) === file;
}

// A 200 response with an HTML error page or another wrong type must never replace a mirrored file.
function contentTypeMatches(file, contentType) {
  const type = (contentType || '').toLowerCase();
  const ext = path.extname(file).toLowerCase();
  if (ext === '.html') return type.includes('text/html');
  if (!type) return true;
  if (type.includes('text/html')) return false;
  const hints = TYPE_HINTS[ext];
  return !hints || hints.some((hint) => type.includes(hint));
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findVersion(text, name) {
  if (!text) return null;
  const match = text.match(new RegExp(`${escapeRegExp(name)}\\?v=([0-9A-Za-z]+)`));
  return match ? match[1] : null;
}

function manifestUrl(file, texts) {
  if (file === 'index.html') return '/';
  if (file === 'about/index.html') return '/about';
  const base = `/${file}`;
  if (file === 'style.css') {
    const version = findVersion(texts.index, 'style.css');
    return version ? `${base}?v=${version}` : base;
  }
  if (file === 'main.js') {
    const version = findVersion(texts.index, 'main.js');
    return version ? `${base}?v=${version}` : base;
  }
  if (file === 'spritework.js') {
    const version = findVersion(texts.main, 'spritework.js');
    return version ? `${base}?v=${version}` : base;
  }
  if (file === 'voice.js') {
    const version = findVersion(texts.main, 'voice.js');
    return version ? `${base}?v=${version}` : base;
  }
  return base;
}

function collectAssetRefs(text, add) {
  const re = /["'`(](\/(?:assets|flags)\/[A-Za-z0-9_./-]+)/g;
  let match;
  while ((match = re.exec(text))) {
    const file = match[1].slice(1);
    if (isMirrorFile(file)) add(file);
  }
}

function collectSfxNames(text, add) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  const walk = (value) => {
    if (typeof value === 'string') {
      if (/^[A-Za-z0-9_-]+\.mp3$/.test(value)) add(`assets/sfx/${value}`);
    } else if (Array.isArray(value)) {
      for (const item of value) walk(item);
    } else if (value && typeof value === 'object') {
      for (const item of Object.values(value)) walk(item);
    }
  };
  walk(data.events ?? data);
}

async function fetchPath(pathname) {
  const res = await fetch(`${ORIGIN}${pathname}`, {
    headers: { 'cache-control': 'no-cache', pragma: 'no-cache', accept: '*/*' },
    redirect: 'follow',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  let body = null;
  if (res.status === 200) body = Buffer.from(await res.arrayBuffer());
  return {
    status: res.status,
    body,
    contentType: (res.headers.get('content-type') || '').trim(),
  };
}

async function writeAtomic(filePath, data) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    await writeFile(tmp, data);
    await rename(tmp, filePath);
  } catch (error) {
    await unlink(tmp).catch(() => {});
    throw error;
  }
}

async function runPool(items, limit, worker) {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await worker(item);
    }
  });
  await Promise.all(runners);
}

function emptyReport(failed, checked = 0) {
  return { ok: false, checked, added: [], updated: [], removed: [], failed, manifestWritten: false };
}

// Fetch the live site and update the mirror files and mirror-manifest.json where they changed.
// With quick: true, check only the live home page and run a full sync only when it changed.
// Returns a report: { ok, checked, added, updated, removed, failed, manifestWritten }.
export async function syncMirror({ quick = false } = {}) {
  let oldManifest = { files: [], skipped: [] };
  try {
    oldManifest = JSON.parse(await readFile(MANIFEST_FILE, 'utf8'));
  } catch {
    // A missing or unreadable manifest is rebuilt from the live site.
  }
  const oldFiles = Array.isArray(oldManifest.files) ? oldManifest.files : [];
  const oldSkipped = Array.isArray(oldManifest.skipped) ? oldManifest.skipped : [];
  const oldEntries = new Map(oldFiles.filter((e) => e && typeof e.file === 'string').map((e) => [e.file, e]));
  const skipped = new Map(oldSkipped.filter((s) => s && typeof s.url === 'string').map((s) => [s.url, s]));
  const results = new Map();
  const failed = [];

  const load = async (file, pathname) => {
    try {
      results.set(file, await fetchPath(pathname));
    } catch (error) {
      results.set(file, { error: error?.message || String(error) });
    }
  };

  if (quick) {
    let home;
    try {
      home = await fetchPath('/');
    } catch (error) {
      home = { error: error?.message || String(error) };
    }
    if (home.error || home.status !== 200 || !home.body) {
      return emptyReport([{ file: 'index.html', error: home.error || `HTTP ${home.status}` }], 1);
    }
    let local = null;
    try {
      local = await readFile(path.join(ROOT, 'index.html'));
    } catch {
      // No local copy yet: run the full sync.
    }
    if (local && sha256(local) === sha256(home.body)) {
      return { ok: true, checked: 1, added: [], updated: [], removed: [], failed: [], manifestWritten: false };
    }
  }

  // 1. The home page gives the current ?v= URLs for the game scripts and stylesheet.
  //    Versioned URLs are immutable on the live server, so a deploy in the middle of a sync
  //    cannot mix old scripts with a new page.
  await load('index.html', '/');
  const home = results.get('index.html');
  if (!home || home.error || home.status !== 200 || !home.body) {
    const error = home?.error || `HTTP ${home?.status ?? 'error'}`;
    return emptyReport([{ file: 'index.html', error }], results.size);
  }
  const indexText = home.body.toString('utf8');
  const corePaths = new Map(CORE);
  const styleVersion = findVersion(indexText, 'style.css');
  const mainVersion = findVersion(indexText, 'main.js');
  if (styleVersion) corePaths.set('style.css', `/style.css?v=${styleVersion}`);
  if (mainVersion) corePaths.set('main.js', `/main.js?v=${mainVersion}`);

  // 2. The other core files and the sound manifest.
  const phaseOne = ['about/index.html', 'manifest.webmanifest', 'robots.txt', 'style.css', 'main.js'];
  await runPool([...phaseOne, SFX_MANIFEST], CONCURRENCY, (file) => {
    load(file, file === SFX_MANIFEST ? `/${SFX_MANIFEST}` : corePaths.get(file));
  });

  const texts = { index: indexText };
  if (results.get('style.css')?.body) texts.style = results.get('style.css').body.toString('utf8');
  if (results.get('main.js')?.body) texts.main = results.get('main.js').body.toString('utf8');

  // 3. The URLs for extra scripts such as voice.js are inside main.js. Only scripts that
  //    main.js asks for are fetched, so a script the live game dropped is removed below.
  const scriptPaths = new Map(CORE);
  const extraScripts = new Set();
  const spriteVersion = findVersion(texts.main, 'spritework.js');
  const voiceVersion = findVersion(texts.main, 'voice.js');
  if (spriteVersion) scriptPaths.set('spritework.js', `/spritework.js?v=${spriteVersion}`);
  if (voiceVersion) {
    scriptPaths.set('voice.js', `/voice.js?v=${voiceVersion}`);
    extraScripts.add('voice.js');
  }
  await runPool(['spritework.js', ...extraScripts], CONCURRENCY, (file) => load(file, scriptPaths.get(file)));
  if (results.get('spritework.js')?.body) texts.spritework = results.get('spritework.js').body.toString('utf8');
  if (results.get('voice.js')?.body) texts.voice = results.get('voice.js').body.toString('utf8');

  // A page that points at scripts or styles that are not live yet is a deploy in progress.
  // Stop before writing anything; the next sync tries again.
  const coreFailures = [];
  for (const file of [...CORE.map(([name]) => name), ...extraScripts]) {
    if (file === 'index.html') continue;
    const result = results.get(file);
    if (!result || result.error || result.status !== 200) {
      coreFailures.push({ file, error: result?.error || `HTTP ${result?.status ?? 'error'}` });
    }
  }
  if (coreFailures.length) return emptyReport(coreFailures, results.size);

  // 4. Build the full list: core files, saved files, skipped files (in case they are back),
  //    referenced assets, and every sound listed in the sound manifest.
  const wanted = new Map();
  for (const [file, pathname] of CORE) wanted.set(file, pathname);
  for (const file of extraScripts) wanted.set(file, scriptPaths.get(file));
  for (const entry of oldFiles) {
    const file = entry?.file;
    if (isMirrorFile(file) && !CORE_FILES.has(file) && !wanted.has(file)) wanted.set(file, `/${file}`);
  }
  for (const entry of skipped.values()) {
    if (typeof entry.url !== 'string' || !entry.url.startsWith('/')) continue;
    const file = entry.url.slice(1).split('?')[0];
    if (isMirrorFile(file) && !CORE_FILES.has(file) && !wanted.has(file)) wanted.set(file, `/${file}`);
  }
  for (const text of Object.values(texts)) {
    collectAssetRefs(text, (file) => {
      if (!wanted.has(file)) wanted.set(file, `/${file}`);
    });
  }
  if (!wanted.has(SFX_MANIFEST)) wanted.set(SFX_MANIFEST, `/${SFX_MANIFEST}`);
  const sfxResult = results.get(SFX_MANIFEST);
  if (sfxResult?.body) {
    collectSfxNames(sfxResult.body.toString('utf8'), (file) => {
      if (!wanted.has(file)) wanted.set(file, `/${file}`);
    });
  }

  const pending = [...wanted.keys()].filter((file) => !results.has(file));
  await runPool(pending, CONCURRENCY, (file) => load(file, wanted.get(file)));

  // 5. If the home page changed while the files were downloading, do not save a mixed version.
  let homeAgain;
  try {
    homeAgain = await fetchPath('/');
  } catch (error) {
    homeAgain = { error: error?.message || String(error) };
  }
  if (homeAgain.error || homeAgain.status !== 200 || !homeAgain.body || sha256(homeAgain.body) !== sha256(home.body)) {
    const error = homeAgain.error
      || (homeAgain.status !== 200 ? `HTTP ${homeAgain.status}` : 'the live home page changed during the sync');
    return emptyReport([{ file: 'index.html', error }], results.size + 1);
  }

  const newEntries = new Map();
  const added = [];
  const updated = [];
  const removed = [];

  for (const [file, result] of results) {
    if (!isMirrorFile(file)) continue;
    const old = oldEntries.get(file) || null;
    const filePath = path.join(ROOT, ...file.split('/'));

    if (result.error || (result.status !== 200 && result.status !== 404)) {
      const reason = result.error || `HTTP ${result.status}`;
      if (old || CORE_FILES.has(file)) {
        failed.push({ file, error: reason });
        if (old) newEntries.set(file, old);
      }
      continue;
    }

    if (result.status === 404) {
      if (CORE_FILES.has(file)) {
        // A core file should always exist. Keep the saved copy if the live site answers 404.
        failed.push({ file, error: 'HTTP 404' });
        if (old) newEntries.set(file, old);
        continue;
      }
      if (old) {
        try {
          await unlink(filePath);
          removed.push(file);
        } catch (error) {
          if (error?.code !== 'ENOENT') {
            failed.push({ file, error: error?.message || String(error) });
            newEntries.set(file, old);
            continue;
          }
          removed.push(file);
        }
        skipped.set(`/${file}`, { url: `/${file}`, status: 404 });
      }
      // A file that is not served by the live site stays out of the mirror. Skipped files are
      // checked again on the next sync, so a file that comes back is restored.
      continue;
    }

    if (!contentTypeMatches(file, result.contentType)) {
      if (old || CORE_FILES.has(file)) {
        failed.push({ file, error: `unexpected content-type: ${result.contentType || 'none'}` });
        if (old) newEntries.set(file, old);
      }
      continue;
    }

    const hash = sha256(result.body);
    let local = null;
    try {
      local = await readFile(filePath);
    } catch {
      // The file is new in the mirror.
    }
    const entry = {
      url: manifestUrl(file, texts),
      file,
      status: 200,
      bytes: result.body.length,
      sha256: hash,
      contentType: result.contentType || old?.contentType || MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    };
    if (!local || sha256(local) !== hash) {
      try {
        await writeAtomic(filePath, result.body);
        if (old || local) updated.push(file);
        else added.push(file);
      } catch (error) {
        failed.push({ file, error: error?.message || String(error) });
        if (old) newEntries.set(file, old);
        continue;
      }
    }
    newEntries.set(file, entry);
    skipped.delete(`/${file}`);
  }

  const order = [];
  const seen = new Set();
  for (const [file] of CORE) {
    if (newEntries.has(file)) {
      order.push(file);
      seen.add(file);
    }
  }
  for (const entry of oldFiles) {
    const file = entry?.file;
    if (newEntries.has(file) && !seen.has(file)) {
      order.push(file);
      seen.add(file);
    }
  }
  for (const file of [...newEntries.keys()].sort()) {
    if (!seen.has(file)) {
      order.push(file);
      seen.add(file);
    }
  }
  const files = order.map((file) => newEntries.get(file));
  const skippedList = [...skipped.values()];

  const isFlag = (entry) => entry.file.startsWith('flags/');
  const isSound = (entry) => entry.file.startsWith('assets/sfx/') && entry.file.endsWith('.mp3');
  const summary = {
    downloaded: files.length,
    totalBytes: files.reduce((total, entry) => total + (entry.bytes || 0), 0),
    core: files.filter((entry) => !isFlag(entry) && !isSound(entry)).length,
    sounds: files.filter(isSound).length,
    flags: files.filter(isFlag).length,
    flagsUnavailable: skippedList.filter((entry) => entry.url.startsWith('/flags/')).length,
  };

  const manifestChanged = added.length > 0
    || removed.length > 0
    || updated.length > 0
    || JSON.stringify(oldFiles) !== JSON.stringify(files)
    || JSON.stringify(oldSkipped) !== JSON.stringify(skippedList)
    || JSON.stringify(oldManifest.summary ?? null) !== JSON.stringify(summary)
    || oldManifest.source !== `${ORIGIN}/`;

  let manifestWritten = false;
  if (manifestChanged) {
    const manifest = {
      source: `${ORIGIN}/`,
      fetchedAt: new Date().toISOString(),
      files,
      skipped: skippedList,
      summary,
    };
    await writeAtomic(MANIFEST_FILE, `${JSON.stringify(manifest, null, 2)}\n`);
    manifestWritten = true;
  }

  return {
    ok: failed.length === 0,
    checked: results.size + 1,
    added,
    updated,
    removed,
    failed,
    manifestWritten,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const quick = process.argv.includes('--quick');
    const report = await syncMirror({ quick });
    console.log(`Checked ${report.checked} live files.`);
    const changes = [
      ...report.added.map((file) => `+ ${file}`),
      ...report.updated.map((file) => `~ ${file}`),
      ...report.removed.map((file) => `- ${file}`),
    ];
    if (changes.length) console.log(`Mirror changes:\n${changes.join('\n')}`);
    else console.log('Mirror is up to date.');
    console.log(`Manifest ${report.manifestWritten ? 'updated' : 'unchanged'}.`);
    if (report.failed.length) {
      console.error('Some files could not be refreshed:');
      for (const failure of report.failed) console.error(`  ${failure.file}: ${failure.error}`);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(`Sync failed: ${error?.message || error}`);
    process.exitCode = 1;
  }
}
