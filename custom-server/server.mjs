import { createServer } from 'node:http';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLOTH_SLOTS,
  ITEM_SCRAP_RARITY,
  PACK_POOLS,
  PACK_TIER_COUNT,
  packCost,
  packDiscount,
  packLuck,
  rollPackItem,
  scrapValue,
  tierFromLife,
} from './game-data.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 9000);
const HOST = process.env.HOST || '0.0.0.0';

const LN = 31250;
const WORLD_W = 1_000_000;
const WORLD_H = 1_000_024;
const SURFACE_Y = 24;
const CHUNK = 32;
const CHUNKS_X = Math.ceil(WORLD_W / CHUNK);
const CHUNKS_Y = Math.ceil(WORLD_H / CHUNK);
const SPAWN_X = 500_000 * CHUNK;
const SPAWN_Y = SURFACE_Y * CHUNK;
const MAX_MESSAGE = 256 * 1024;
const MAX_VIEW_CHUNKS = 1024;
const VIEW_BATCH_CHUNKS = 256;
const REACH_CELLS = 256;
const MAX_HITS_PER_SECOND = 40;
const MAX_CHAT = 200;
const MAX_PROFILES = 5000;
const WORLD_DIRT_TOTAL = 1_000_000_000_000;
const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || 'data');
const WORLD_FILE = path.join(DATA_DIR, 'world.json');
const PROFILES_FILE = path.join(DATA_DIR, 'profiles.json');
const SAVE_DELAY_MS = Math.max(50, Number(process.env.SAVE_DELAY_MS) || 2000);
const STORE_VERSION = 1;
const MAX_PROFILE_ID = 2_000_000_000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};
const ROOT_FILES = new Set([
  '/index.html', '/style.css', '/main.js', '/spritework.js', '/voice.js',
  '/manifest.webmanifest', '/robots.txt',
]);

// ----- shared world ---------------------------------------------------------

const BASE_MIDDLE = Buffer.alloc(128, 0xff);
const BASE_TOP = Buffer.alloc(128, 0);
const BASE_BOTTOM = Buffer.alloc(128, 0xff);
for (let row = SURFACE_Y; row < CHUNK; row++) {
  for (let col = 0; col < CHUNK; col++) {
    const index = row * CHUNK + col;
    BASE_TOP[index >> 3] |= 1 << (index & 7);
    BASE_BOTTOM[index >> 3] &= ~(1 << (index & 7));
  }
}
const modifiedChunks = new Map();

function inWorld(x, y) {
  return x >= 0 && y >= 0 && x < WORLD_W && y < WORLD_H;
}

function baseChunk(cy) {
  if (cy === 0) return BASE_TOP;
  if (cy === CHUNKS_Y - 1) return BASE_BOTTOM;
  return BASE_MIDDLE;
}

function isDirt(x, y) {
  if (!inWorld(x, y) || y < SURFACE_Y) return false;
  const cx = Math.floor(x / CHUNK);
  const cy = Math.floor(y / CHUNK);
  const bits = modifiedChunks.get(cy * LN + cx) || baseChunk(cy);
  const index = (y - cy * CHUNK) * CHUNK + (x - cx * CHUNK);
  return (bits[index >> 3] & (1 << (index & 7))) !== 0;
}

function setDirt(x, y, value) {
  const cx = Math.floor(x / CHUNK);
  const cy = Math.floor(y / CHUNK);
  const key = cy * LN + cx;
  const index = (y - cy * CHUNK) * CHUNK + (x - cx * CHUNK);
  const byte = index >> 3;
  const mask = 1 << (index & 7);
  const before = ((modifiedChunks.get(key) || baseChunk(cy))[byte] & mask) !== 0;
  if (before === Boolean(value)) return;
  let bits = modifiedChunks.get(key);
  if (!bits) {
    bits = Buffer.from(baseChunk(cy));
    modifiedChunks.set(key, bits);
  }
  if (value) bits[byte] |= mask;
  else bits[byte] &= ~mask;
  markWorldDirty();
}

function chunkBits(cx, cy) {
  return modifiedChunks.get(cy * LN + cx) || baseChunk(cy);
}

// ----- game data ------------------------------------------------------------
// Pack pools, odds, costs, item slots, and scrap values come from game-data.mjs.

const PACK_TYPES = new Set(['tool', 'cloth', 'pet']);
const MAX_ACTIVE_PETS = 24; // Same cap as the client.
const NAME_A = ['Happy', 'Cheesy', 'Fuzzy', 'Zesty', 'Sunny', 'Lucky', 'Silly', 'Brave', 'Calm', 'Swift', 'Jolly', 'Bright'];
const NAME_B = ['Crab', 'Beetle', 'Otter', 'Panda', 'Fox', 'Frog', 'Koala', 'Tiger', 'Wolf', 'Mole', 'Toad', 'Moth'];

const profiles = new Map();
const players = new Map();
const sockets = new Set();
let nextId = 10000;

// ----- saved data -----------------------------------------------------------

let storeReady = false;
let worldDirty = false;
let profilesDirty = false;
let saveTimer = null;
let saveRunning = false;
let savePromise = null;
let shuttingDown = false;

function markWorldDirty() {
  worldDirty = true;
  scheduleSave();
}

function markProfilesDirty() {
  profilesDirty = true;
  scheduleSave();
}

function scheduleSave() {
  if (!storeReady || shuttingDown || saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void startSave();
  }, SAVE_DELAY_MS);
  if (saveTimer.unref) saveTimer.unref();
}

async function writeJsonAtomic(file, value) {
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(value), { encoding: 'utf8', mode: 0o600 });
  await rename(temp, file);
}

async function saveOnce() {
  const saveWorld = worldDirty;
  const saveProfiles = profilesDirty;
  worldDirty = false;
  profilesDirty = false;
  if (!saveWorld && !saveProfiles) return true;
  try {
    if (saveWorld) {
      const chunks = [...modifiedChunks].map(([key, bits]) => [key, bits.toString('base64')]);
      await writeJsonAtomic(WORLD_FILE, { version: STORE_VERSION, chunks });
    }
    if (saveProfiles) {
      await writeJsonAtomic(PROFILES_FILE, {
        version: STORE_VERSION,
        nextId,
        profiles: [...profiles.values()],
      });
    }
    return true;
  } catch (error) {
    console.error(`[store] save failed: ${error.message}`);
    if (saveWorld) worldDirty = true;
    if (saveProfiles) profilesDirty = true;
    return false;
  }
}

function startSave() {
  if (!storeReady) return Promise.resolve(true);
  if (saveRunning) return savePromise;
  saveRunning = true;
  const run = (async () => {
    const success = await saveOnce();
    saveRunning = false;
    savePromise = null;
    // Changes that arrive during a save wait for the next save delay instead
    // of starting another full write immediately.
    if ((worldDirty || profilesDirty) && !saveTimer) scheduleSave();
    return success;
  })();
  savePromise = run;
  return run;
}

// On shutdown, save until no changes remain. This waits for a save that is
// already running and saves any changes that arrived during it.
async function flushAllNow() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  while (storeReady && (saveRunning || worldDirty || profilesDirty)) {
    if (saveRunning) {
      await savePromise;
      continue;
    }
    const success = await startSave();
    if (!success) break;
  }
}

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function sanitizeProfile(raw) {
  if (!plainObject(raw)) return null;
  const token = typeof raw.token === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(raw.token) ? raw.token : '';
  const id = Number.isSafeInteger(raw.id) && raw.id >= 10000 && raw.id <= MAX_PROFILE_ID ? raw.id : 0;
  if (!token || !id) return null;

  const items = {};
  if (plainObject(raw.items)) {
    for (const [itemId, count] of Object.entries(raw.items)) {
      if (Object.hasOwn(ITEM_SCRAP_RARITY, itemId) && Number.isSafeInteger(count) && count > 0) items[itemId] = count;
    }
  }
  const tool = typeof raw.tool === 'string' && raw.tool.startsWith('t_') && items[raw.tool] > 0 ? raw.tool : null;
  const worn = {};
  if (plainObject(raw.worn)) {
    for (const [slot, itemId] of Object.entries(raw.worn)) {
      if (typeof itemId === 'string' && CLOTH_SLOTS[itemId] === slot && items[itemId] > 0) worn[slot] = itemId;
    }
  }
  const active = [];
  if (Array.isArray(raw.active)) {
    for (const itemId of raw.active) {
      if (typeof itemId === 'string' && itemId.startsWith('p_') && items[itemId] > 0 && !active.includes(itemId) && active.length < MAX_ACTIVE_PETS) active.push(itemId);
    }
  }
  const dug = {};
  if (plainObject(raw.dug)) {
    for (const [itemId, value] of Object.entries(raw.dug)) {
      if (Object.hasOwn(ITEM_SCRAP_RARITY, itemId) && Number.isFinite(value)) dug[itemId] = value;
    }
  }
  const rawName = typeof raw.name === 'string' ? raw.name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 40) : '';
  const cc = typeof raw.cc === 'string' ? raw.cc.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 16) : '';
  return {
    id,
    token,
    name: rawName || `Guest${id}*`,
    cc,
    dirt: safeCount(raw.dirt),
    life: safeCount(raw.life),
    broken: safeCount(raw.broken),
    items,
    tool,
    worn,
    active,
    petStore: safeCount(raw.petStore),
    opened: safeCount(raw.opened),
    dug,
    x: Number.isFinite(raw.x) ? raw.x : SPAWN_X,
    y: Number.isFinite(raw.y) ? raw.y : SPAWN_Y,
  };
}

async function quarantineFile(file) {
  const backup = `${file}.corrupt-${Date.now()}`;
  try {
    await rename(file, backup);
    console.error(`[store] moved bad file to ${backup}`);
  } catch (error) {
    console.error(`[store] cannot move bad file ${path.basename(file)}: ${error.message}`);
  }
}

async function readStoreFile(file, key) {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    console.error(`[store] ${path.basename(file)} is not valid JSON: ${error.message}`);
    await quarantineFile(file);
    return null;
  }
  if (!plainObject(data) || data.version !== STORE_VERSION || !Array.isArray(data[key])) {
    console.error(`[store] ${path.basename(file)} has an unknown format.`);
    await quarantineFile(file);
    return null;
  }
  return data;
}

async function loadWorld() {
  const data = await readStoreFile(WORLD_FILE, 'chunks');
  if (!data) return;
  let loaded = 0;
  let skipped = 0;
  for (const entry of data.chunks) {
    if (!Array.isArray(entry) || entry.length !== 2) { skipped++; continue; }
    const [key, encoded] = entry;
    if (!Number.isSafeInteger(key) || key < 0) { skipped++; continue; }
    const cx = key % LN;
    const cy = Math.floor(key / LN);
    if (cx < 0 || cx >= CHUNKS_X || cy < 0 || cy >= CHUNKS_Y) { skipped++; continue; }
    if (typeof encoded !== 'string' || encoded.length !== 172) { skipped++; continue; }
    const bits = Buffer.from(encoded, 'base64');
    if (bits.length !== 128 || bits.toString('base64') !== encoded) { skipped++; continue; }
    modifiedChunks.set(key, bits);
    loaded++;
  }
  console.log(`[store] loaded ${loaded} world chunks` + (skipped ? `, skipped ${skipped} bad entries` : ''));
}

async function loadProfiles() {
  const data = await readStoreFile(PROFILES_FILE, 'profiles');
  if (!data) return;
  const seenIds = new Set();
  let loaded = 0;
  let skipped = 0;
  for (const raw of data.profiles) {
    const profile = sanitizeProfile(raw);
    if (!profile || profiles.has(profile.token) || seenIds.has(profile.id)) { skipped++; continue; }
    profiles.set(profile.token, profile);
    seenIds.add(profile.id);
    if (profile.id >= nextId) nextId = profile.id + 1;
    loaded++;
  }
  if (Number.isSafeInteger(data.nextId) && data.nextId > nextId && data.nextId <= MAX_PROFILE_ID) nextId = data.nextId;
  while (profiles.size > MAX_PROFILES) {
    const oldest = profiles.values().next().value;
    profiles.delete(oldest.token);
  }
  console.log(`[store] loaded ${loaded} guest profiles` + (skipped ? `, skipped ${skipped} bad entries` : ''));
}

async function initStore() {
  try {
    await mkdir(DATA_DIR, { recursive: true });
  } catch (error) {
    console.error(`[store] cannot create data folder ${DATA_DIR}: ${error.message}. World and profiles will not be saved.`);
    return;
  }
  try {
    await loadWorld();
    await loadProfiles();
  } catch (error) {
    console.error(`[store] cannot load saved data: ${error.message}. Saving is turned off to protect the existing files.`);
    return;
  }
  storeReady = true;
  console.log(`[store] data folder: ${DATA_DIR}`);
}

function pruneProfiles() {
  let removed = false;
  for (const [token, profile] of profiles) {
    if (profiles.size <= MAX_PROFILES) break;
    if (!players.has(profile.id)) {
      profiles.delete(token);
      removed = true;
    }
  }
  if (removed) markProfilesDirty();
}

function makeName() {
  for (let attempt = 0; attempt < 20; attempt++) {
    const name = `${NAME_A[randomInt(NAME_A.length)]}${NAME_B[randomInt(NAME_B.length)]}${randomInt(10, 100)}*`;
    if (![...players.values()].some((conn) => conn.name === name)) return name;
  }
  return `Guest${randomInt(1000, 9999)}*`;
}

function createProfile() {
  const id = nextId++;
  const token = randomBytes(20).toString('base64url');
  return {
    id,
    token,
    name: makeName(),
    cc: '',
    dirt: 0,
    life: 0,
    broken: 0,
    items: {},
    tool: null,
    worn: {},
    active: [],
    petStore: 0,
    opened: 0,
    dug: {},
    x: SPAWN_X,
    y: SPAWN_Y,
  };
}

function publicInfo(conn) {
  return {
    id: conn.id,
    name: conn.name,
    cc: conn.profile.cc || '',
    tool: conn.profile.tool || null,
    worn: conn.profile.worn || {},
    pets: conn.profile.active || [],
  };
}

function onlineCount() {
  return players.size;
}

function clampNumber(value, min, max, fallback) {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

// ----- HTTP -----------------------------------------------------------------

function sendText(res, status, body, headers = {}) {
  const payload = Buffer.from(body);
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'content-length': payload.length,
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(payload);
}

const CORS_HEADERS = { 'access-control-allow-origin': '*' };

function sendHttpJson(res, status, value) {
  const payload = Buffer.from(JSON.stringify(value));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': payload.length,
    'cache-control': 'no-store',
    ...CORS_HEADERS,
  });
  res.end(payload);
}

function resolvePublicFile(pathname) {
  if (pathname === '/' || pathname === '/index.html') return path.join(ROOT, 'index.html');
  if (pathname === '/about' || pathname === '/about/' || pathname === '/about/index.html') return path.join(ROOT, 'about', 'index.html');
  if (ROOT_FILES.has(pathname)) return path.join(ROOT, pathname.slice(1));
  if (pathname.startsWith('/assets/') || pathname.startsWith('/flags/')) {
    const baseName = pathname.startsWith('/assets/') ? 'assets' : 'flags';
    const base = path.resolve(ROOT, baseName);
    const file = path.resolve(ROOT, `.${pathname}`);
    return file.startsWith(base + path.sep) ? file : null;
  }
  return null;
}

async function handleHttp(req, res) {
  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    sendText(res, 400, 'Bad request');
    return;
  }

  if (url.pathname === '/healthz') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendText(res, 405, 'Method not allowed', { allow: 'GET, HEAD' });
      return;
    }
    sendHttpJson(res, 200, { ok: true, name: 'dirtillion-community', players: onlineCount() });
    return;
  }

  if (url.pathname === '/room') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendText(res, 405, 'Method not allowed', { allow: 'GET, HEAD' });
      return;
    }
    const payload = Buffer.from(JSON.stringify({ room: true, wait: 5 }));
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': payload.length,
      'cache-control': 'no-store',
      ...CORS_HEADERS,
    });
    res.end(req.method === 'HEAD' ? undefined : payload);
    return;
  }

  if (url.pathname === '/api/err') {
    if (req.method !== 'POST') {
      sendText(res, 405, 'Method not allowed', { allow: 'POST' });
      return;
    }
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 64 * 1024) req.destroy();
    });
    req.on('end', () => {
      if (!res.writableEnded) {
        res.writeHead(204, CORS_HEADERS);
        res.end();
      }
    });
    req.on('error', () => res.destroy());
    return;
  }

  if (url.pathname.startsWith('/replay/')) {
    sendText(res, 404, 'Replays are not available on this server.');
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendText(res, 405, 'Method not allowed', { allow: 'GET, HEAD' });
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    sendText(res, 400, 'Bad request');
    return;
  }
  const file = resolvePublicFile(pathname);
  if (!file) {
    sendText(res, 404, 'Not found');
    return;
  }
  let info;
  try {
    info = await stat(file);
  } catch {
    sendText(res, 404, 'Not found');
    return;
  }
  if (!info.isFile()) {
    sendText(res, 404, 'Not found');
    return;
  }
  res.writeHead(200, {
    'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'content-length': info.size,
    'cache-control': pathname === '/' || pathname === '/index.html' ? 'no-cache' : 'public, max-age=300',
    'x-content-type-options': 'nosniff',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

const server = createServer((req, res) => {
  handleHttp(req, res).catch((error) => {
    console.error('[http]', error.message);
    if (!res.headersSent) sendText(res, 500, 'Server error');
    else res.destroy();
  });
});

// ----- WebSocket transport --------------------------------------------------

function acceptKey(key) {
  return createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
}

function rejectUpgrade(socket, status, statusText, message, extraHeaders = '') {
  socket.on('error', () => {});
  const payload = Buffer.from(message);
  socket.end(
    `HTTP/1.1 ${status} ${statusText}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${payload.length}\r\n${extraHeaders}\r\n${payload}`,
    () => socket.destroy(),
  );
}

function sendFrame(conn, opcode, payload) {
  if (conn.closed || conn.closing || conn.socket.destroyed) return;
  const length = payload.length;
  let header;
  if (length < 126) {
    header = Buffer.from([0x80 | opcode, length]);
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  conn.socket.write(Buffer.concat([header, payload]));
}

function sendJson(conn, value) {
  sendFrame(conn, 0x1, Buffer.from(JSON.stringify(value), 'utf8'));
}

function broadcast(value, except = null) {
  const payload = Buffer.from(JSON.stringify(value), 'utf8');
  let header;
  if (payload.length < 126) {
    header = Buffer.from([0x81, payload.length]);
  } else if (payload.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  const frame = Buffer.concat([header, payload]);
  for (const conn of players.values()) {
    if (conn === except || conn.closed || conn.closing || conn.socket.destroyed) continue;
    conn.socket.write(frame);
  }
}

function closeSocket(conn, code = 1000, reason = '') {
  if (conn.closed || conn.closing) return;
  const text = Buffer.from(reason, 'utf8').subarray(0, 100);
  const payload = Buffer.alloc(2 + text.length);
  payload.writeUInt16BE(code, 0);
  text.copy(payload, 2);
  try {
    sendFrame(conn, 0x8, payload);
    conn.socket.end();
  } catch {}
  conn.closing = true;
  // Do not keep a half-closed connection forever if the client never closes TCP.
  conn.closeTimer = setTimeout(() => cleanup(conn), 1000);
  if (conn.closeTimer.unref) conn.closeTimer.unref();
}

function handleFrame(conn, fin, opcode, payload) {
  if (opcode === 0x8) {
    if (payload.length === 1) {
      closeSocket(conn, 1002, 'Protocol error');
      return;
    }
    closeSocket(conn, payload.length >= 2 ? payload.readUInt16BE(0) : 1000);
    return;
  }
  if (opcode === 0x9) {
    sendFrame(conn, 0xa, payload);
    return;
  }
  if (opcode === 0xa) {
    conn.alive = true;
    return;
  }
  if (opcode === 0x1 || opcode === 0x2) {
    if (conn.fragOpcode) {
      closeSocket(conn, 1002, 'Protocol error');
      return;
    }
    conn.fragments = [];
    conn.fragOpcode = opcode;
    conn.fragSize = payload.length;
    if (fin) {
      conn.fragOpcode = 0;
      conn.fragSize = 0;
      deliver(conn, opcode, payload);
    } else {
      conn.fragments.push(payload);
    }
    return;
  }
  if (opcode === 0x0) {
    if (!conn.fragOpcode) {
      closeSocket(conn, 1002, 'Protocol error');
      return;
    }
    conn.fragSize += payload.length;
    if (conn.fragSize > MAX_MESSAGE) {
      closeSocket(conn, 1009, 'Message too large');
      return;
    }
    conn.fragments.push(payload);
    if (fin) {
      const full = Buffer.concat(conn.fragments);
      const op = conn.fragOpcode;
      conn.fragments = [];
      conn.fragOpcode = 0;
      conn.fragSize = 0;
      deliver(conn, op, full);
    }
    return;
  }
  closeSocket(conn, 1002, 'Protocol error');
}

function onSocketData(conn, chunk) {
  if (conn.closed || conn.closing) return;
  conn.buffer = conn.buffer.length ? Buffer.concat([conn.buffer, chunk]) : chunk;
  if (conn.buffer.length > MAX_MESSAGE + 16) {
    closeSocket(conn, 1009, 'Message too large');
    return;
  }
  let buf = conn.buffer;
  for (;;) {
    if (buf.length < 2) break;
    const b0 = buf[0];
    const b1 = buf[1];
    if (b0 & 0x70) {
      closeSocket(conn, 1002, 'Protocol error');
      return;
    }
    const fin = (b0 & 0x80) !== 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let length = b1 & 0x7f;
    let offset = 2;
    if (length === 126) {
      if (buf.length < 4) break;
      length = buf.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (buf.length < 10) break;
      const big = buf.readBigUInt64BE(2);
      if (big > BigInt(MAX_MESSAGE)) {
        closeSocket(conn, 1009, 'Message too large');
        return;
      }
      length = Number(big);
      offset = 10;
    }
    if (opcode >= 0x8 && (!fin || length > 125)) {
      closeSocket(conn, 1002, 'Protocol error');
      return;
    }
    if (length > MAX_MESSAGE) {
      closeSocket(conn, 1009, 'Message too large');
      return;
    }
    if (!masked) {
      closeSocket(conn, 1002, 'Client frames must be masked');
      return;
    }
    if (buf.length < offset + 4 + length) break;
    const mask = buf.subarray(offset, offset + 4);
    offset += 4;
    const payload = Buffer.allocUnsafe(length);
    for (let i = 0; i < length; i++) payload[i] = buf[offset + i] ^ mask[i & 3];
    offset += length;
    buf = buf.subarray(offset);
    conn.buffer = buf;
    handleFrame(conn, fin, opcode, payload);
    if (conn.closed || conn.closing) return;
  }
  conn.buffer = buf;
}

function deliver(conn, opcode, payload) {
  if (opcode !== 0x1) return;
  let msg;
  try {
    msg = JSON.parse(payload.toString('utf8'));
  } catch {
    return;
  }
  if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
  try {
    handleMessage(conn, msg);
  } catch (error) {
    console.error('[message]', error.message);
  }
}

// ----- game protocol --------------------------------------------------------

function sendWelcome(conn) {
  const profile = conn.profile;
  const me = {
    dirt: profile.dirt,
    life: profile.life,
    broken: profile.broken,
    items: profile.items,
    tool: profile.tool,
    worn: profile.worn,
    active: profile.active,
    petStore: profile.petStore,
    petT: Date.now(),
    opened: profile.opened,
    dug: profile.dug,
    wild: null,
  };
  sendJson(conn, {
    t: 'welcome',
    id: profile.id,
    name: profile.name,
    cc: profile.cc || '',
    guest: true,
    me,
    x: conn.x,
    y: conn.y,
    left: WORLD_DIRT_TOTAL,
    on: onlineCount(),
    now: Date.now(),
    role: 0,
    voice: false,
  });
  sendJson(conn, { t: 'prefs', tpoff: false, tradeoff: false });
  sendJson(conn, { t: 'bag', n: profile.petStore || 0, cap: 0, asleep: false });
  sendJson(conn, { t: 'friends', list: [], req: [], sent: [] });
  sendJson(conn, { t: 'lays', l: [], n: 3 });
  sendJson(conn, { t: 'tag' });
  sendJson(conn, { t: 'g', left: WORLD_DIRT_TOTAL, on: onlineCount() });
}

function attachProfile(conn, profile) {
  conn.profile = profile;
  conn.id = profile.id;
  conn.name = profile.name;
  conn.x = clampNumber(profile.x, 0, WORLD_W * CHUNK - 1, SPAWN_X);
  conn.y = clampNumber(profile.y, 0, WORLD_H * CHUNK - 1, SPAWN_Y);
  conn.vx = 0;
  conn.vy = 0;
  conn.f = 1;
  conn.a = 0;
  conn.ready = true;

  const old = players.get(conn.id);
  if (old && old !== conn) {
    players.delete(old.id);
    old.ready = false;
    try { sendJson(old, { t: 'err', m: 'You joined from another tab.', stop: true }); } catch {}
    closeSocket(old, 4001, 'Replaced by a newer connection');
  }
  players.set(conn.id, conn);
  console.log(`${conn.name} joined (${onlineCount()} online)`);

  sendWelcome(conn);

  const infos = [];
  const positions = [];
  for (const other of players.values()) {
    if (other === conn) continue;
    infos.push(publicInfo(other));
    positions.push(other.id, other.x, other.y, other.vx, other.vy, other.f, other.a);
  }
  if (infos.length) {
    sendJson(conn, { t: 'pj', p: infos });
    sendJson(conn, { t: 'ps', a: positions });
  }
  broadcast({ t: 'pj', p: [publicInfo(conn)] }, conn);
  broadcast({ t: 'ps', a: [conn.id, conn.x, conn.y, conn.vx, conn.vy, conn.f, conn.a] }, conn);
  broadcast({ t: 'g', left: WORLD_DIRT_TOTAL, on: onlineCount() });
}

function handleHello(conn, msg) {
  if (conn.ready) return;
  const token = typeof msg.token === 'string' ? msg.token : '';
  const profile = token ? profiles.get(token) : null;
  if (!profile) {
    if (conn.goSent) return; // One guest token per connection; stops hello spam.
    conn.goSent = true;
    const fresh = createProfile();
    profiles.set(fresh.token, fresh);
    markProfilesDirty();
    if (profiles.size > MAX_PROFILES) pruneProfiles();
    sendJson(conn, { t: 'go', r: 1, token: fresh.token });
    return;
  }
  attachProfile(conn, profile);
}

function movePlayer(conn, fields) {
  if (!conn.ready) return;
  const [x, y, vx, vy, f, a] = fields;
  if (![x, y, vx, vy, f, a].every(Number.isFinite)) return;
  conn.x = clampNumber(x, 0, WORLD_W * CHUNK - 1, conn.x);
  conn.y = clampNumber(y, -2000, WORLD_H * CHUNK - 1, conn.y);
  conn.vx = clampNumber(vx, -5000, 5000, 0);
  conn.vy = clampNumber(vy, -5000, 5000, 0);
  conn.f = f < 0 ? -1 : 1;
  conn.a = Math.trunc(a) & 0xffff;
  if (conn.profile.x !== conn.x || conn.profile.y !== conn.y) {
    conn.profile.x = conn.x;
    conn.profile.y = conn.y;
    markProfilesDirty();
  }
}

function handleMove(conn, msg) {
  if (!conn.ready) return;
  if (msg.t === 'p') {
    movePlayer(conn, [msg.x, msg.y, msg.vx, msg.vy, msg.f, msg.a]);
    broadcast({ t: 'ps', a: [conn.id, conn.x, conn.y, conn.vx, conn.vy, conn.f, conn.a] }, conn);
    return;
  }
  if (msg.t === 'pq' && Array.isArray(msg.a)) {
    const out = [];
    const count = Math.min(Math.floor(msg.a.length / 6), 200);
    for (let i = 0; i < count; i++) {
      const fields = msg.a.slice(i * 6, i * 6 + 6);
      if (!fields.every(Number.isFinite)) continue;
      movePlayer(conn, fields);
      out.push(conn.id, conn.x, conn.y, conn.vx, conn.vy, conn.f, conn.a);
    }
    if (out.length) broadcast({ t: 'ps', a: out }, conn);
  }
}

function handleView(conn, msg) {
  if (!conn.ready) return;
  let x0 = Math.trunc(Number(msg.x0));
  let y0 = Math.trunc(Number(msg.y0));
  let x1 = Math.trunc(Number(msg.x1));
  let y1 = Math.trunc(Number(msg.y1));
  if (![x0, y0, x1, y1].every(Number.isFinite)) return;
  if (x0 > x1) [x0, x1] = [x1, x0];
  if (y0 > y1) [y0, y1] = [y1, y0];
  x0 = Math.max(0, Math.min(CHUNKS_X - 1, x0));
  x1 = Math.max(0, Math.min(CHUNKS_X - 1, x1));
  y0 = Math.max(0, Math.min(CHUNKS_Y - 1, y0));
  y1 = Math.max(0, Math.min(CHUNKS_Y - 1, y1));
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_VIEW_CHUNKS) return;
  // Send the full requested rectangle in batches. The client keeps the view
  // rectangle from each reply, so every reply must carry the full rectangle.
  const v = [x0, y0, x1, y1];
  let k = [];
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      k.push(cy * LN + cx, chunkBits(cx, cy).toString('base64'));
      if (k.length >= VIEW_BATCH_CHUNKS * 2) {
        sendJson(conn, { t: 'ch', k, v });
        k = [];
      }
    }
  }
  if (k.length) sendJson(conn, { t: 'ch', k, v });
}

function handleHit(conn, msg) {
  if (!conn.ready) return;
  const now = Date.now();
  conn.hitTimes = conn.hitTimes.filter((t) => now - t < 1000);
  if (conn.hitTimes.length >= MAX_HITS_PER_SECOND) return;
  conn.hitTimes.push(now);

  const x = Math.trunc(Number(msg.x));
  const y = Math.trunc(Number(msg.y));
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  if (!inWorld(x, y) || y < SURFACE_Y) return;
  const cx = conn.x / CHUNK;
  const cy = (conn.y - 14) / CHUNK;
  if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > REACH_CELLS) return;
  if (!isDirt(x, y)) return;

  setDirt(x, y, false);
  const profile = conn.profile;
  profile.dirt += 1;
  profile.broken += 1;
  profile.life = profile.broken;
  markProfilesDirty();
  broadcast({ t: 'op', o: [{ c: [x, y] }], by: conn.id });
  sendJson(conn, { t: 'gain', n: 1, d: profile.dirt, l: profile.life, b: 1, x, y });
}

function handleChat(conn, msg) {
  if (!conn.ready) return;
  if (msg.ch) return; // Guild and Friends chat are not available on this server.
  const now = Date.now();
  if (now - conn.lastChat < 1200) return;
  let text = typeof msg.m === 'string' ? msg.m : '';
  text = text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_CHAT);
  if (!text) return;
  conn.lastChat = now;
  broadcast({ t: 'chat', from: conn.name, cc: conn.profile.cc || '', m: text, id: conn.id });
}

function inUseCount(profile, id) {
  let used = 0;
  if (profile.tool === id) used += 1;
  if (Object.values(profile.worn || {}).includes(id)) used += 1;
  if ((profile.active || []).includes(id)) used += 1;
  return used;
}

function canScrap(profile, id, count) {
  if (typeof id !== 'string' || !Object.hasOwn(ITEM_SCRAP_RARITY, id)) return false;
  const owned = profile.items[id] || 0;
  if (!Number.isSafeInteger(count) || count < 1 || count > owned) return false;
  return owned - count >= inUseCount(profile, id);
}

function removeItems(profile, id, count) {
  const left = (profile.items[id] || 0) - count;
  if (left > 0) profile.items[id] = left;
  else delete profile.items[id];
}

function sendMe(conn, fields) {
  sendJson(conn, { t: 'me', me: fields });
}

function handleScrap(conn, msg) {
  if (!conn.ready) return;
  const profile = conn.profile;
  const id = msg.id;
  const count = msg.n === undefined ? 1 : Number(msg.n);
  if (!canScrap(profile, id, count)) {
    sendJson(conn, { t: 'err', m: 'That item cannot be scrapped now.' });
    return;
  }
  removeItems(profile, id, count);
  profile.dirt += scrapValue(id) * count;
  markProfilesDirty();
  sendMe(conn, { dirt: profile.dirt, items: profile.items });
}

function handleScraps(conn, msg) {
  if (!conn.ready) return;
  const profile = conn.profile;
  const list = msg.items;
  if (!list || typeof list !== 'object' || Array.isArray(list)) return;
  const ids = Object.keys(list);
  if (ids.length === 0 || ids.length > 250) return;
  const plan = [];
  let dirt = 0;
  for (const id of ids) {
    const count = Number(list[id]);
    if (!canScrap(profile, id, count)) {
      sendJson(conn, { t: 'err', m: 'That item cannot be scrapped now.' });
      return;
    }
    plan.push([id, count]);
    dirt += scrapValue(id) * count;
  }
  for (const [id, count] of plan) removeItems(profile, id, count);
  profile.dirt += dirt;
  markProfilesDirty();
  sendMe(conn, { dirt: profile.dirt, items: profile.items });
}

function handleBuy(conn, msg) {
  if (!conn.ready) return;
  const type = msg.c;
  if (typeof type !== 'string' || !PACK_TYPES.has(type) || !Object.hasOwn(PACK_POOLS, type)) return;
  const tier = Number(msg.k);
  if (!Number.isSafeInteger(tier) || tier < 0 || tier >= PACK_TIER_COUNT) return;
  const profile = conn.profile;
  if (tier > tierFromLife(profile.life)) return;
  const cost = packCost(type, tier, packDiscount(profile.worn));
  let scrapId = null;
  let scrapCredit = 0;
  if (msg.scrap !== undefined && msg.scrap !== null && msg.scrap !== '') {
    if (!canScrap(profile, msg.scrap, 1)) {
      sendJson(conn, { t: 'err', m: 'That item cannot be scrapped now.' });
      return;
    }
    scrapId = msg.scrap;
    scrapCredit = scrapValue(scrapId);
  }
  if (profile.dirt + scrapCredit < cost) {
    sendJson(conn, { t: 'err', m: 'You need more dirt.' });
    return;
  }
  const item = rollPackItem(type, tier, packLuck(profile.worn, profile.active));
  if (!item) return;
  if (scrapId) removeItems(profile, scrapId, 1);
  profile.dirt += scrapCredit - cost;
  // When an item paid for the pack, send the inventory after removing that
  // item but before adding the new item. The client's "got" handler adds the
  // new item itself when sc is 0.
  if (scrapId) sendMe(conn, { dirt: profile.dirt, items: profile.items });
  const isNew = !(profile.items[item] > 0);
  profile.items[item] = (profile.items[item] || 0) + 1;
  profile.opened += 1;
  markProfilesDirty();
  sendJson(conn, {
    t: 'got', c: type, k: tier, id: item, d: profile.dirt, isNew, sc: 0,
  });
}

function handleEquip(conn, msg) {
  if (!conn.ready) return;
  const id = msg.id;
  const profile = conn.profile;
  if (id === null || id === undefined) {
    if (profile.tool === null) return;
    profile.tool = null;
    markProfilesDirty();
    sendJson(conn, { t: 'me', me: { tool: null } });
    broadcast({ t: 'pj', p: [publicInfo(conn)] }, conn);
    return;
  }
  if (typeof id !== 'string' || !(profile.items[id] > 0)) return;
  if (id.startsWith('t_')) {
    profile.tool = profile.tool === id ? null : id;
    markProfilesDirty();
    sendJson(conn, { t: 'me', me: { tool: profile.tool } });
    broadcast({ t: 'pj', p: [publicInfo(conn)] }, conn);
    return;
  }
  const slot = CLOTH_SLOTS[id];
  if (slot) {
    const worn = { ...profile.worn };
    if (worn[slot] === id) delete worn[slot];
    else worn[slot] = id;
    profile.worn = worn;
    markProfilesDirty();
    // Include tool so the client clears its equip lock and can dig right away.
    sendJson(conn, { t: 'me', me: { tool: profile.tool, worn } });
    broadcast({ t: 'pj', p: [publicInfo(conn)] }, conn);
  }
}

function handlePets(conn, msg) {
  if (!conn.ready) return;
  const profile = conn.profile;
  const list = Array.isArray(msg.a)
    ? msg.a.filter((id, index, arr) => typeof id === 'string' && id.startsWith('p_') && profile.items[id] > 0 && arr.indexOf(id) === index).slice(0, MAX_ACTIVE_PETS)
    : [];
  const changed = list.length !== profile.active.length || list.some((id, index) => profile.active[index] !== id);
  if (changed) {
    profile.active = list;
    markProfilesDirty();
  }
  sendJson(conn, { t: 'me', me: { active: list } });
  broadcast({ t: 'pj', p: [publicInfo(conn)] }, conn);
}

function handleMessage(conn, msg) {
  switch (msg.t) {
    case 'hello':
      handleHello(conn, msg);
      break;
    case 'p':
    case 'pq':
      handleMove(conn, msg);
      break;
    case 'view':
      handleView(conn, msg);
      break;
    case 'hit':
      handleHit(conn, msg);
      break;
    case 'chat':
      handleChat(conn, msg);
      break;
    case 'buy':
      handleBuy(conn, msg);
      break;
    case 'scrap':
      handleScrap(conn, msg);
      break;
    case 'scraps':
      handleScraps(conn, msg);
      break;
    case 'equip':
      handleEquip(conn, msg);
      break;
    case 'pets':
      handlePets(conn, msg);
      break;
    case 'ping':
      sendJson(conn, { t: 'pong', n: msg.n });
      break;
    default:
      break;
  }
}

function cleanup(conn) {
  if (conn.closed) return;
  conn.closed = true;
  conn.ready = false;
  clearInterval(conn.timer);
  clearTimeout(conn.closeTimer);
  sockets.delete(conn);
  // A replaced connection must not overwrite the new connection's position
  // or announce that the player left.
  if (conn.id && players.get(conn.id) === conn) {
    conn.profile.x = conn.x;
    conn.profile.y = conn.y;
    markProfilesDirty();
    players.delete(conn.id);
    console.log(`${conn.name} left (${onlineCount()} online)`);
    broadcast({ t: 'pl', i: [conn.id] });
    broadcast({ t: 'g', left: WORLD_DIRT_TOTAL, on: onlineCount() });
  }
  try { conn.socket.destroy(); } catch {}
}

function setupConnection(socket, url) {
  const conn = {
    socket,
    ready: false,
    closed: false,
    closing: false,
    goSent: false,
    alive: true,
    closeTimer: null,
    buffer: Buffer.alloc(0),
    fragments: [],
    fragOpcode: 0,
    fragSize: 0,
    profile: null,
    id: 0,
    name: '',
    x: SPAWN_X,
    y: SPAWN_Y,
    vx: 0,
    vy: 0,
    f: 1,
    a: 0,
    lastChat: 0,
    hitTimes: [],
    region: url.pathname.startsWith('/ws/') ? url.pathname.slice(4) : '',
    timer: null,
  };
  sockets.add(conn);
  socket.setNoDelay(true);
  socket.on('data', (chunk) => onSocketData(conn, chunk));
  socket.on('close', () => cleanup(conn));
  socket.on('error', () => cleanup(conn));
  conn.timer = setInterval(() => {
    if (conn.closed || conn.closing) return;
    if (!conn.alive) {
      cleanup(conn);
      return;
    }
    conn.alive = false;
    sendFrame(conn, 0x9, Buffer.alloc(0));
  }, 25000);
  if (conn.timer.unref) conn.timer.unref();
}

server.on('upgrade', (req, socket, head) => {
  if (req.method !== 'GET') {
    rejectUpgrade(socket, 405, 'Method Not Allowed', 'Method not allowed');
    return;
  }
  if (String(req.headers.upgrade || '').toLowerCase() !== 'websocket') {
    rejectUpgrade(socket, 400, 'Bad Request', 'WebSocket upgrade required');
    return;
  }
  if (String(req.headers['sec-websocket-version'] || '') !== '13') {
    rejectUpgrade(socket, 426, 'Upgrade Required', 'WebSocket version 13 required', 'Sec-WebSocket-Version: 13\r\n');
    return;
  }
  let url;
  try {
    url = new URL(req.url || '/ws', 'http://localhost');
  } catch {
    rejectUpgrade(socket, 400, 'Bad Request', 'Bad request');
    return;
  }
  if (!/^\/ws(?:\/[a-z0-9_-]{1,16})?$/.test(url.pathname)) {
    rejectUpgrade(socket, 404, 'Not Found', 'Not found');
    return;
  }
  const key = req.headers['sec-websocket-key'];
  if (typeof key !== 'string' || !key) {
    rejectUpgrade(socket, 400, 'Bad Request', 'WebSocket key required');
    return;
  }
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n'
    + 'Upgrade: websocket\r\n'
    + 'Connection: Upgrade\r\n'
    + `Sec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`,
  );
  const conn = setupConnection(socket, url);
  if (head?.length) onSocketData(conn, head);
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') console.error(`Port ${PORT} is already in use.`);
  else console.error(error.message);
  process.exit(1);
});

await initStore();

server.listen(PORT, HOST, () => {
  console.log(`Dirtillion community server: http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}/`);
  console.log('WebSocket: /ws, /ws/<region> | Health: /healthz');
  console.log(`Save folder: ${storeReady ? DATA_DIR : 'off (data is not saved)'}`);
});

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  for (const conn of [...sockets]) closeSocket(conn, 1001, 'Server shutting down');
  server.close();
  const force = setTimeout(() => process.exit(1), 10000);
  if (force.unref) force.unref();
  if (storeReady) {
    worldDirty = true;
    profilesDirty = true;
    await flushAllNow();
  }
  process.exit(worldDirty || profilesDirty ? 1 : 0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
