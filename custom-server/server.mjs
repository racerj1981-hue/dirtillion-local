import { createServer } from 'node:http';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
const MAX_CHUNKS_PER_VIEW = 64;
const REACH_CELLS = 150;
const MAX_HITS_PER_SECOND = 40;
const MAX_CHAT = 200;
const MAX_PROFILES = 5000;
const WORLD_DIRT_TOTAL = 1_000_000_000_000;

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
  let bits = modifiedChunks.get(key);
  if (!bits) {
    bits = Buffer.from(baseChunk(cy));
    modifiedChunks.set(key, bits);
  }
  const index = (y - cy * CHUNK) * CHUNK + (x - cx * CHUNK);
  if (value) bits[index >> 3] |= 1 << (index & 7);
  else bits[index >> 3] &= ~(1 << (index & 7));
}

function chunkBits(cx, cy) {
  return modifiedChunks.get(cy * LN + cx) || baseChunk(cy);
}

// ----- game data ------------------------------------------------------------

const PACK_COSTS = [14, 50, 160, 430, 1100, 5500, 17000, 70000, 300000, 1500000, 6000000, 20000000, 78000000, 260000000, 1100000000, 3500000000];
const LIFE_TIERS = [0, 280, 1000, 3100, 8500, 21000, 110000, 330000, 1400000, 5900000, 29000000, 120000000, 390000000, 1500000000, 6500000000, 25000000000];
const PACK_MULT = { tool: 1, cloth: 1.5, pet: 2.5 };
const PACK_POOLS = {
  tool: [
    ['t_spoon', 't_stick', 't_rock', 't_trowel', 't_woodpick', 't_shovel', 't_stonepick'],
    ['t_boomerang', 't_drill', 't_voidspear', 't_dynamite', 't_gamablade', 't_claw', 't_moledrill', 't_prospick'],
    ['t_skewer', 't_meteor', 't_goldsledge', 't_ghosticle', 't_starcannon', 't_comet', 't_plasmasaber', 't_mirrorpick', 't_wishstar'],
    ['t_baguette', 't_scythe', 't_dragonblade', 't_frostgrave', 't_glitchpick', 't_lantern', 't_dragonbreath', 't_hellking'],
  ],
  cloth: [
    ['c_paperhat', 'c_minercap', 'c_sneakers', 'c_workgloves', 'c_goggles', 'c_pocketportal', 'c_sock', 'c_petrock'],
    ['c_goldgloves', 'c_goldvest', 'c_overalls', 'c_goldpan', 'c_tabi', 'c_shinobimask', 'c_glider', 'c_echo', 'c_petbell', 'c_dashers'],
    ['c_knighthelm', 'c_petpack', 'c_riftscarf', 'c_goldboots', 'c_jetpack', 'c_halo', 'c_cometboots', 'c_nebulacloak'],
    ['c_aurorawings', 'c_dragonclaws', 'c_dragonarmor', 'c_hourglass', 'c_phoenix', 'c_dragonwings', 'c_infinityboots', 'c_whitevow', 'c_paradoxhat', 'c_paradoxsuit'],
  ],
  pet: [
    ['p_dustbunny', 'p_grub', 'p_mouse', 'p_snail', 'p_beetle', 'p_mole'],
    ['p_badger', 'p_ferret', 'p_armadillo', 'p_hamster', 'p_fox', 'p_golem'],
    ['p_dragon', 'p_sloth', 'p_angelbunny', 'p_holycow', 'p_mooncat', 'p_starwhale', 'p_nebulajelly', 'p_blackhole'],
    ['p_astralstag', 'p_prismfox', 'p_fiona', 'p_timeturtle', 'p_wyrm', 'p_fractalfly', 'p_ouroboros', 'p_glitchcat', 'p_paradoxpenguin'],
  ],
};
const CLOTH_SLOTS = {
  c_aurorawings: 'back', c_cometboots: 'feet', c_dashers: 'feet', c_dragonarmor: 'body',
  c_dragonclaws: 'hands', c_dragonwings: 'back', c_echo: 'face', c_glider: 'back',
  c_goggles: 'face', c_goldboots: 'feet', c_goldgloves: 'hands', c_goldpan: 'back',
  c_goldvest: 'body', c_halo: 'head', c_hourglass: 'neck', c_infinityboots: 'feet',
  c_jetpack: 'back', c_knighthelm: 'head', c_minercap: 'head', c_nebulacloak: 'back',
  c_overalls: 'body', c_paperhat: 'head', c_paradoxhat: 'head', c_paradoxsuit: 'body',
  c_petbell: 'neck', c_petpack: 'back', c_petrock: 'neck', c_phoenix: 'feet',
  c_pocketportal: 'neck', c_riftscarf: 'neck', c_shinobimask: 'face', c_sneakers: 'feet',
  c_sock: 'feet', c_tabi: 'feet', c_whitevow: 'face', c_workgloves: 'hands',
};
// Item rarity from the game client. Scrap value and pack pools follow it.
const ITEM_RARITY = {
  c_aurorawings: 11, c_cometboots: 9, c_dashers: 5, c_dragonarmor: 12, c_dragonclaws: 11, c_dragonwings: 13,
  c_echo: 4, c_glider: 5, c_goggles: 2, c_goldboots: 7, c_goldgloves: 3, c_goldpan: 4,
  c_goldvest: 3, c_halo: 7, c_hourglass: 12, c_infinityboots: 13, c_jetpack: 7, c_knighthelm: 6,
  c_minercap: 1, c_nebulacloak: 10, c_overalls: 3, c_paperhat: 0, c_paradoxhat: 14, c_paradoxsuit: 14,
  c_petbell: 4, c_petpack: 6, c_petrock: 0, c_phoenix: 12, c_pocketportal: 2, c_riftscarf: 6,
  c_shinobimask: 5, c_sneakers: 1, c_sock: 0, c_tabi: 4, c_whitevow: 12, c_workgloves: 1,
  p_angelbunny: 7, p_armadillo: 4, p_astralstag: 11, p_badger: 3, p_beetle: 2, p_blackhole: 10,
  p_dragon: 6, p_dustbunny: 0, p_ferret: 3, p_fiona: 12, p_fox: 5, p_fractalfly: 13,
  p_glitchcat: 14, p_golem: 5, p_grub: 0, p_hamster: 4, p_holycow: 7, p_mole: 2,
  p_mooncat: 9, p_mouse: 1, p_nebulajelly: 10, p_ouroboros: 13, p_paradoxpenguin: 14, p_prismfox: 11,
  p_sloth: 6, p_snail: 1, p_starwhale: 9, p_timeturtle: 12, p_wyrm: 12,
  t_baguette: 11, t_boomerang: 3, t_claw: 5, t_comet: 9, t_dragonblade: 12, t_dragonbreath: 14,
  t_drill: 3, t_dynamite: 4, t_frostgrave: 13, t_gamablade: 4, t_ghosticle: 8, t_glitchpick: 13,
  t_goldsledge: 7, t_hellking: 13, t_lantern: 14, t_meteor: 6, t_mirrorpick: 10, t_moledrill: 5,
  t_plasmasaber: 10, t_prospick: 5, t_rock: 0, t_scythe: 11, t_shovel: 2, t_skewer: 6,
  t_spoon: 0, t_starcannon: 8, t_stick: 0, t_stonepick: 2, t_trowel: 1, t_voidspear: 4,
  t_wishstar: 10, t_woodpick: 1,
};
const SCRAP_BASE = [14, 50, 160, 430, 1100, 5500, 17000, 70000, 300000, 1500000, 6000000, 20000000, 78000000];
const SCRAP_MULT = [0.25, 0.25, 0.25, 0.16, 0.16, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15];

function scrapValue(id) {
  const rarity = ITEM_RARITY[id];
  if (rarity === undefined) return 0;
  if (rarity >= 13) return 58_500_000 * 3 ** (rarity - 13);
  return Math.max(1, Math.floor(SCRAP_BASE[rarity] * SCRAP_MULT[rarity]));
}
const NAME_A = ['Happy', 'Cheesy', 'Fuzzy', 'Zesty', 'Sunny', 'Lucky', 'Silly', 'Brave', 'Calm', 'Swift', 'Jolly', 'Bright'];
const NAME_B = ['Crab', 'Beetle', 'Otter', 'Panda', 'Fox', 'Frog', 'Koala', 'Tiger', 'Wolf', 'Mole', 'Toad', 'Moth'];

function roundCost(value) {
  if (value < 100) return Math.round(value);
  const step = 10 ** (Math.floor(Math.log10(value)) - 1);
  return Math.round(value / step) * step;
}

function packCost(type, tier) {
  return roundCost(PACK_COSTS[tier] * PACK_MULT[type]);
}

function tierFromLife(life) {
  let tier = 0;
  while (tier + 1 < LIFE_TIERS.length && life >= LIFE_TIERS[tier + 1]) tier++;
  return tier;
}

function poolIndex(tier) {
  if (tier <= 1) return 0;
  if (tier <= 4) return 1;
  if (tier <= 9) return 2;
  return 3;
}

const profiles = new Map();
const players = new Map();
const sockets = new Set();
let nextId = 10000;

function pruneProfiles() {
  for (const [token, profile] of profiles) {
    if (profiles.size <= MAX_PROFILES) break;
    if (!players.has(profile.id)) profiles.delete(token);
  }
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

function sendHttpJson(res, status, value) {
  const payload = Buffer.from(JSON.stringify(value));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': payload.length,
    'cache-control': 'no-store',
    ...headers(),
  });
  res.end(payload);
}

function headers() {
  return { 'access-control-allow-origin': '*' };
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

const server = createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    sendText(res, 400, 'Bad request');
    return;
  }

  if (url.pathname === '/healthz') {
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
      ...headers(),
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
        res.writeHead(204, headers());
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
});

// ----- WebSocket transport --------------------------------------------------

function acceptKey(key) {
  return createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
}

function rejectUpgrade(socket, status, statusText, message) {
  socket.on('error', () => {});
  const payload = Buffer.from(message);
  socket.end(
    `HTTP/1.1 ${status} ${statusText}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${payload.length}\r\n\r\n${payload}`,
  );
}

function sendFrame(conn, opcode, payload) {
  if (conn.closed || conn.socket.destroyed) return;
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
    if (conn === except || conn.closed || conn.socket.destroyed) continue;
    conn.socket.write(frame);
  }
}

function closeSocket(conn, code = 1000, reason = '') {
  if (conn.closed) return;
  const text = Buffer.from(reason, 'utf8').subarray(0, 100);
  const payload = Buffer.alloc(2 + text.length);
  payload.writeUInt16BE(code, 0);
  text.copy(payload, 2);
  try {
    sendFrame(conn, 0x8, payload);
    conn.socket.end();
  } catch {}
}

function handleFrame(conn, fin, opcode, payload) {
  if (opcode === 0x8) {
    if (!conn.closed) {
      try { sendFrame(conn, 0x8, payload.subarray(0, 2)); } catch {}
      conn.socket.end();
    }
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
    conn.fragments = [];
    conn.fragOpcode = opcode;
    conn.fragSize = payload.length;
    if (fin) deliver(conn, opcode, payload);
    else conn.fragments.push(payload);
    return;
  }
  if (opcode === 0x0) {
    if (!conn.fragOpcode) return;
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
  if (conn.closed) return;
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
    if (conn.closed) return;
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
    const fresh = createProfile();
    profiles.set(fresh.token, fresh);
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
  conn.profile.x = conn.x;
  conn.profile.y = conn.y;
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
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_CHUNKS_PER_VIEW) {
    x1 = Math.min(x1, x0 + 7);
    y1 = Math.min(y1, y0 + 7);
  }
  const k = [];
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      k.push(cy * LN + cx, chunkBits(cx, cy).toString('base64'));
    }
  }
  sendJson(conn, { t: 'ch', k, v: [x0, y0, x1, y1] });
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
  if (typeof id !== 'string' || !Object.hasOwn(ITEM_RARITY, id)) return false;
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
  const count = msg.n === undefined ? 1 : Math.trunc(Number(msg.n));
  if (!canScrap(profile, id, count)) {
    sendJson(conn, { t: 'err', m: 'That item cannot be scrapped now.' });
    return;
  }
  removeItems(profile, id, count);
  profile.dirt += scrapValue(id) * count;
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
    const count = Math.trunc(Number(list[id]));
    if (!canScrap(profile, id, count)) {
      sendJson(conn, { t: 'err', m: 'That item cannot be scrapped now.' });
      return;
    }
    plan.push([id, count]);
    dirt += scrapValue(id) * count;
  }
  for (const [id, count] of plan) removeItems(profile, id, count);
  profile.dirt += dirt;
  sendMe(conn, { dirt: profile.dirt, items: profile.items });
}

function handleBuy(conn, msg) {
  if (!conn.ready) return;
  const type = msg.c;
  if (!Object.hasOwn(PACK_POOLS, type)) return;
  const tier = Math.trunc(Number(msg.k));
  if (!Number.isFinite(tier) || tier < 0 || tier >= PACK_COSTS.length) return;
  const profile = conn.profile;
  if (tier > tierFromLife(profile.life)) return;
  const cost = packCost(type, tier);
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
  if (scrapId) removeItems(profile, scrapId, 1);
  profile.dirt += scrapCredit - cost;
  const pools = PACK_POOLS[type][poolIndex(tier)];
  const item = pools[randomInt(pools.length)];
  const isNew = !(profile.items[item] > 0);
  profile.items[item] = (profile.items[item] || 0) + 1;
  profile.opened += 1;
  sendJson(conn, {
    t: 'got', c: type, k: tier, id: item, d: profile.dirt, isNew, sc: 0,
  });
  if (scrapId) sendMe(conn, { dirt: profile.dirt, items: profile.items });
}

function handleEquip(conn, msg) {
  if (!conn.ready) return;
  const id = msg.id;
  const profile = conn.profile;
  if (id === null || id === undefined) {
    if (profile.tool === null) return;
    profile.tool = null;
    sendJson(conn, { t: 'me', me: { tool: null } });
    broadcast({ t: 'pj', p: [publicInfo(conn)] }, conn);
    return;
  }
  if (typeof id !== 'string' || !(profile.items[id] > 0)) return;
  if (id.startsWith('t_')) {
    profile.tool = profile.tool === id ? null : id;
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
    sendJson(conn, { t: 'me', me: { worn } });
    broadcast({ t: 'pj', p: [publicInfo(conn)] }, conn);
  }
}

function handlePets(conn, msg) {
  if (!conn.ready) return;
  const profile = conn.profile;
  const list = Array.isArray(msg.a)
    ? msg.a.filter((id, index, arr) => typeof id === 'string' && id.startsWith('p_') && profile.items[id] > 0 && arr.indexOf(id) === index).slice(0, 3)
    : [];
  profile.active = list;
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
  sockets.delete(conn);
  if (conn.profile) {
    conn.profile.x = conn.x;
    conn.profile.y = conn.y;
  }
  if (conn.id && players.get(conn.id) === conn) {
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
    alive: true,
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
    if (conn.closed) return;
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

server.listen(PORT, HOST, () => {
  console.log(`Dirtillion community server: http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}/`);
  console.log('WebSocket: /ws, /ws/<region> | Health: /healthz');
});

function shutdown() {
  for (const conn of [...sockets]) closeSocket(conn, 1001, 'Server shutting down');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
