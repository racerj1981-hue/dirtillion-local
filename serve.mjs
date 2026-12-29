import { createServer as createHttpServer, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { connect as netConnect, isIP } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const HOST = '127.0.0.1';
const PORT = Number(process.env.DIRTILLION_PORT || 8080);
const SERVERS_FILE = path.resolve(ROOT, process.env.DIRTILLION_SERVERS || 'servers.json');
const CONNECT_TIMEOUT_MS = 15000;
const SERVER_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
};

// Only public site files and the local selector assets are served.
// This keeps .git, servers.json, custom-server, and other project files private.
const LOCAL_FILES = new Set([
  '/about/index.html',
  '/local/boot.js',
  '/local/ui.js',
  '/local/servers.html',
  '/style.css',
  '/main.js',
  '/spritework.js',
  '/voice.js',
  '/manifest.webmanifest',
  '/robots.txt',
]);

function resolveLocalFile(pathname) {
  if (LOCAL_FILES.has(pathname)) return path.join(ROOT, pathname.slice(1));
  if (pathname.startsWith('/assets/') || pathname.startsWith('/flags/')) {
    const baseName = pathname.startsWith('/assets/') ? 'assets' : 'flags';
    const base = path.resolve(ROOT, baseName);
    const file = path.resolve(ROOT, `.${pathname}`);
    return file.startsWith(base + path.sep) ? file : null;
  }
  return null;
}

const REQUEST_HEADERS_TO_STRIP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade', 'cookie',
  'forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto',
  'x-real-ip', 'cf-connecting-ip', 'cf-ipcountry', 'true-client-ip',
  'x-dt-server',
]);

function normalizeServer(entry, index) {
  if (!entry || typeof entry !== 'object') {
    throw new Error(`servers[${index}] must be an object.`);
  }
  const id = String(entry.id ?? '').trim();
  if (!SERVER_ID_RE.test(id)) {
    throw new Error(`servers[${index}].id must use 1-32 lowercase letters, digits, "_" or "-".`);
  }
  const name = String(entry.name ?? '').trim();
  if (!name || name.length > 60) {
    throw new Error(`servers[${index}].name must be 1-60 characters.`);
  }

  let parsed;
  try {
    parsed = new URL(String(entry.url ?? ''));
  } catch {
    throw new Error(`servers[${index}].url is not a valid URL.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`servers[${index}].url must start with http:// or https://.`);
  }
  if (!parsed.hostname) {
    throw new Error(`servers[${index}].url must include a host name.`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`servers[${index}].url must not include a username or password.`);
  }
  if (parsed.search || parsed.hash) {
    throw new Error(`servers[${index}].url must not include a query string or hash.`);
  }

  const secure = parsed.protocol === 'https:';
  const port = parsed.port ? Number(parsed.port) : (secure ? 443 : 80);
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
  const pathPrefix = parsed.pathname.replace(/\/+$/, '');
  return {
    id,
    name,
    displayUrl: parsed.origin + pathPrefix,
    secure,
    hostname,
    port,
    hostHeader: parsed.host,
    origin: parsed.origin,
    pathPrefix,
    official: id === 'official',
    autostart: entry.autostart === true,
  };
}

function loadServers() {
  let raw;
  try {
    raw = JSON.parse(readFileSync(SERVERS_FILE, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot read ${SERVERS_FILE}: ${error.message}`);
  }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.servers) || raw.servers.length === 0) {
    throw new Error(`${SERVERS_FILE} must contain a non-empty "servers" array.`);
  }

  const list = raw.servers.map(normalizeServer);
  const byId = new Map();
  for (const server of list) {
    if (byId.has(server.id)) throw new Error(`Duplicate server id "${server.id}" in ${SERVERS_FILE}.`);
    byId.set(server.id, server);
  }
  const defaultId = String(process.env.DIRTILLION_DEFAULT_SERVER || raw.default || list[0].id);
  if (!byId.has(defaultId)) throw new Error(`Default server "${defaultId}" is not in ${SERVERS_FILE}.`);
  return { list, byId, defaultId };
}

let SERVER_CONFIG;
try {
  SERVER_CONFIG = loadServers();
} catch (error) {
  console.error(`Server config error: ${error.message}`);
  process.exit(1);
}

// ----- bundled server management -------------------------------------------
// A server entry with "autostart": true is started with serve.mjs when its URL
// is a local http:// address. The default server list uses the official server.

const managedServers = new Map();
let stoppingSite = false;

function loopbackHost(server) {
  return server.hostname === '::1' ? '::1' : '127.0.0.1';
}

function canAutostart(server) {
  return server.autostart
    && !server.secure
    && !server.pathPrefix
    && (server.hostname === '127.0.0.1' || server.hostname === 'localhost' || server.hostname === '::1');
}

function requestJson(host, port, pathname, { method = 'GET', headers = {}, timeoutMs = 800 } = {}) {
  return new Promise((resolve) => {
    let req;
    try {
      req = httpRequest({ hostname: host, port, path: pathname, method, headers, timeout: timeoutMs }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { if (body.length < 8192) body += chunk; });
        res.on('end', () => {
          let value = null;
          try { value = JSON.parse(body); } catch {}
          resolve({ status: res.statusCode || 0, value });
        });
      });
    } catch {
      resolve({ status: 0, value: null });
      return;
    }
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve({ status: 0, value: null }));
    req.end();
  });
}

async function fetchBundledHealth(server, timeoutMs = 800) {
  const host = loopbackHost(server);
  const { status, value } = await requestJson(host, server.port, '/healthz', { timeoutMs });
  return status === 200 && value && value.ok === true ? value : null;
}

function bindChildLogs(child, id, onErrorLine) {
  for (const [stream, isError] of [[child.stdout, false], [child.stderr, true]]) {
    if (!stream) continue;
    let buffered = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      buffered += chunk;
      let index;
      while ((index = buffered.indexOf('\n')) >= 0) {
        const line = buffered.slice(0, index).replace(/\r$/, '');
        buffered = buffered.slice(index + 1);
        if (!line) continue;
        if (isError && onErrorLine) onErrorLine(line);
        (isError ? process.stderr : process.stdout).write(`[${id}] ${line}\n`);
      }
      if (buffered.length > 4000) buffered = buffered.slice(-4000);
    });
  }
}

function scheduleRestart(server, entry) {
  if (entry.stopping || stoppingSite || entry.restartTimer) return;
  const now = Date.now();
  if (now - (entry.lastRestartAt || 0) > 60000) entry.attempts = 0;
  entry.attempts = (entry.attempts || 0) + 1;
  entry.lastRestartAt = now;
  if (entry.attempts > 5) {
    console.error(`[servers] ${server.id} keeps stopping. Automatic restart was stopped.`);
    return;
  }
  const delay = Math.min(10000, 500 * (2 ** (entry.attempts - 1)));
  entry.restartTimer = setTimeout(async () => {
    entry.restartTimer = null;
    if (entry.stopping || stoppingSite) return;
    console.log(`[servers] Restarting ${server.name}...`);
    try {
      await startManagedServer(server, entry);
    } catch (error) {
      console.error(`[servers] Restart failed: ${error.message}`);
      scheduleRestart(server, entry);
    }
  }, delay);
}

function startManagedServer(server, entry) {
  return new Promise((resolve, reject) => {
    const host = loopbackHost(server);
    const token = randomBytes(24).toString('hex');
    const script = path.join(ROOT, 'custom-server', 'server.mjs');
    const env = { ...process.env, PORT: String(server.port), HOST: host, DIRTILLION_CONTROL_TOKEN: token };
    let child;
    try {
      child = spawn(process.execPath, [script], {
        cwd: ROOT,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      reject(error);
      return;
    }
    entry.child = child;
    entry.token = token;
    entry.host = host;
    let lastError = '';
    let exited = false;
    bindChildLogs(child, server.id, (line) => { lastError = line; });
    child.on('error', (error) => {
      lastError = error.message;
    });
    child.on('exit', (code, signal) => {
      exited = true;
      if (entry.child === child) entry.child = null;
      if (entry.stopping || stoppingSite) return;
      console.error(`[servers] ${server.id} stopped unexpectedly (${signal || `code ${code}`}).`);
      scheduleRestart(server, entry);
    });

    const deadline = Date.now() + 15000;
    const poll = async () => {
      if (exited) {
        reject(new Error(`Bundled server "${server.id}" stopped before it was ready.${lastError ? ` ${lastError}` : ''}`));
        return;
      }
      const health = await fetchBundledHealth(server, 700);
      if (health && health.ok) {
        console.log(`[servers] ${server.name} is running at ${server.displayUrl}`);
        resolve(child);
        return;
      }
      if (Date.now() > deadline) {
        reject(new Error(`Bundled server "${server.id}" did not answer /healthz within 15 seconds.`));
        return;
      }
      setTimeout(poll, 150);
    };
    setTimeout(poll, 120);
  });
}

async function ensureAutostartServer(server) {
  if (!server.autostart) return;
  if (!canAutostart(server)) {
    console.warn(`[servers] Cannot autostart "${server.id}": autostart needs a local http:// URL with no path.`);
    return;
  }
  const health = await fetchBundledHealth(server, 700);
  if (health && health.ok) {
    console.log(`[servers] ${server.name} is already running at ${server.displayUrl}`);
    return;
  }
  let entry = managedServers.get(server.id);
  if (!entry) {
    entry = { child: null, token: '', host: loopbackHost(server), restartTimer: null, attempts: 0, lastRestartAt: 0, stopping: false };
    managedServers.set(server.id, entry);
  }
  await startManagedServer(server, entry);
}

async function startAutostartServers() {
  for (const server of SERVER_CONFIG.list) {
    if (!server.autostart) continue;
    try {
      await ensureAutostartServer(server);
    } catch (error) {
      console.error(`[servers] ${error.message}`);
      await stopManagedServers();
      process.exit(1);
    }
  }
}

function requestBundledStop(entry, server) {
  return new Promise((resolve) => {
    const req = httpRequest({
      hostname: entry.host || loopbackHost(server),
      port: server.port,
      path: '/__shutdown',
      method: 'POST',
      headers: { 'x-dirtillion-token': entry.token || '', 'content-length': '0' },
      timeout: 1500,
    }, (res) => {
      res.resume();
      res.on('end', resolve);
      res.on('error', resolve);
    });
    req.on('timeout', () => { req.destroy(); resolve(); });
    req.on('error', resolve);
    req.end();
  });
}

async function stopManagedServers() {
  stoppingSite = true;
  const waits = [];
  for (const server of SERVER_CONFIG.list) {
    const entry = managedServers.get(server.id);
    if (!entry) continue;
    if (entry.restartTimer) {
      clearTimeout(entry.restartTimer);
      entry.restartTimer = null;
    }
    entry.stopping = true;
    const child = entry.child;
    if (!child || child.exitCode !== null) continue;
    waits.push(new Promise((resolve) => {
      let done = false;
      const timers = [];
      const finish = () => {
        if (done) return;
        done = true;
        for (const timer of timers) clearTimeout(timer);
        resolve();
      };
      child.once('exit', finish);
      timers.push(setTimeout(() => {
        if (!done) {
          try { child.kill(); } catch {}
        }
      }, 2500));
      timers.push(setTimeout(finish, 7000));
      void requestBundledStop(entry, server);
    }));
  }
  await Promise.all(waits);
}

function isBackendPath(pathname) {
  return pathname === '/room'
    || pathname.startsWith('/api/')
    || pathname.startsWith('/replay/');
}

function parseCookies(header) {
  const cookies = {};
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(value);
    } catch {
      cookies[key] = value;
    }
  }
  return cookies;
}

function selectServer(req, pinnedId) {
  const pinned = pinnedId ? SERVER_CONFIG.byId.get(String(pinnedId)) : null;
  if (pinned) return pinned;
  const chosen = parseCookies(req.headers.cookie).dt_server;
  return SERVER_CONFIG.byId.get(chosen) || SERVER_CONFIG.byId.get(SERVER_CONFIG.defaultId);
}

function sendText(res, status, body, headers = {}) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', ...headers });
  res.end(body);
}

function sendJson(res, status, value, headers = {}) {
  const body = Buffer.from(JSON.stringify(value));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(body);
}

function writeRawResponse(socket, status, statusText, body) {
  if (socket.destroyed) return;
  const payload = Buffer.from(body);
  socket.end(
    `HTTP/1.1 ${status} ${statusText}\r\n`
    + 'Connection: close\r\n'
    + 'Content-Type: text/plain; charset=utf-8\r\n'
    + `Content-Length: ${payload.length}\r\n`
    + '\r\n'
    + payload,
  );
}

function rejectWebSocket(socket, status, statusText, body) {
  socket.on('error', () => {});
  writeRawResponse(socket, status, statusText, body);
}

function handleSelectServer(req, res) {
  let body = '';
  let tooLarge = false;
  req.setEncoding('utf8');
  req.on('data', (chunk) => {
    if (tooLarge) return;
    body += chunk;
    if (body.length > 8192) {
      tooLarge = true;
      body = '';
    }
  });
  req.on('error', () => res.destroy());
  req.on('end', () => {
    if (tooLarge) {
      sendText(res, 413, 'Request is too large.');
      return;
    }
    let id;
    try {
      id = JSON.parse(body).id;
    } catch {
      id = new URLSearchParams(body).get('id');
    }
    const server = SERVER_CONFIG.byId.get(String(id || ''));
    if (!server) {
      sendText(res, 400, 'Unknown server. Open /servers for the list.');
      return;
    }
    res.writeHead(303, {
      location: '/',
      'set-cookie': `dt_server=${encodeURIComponent(server.id)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`,
      'cache-control': 'no-store',
    });
    res.end();
  });
}

function serveGameHtml(req, res, server) {
  let gameHtml;
  try {
    // Read the page per request so a running server picks up a mirror update.
    gameHtml = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  } catch (error) {
    console.error(`Cannot read index.html: ${error.message}`);
    sendText(res, 500, 'Cannot read the game page.');
    return;
  }
  const boot = [
    `<script>window.__DT_SERVER__=${JSON.stringify(server.id)};</script>`,
    '<style>[hidden]{display:none!important}</style>',
    '<script src="/local/boot.js"></script>',
    ...(SERVER_CONFIG.list.length > 1 ? ['<script src="/local/ui.js" defer></script>'] : []),
  ].join('\n');
  const html = gameHtml.includes('</head>')
    ? gameHtml.replace('</head>', () => `${boot}\n</head>`)
    : gameHtml;
  const body = Buffer.from(html);
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-cache',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

function proxyHttp(req, res, server, url) {
  const headers = { ...req.headers };
  for (const name of REQUEST_HEADERS_TO_STRIP) delete headers[name];
  headers.host = server.hostHeader;
  if (headers.origin) headers.origin = server.origin;
  if (headers.referer) headers.referer = `${server.origin}${server.pathPrefix}/`;

  const options = {
    hostname: server.hostname,
    port: server.port,
    method: req.method,
    path: server.pathPrefix + url.pathname + url.search,
    headers,
  };
  if (server.secure && !isIP(server.hostname)) options.servername = server.hostname;

  const requestFn = server.secure ? httpsRequest : httpRequest;
  const upstreamReq = requestFn(options, (upstreamRes) => {
    res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
    upstreamRes.pipe(res);
    upstreamRes.on('error', () => res.destroy());
  });

  upstreamReq.setTimeout(CONNECT_TIMEOUT_MS, () => {
    upstreamReq.destroy(new Error('upstream timeout'));
  });
  upstreamReq.on('error', (error) => {
    if (res.destroyed) return;
    console.error(`[proxy ${server.id}] ${req.method} ${url.pathname}: ${error.message}`);
    if (res.headersSent) res.destroy();
    else sendText(res, 502, 'The selected server is not reachable.');
  });
  res.on('close', () => {
    if (!res.writableEnded) upstreamReq.destroy();
  });
  req.on('aborted', () => upstreamReq.destroy());
  req.pipe(upstreamReq);
}

function proxyWebSocket(req, clientSocket, head) {
  if (req.method !== 'GET') {
    rejectWebSocket(clientSocket, 405, 'Method Not Allowed', 'Method not allowed');
    return;
  }
  let url;
  try {
    url = new URL(req.url || '/ws', 'http://localhost');
  } catch {
    rejectWebSocket(clientSocket, 400, 'Bad Request', 'Bad request');
    return;
  }
  if (url.pathname !== '/ws' && !url.pathname.startsWith('/ws/')) {
    rejectWebSocket(clientSocket, 404, 'Not Found', 'Not found');
    return;
  }
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    rejectWebSocket(clientSocket, 400, 'Bad Request', 'WebSocket key required');
    return;
  }

  const pageServer = url.searchParams.get('dt_server');
  url.searchParams.delete('dt_server');
  const server = selectServer(req, pageServer);
  const upstreamPath = server.pathPrefix + url.pathname + url.search;
  let upstream;
  try {
    if (server.secure) {
      const options = {
        host: server.hostname,
        port: server.port,
        ALPNProtocols: ['http/1.1'],
      };
      if (!isIP(server.hostname)) options.servername = server.hostname;
      upstream = tlsConnect(options);
    } else {
      upstream = netConnect({ host: server.hostname, port: server.port });
    }
  } catch (error) {
    console.error(`[ws ${server.id}] ${url.pathname}: ${error.message}`);
    rejectWebSocket(clientSocket, 502, 'Bad Gateway', 'The selected server is not reachable.');
    return;
  }

  let handshakeDone = false;
  let failed = false;
  let tunneling = false;
  let handshakeBuffer = Buffer.alloc(0);
  let timer = null;

  const failHandshake = (status, statusText, message) => {
    if (handshakeDone || failed) return;
    failed = true;
    handshakeDone = true;
    clearTimeout(timer);
    upstream.removeAllListeners();
    upstream.on('error', () => {});
    upstream.destroy();
    writeRawResponse(clientSocket, status, statusText, message);
  };
  const closeBoth = () => {
    clearTimeout(timer);
    clientSocket.destroy();
    upstream.destroy();
  };
  const clientGone = () => {
    if (failed) return;
    clearTimeout(timer);
    upstream.destroy();
  };

  clientSocket.on('error', clientGone);
  clientSocket.on('close', clientGone);
  upstream.on('error', (error) => {
    if (handshakeDone) {
      closeBoth();
    } else {
      console.error(`[ws ${server.id}] ${url.pathname}: ${error.message}`);
      failHandshake(502, 'Bad Gateway', 'The selected server is not reachable.');
    }
  });
  upstream.on('close', () => {
    if (tunneling) clientSocket.destroy();
    else if (!handshakeDone) failHandshake(502, 'Bad Gateway', 'The selected server closed the connection.');
  });

  timer = setTimeout(() => {
    failHandshake(504, 'Gateway Timeout', 'The selected server did not answer.');
  }, CONNECT_TIMEOUT_MS);

  const onConnected = () => {
    if (handshakeDone) return;
    const lines = [
      `GET ${upstreamPath} HTTP/1.1`,
      `Host: ${server.hostHeader}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Key: ${key}`,
      `Sec-WebSocket-Version: ${req.headers['sec-websocket-version'] || '13'}`,
    ];
    if (req.headers['sec-websocket-extensions']) {
      lines.push(`Sec-WebSocket-Extensions: ${req.headers['sec-websocket-extensions']}`);
    }
    if (req.headers['sec-websocket-protocol']) {
      lines.push(`Sec-WebSocket-Protocol: ${req.headers['sec-websocket-protocol']}`);
    }
    lines.push(`Origin: ${server.origin}`);
    lines.push(`User-Agent: ${req.headers['user-agent'] || 'Dirtillion-local-mirror'}`);
    lines.push('', '');
    upstream.write(lines.join('\r\n'));
  };
  upstream.on(server.secure ? 'secureConnect' : 'connect', onConnected);

  const onUpstreamData = (chunk) => {
    handshakeBuffer = Buffer.concat([handshakeBuffer, chunk]);
    const end = handshakeBuffer.indexOf('\r\n\r\n');
    if (end === -1) {
      if (handshakeBuffer.length > 65536) {
        failHandshake(502, 'Bad Gateway', 'Invalid WebSocket response from the selected server.');
      }
      return;
    }

    const responseHead = handshakeBuffer.subarray(0, end).toString('latin1');
    const statusLine = responseHead.split('\r\n')[0] || '';
    const upgraded = /^HTTP\/1\.[01] 101(?:\s|$)/.test(statusLine);
    handshakeDone = true;
    clearTimeout(timer);
    upstream.pause();
    upstream.removeListener('data', onUpstreamData);
    clientSocket.setNoDelay(true);
    upstream.setNoDelay(true);

    if (!upgraded) {
      clientSocket.write(handshakeBuffer);
      upstream.pipe(clientSocket);
      upstream.resume();
      return;
    }

    tunneling = true;
    clientSocket.write(handshakeBuffer);
    if (head?.length) upstream.write(head);
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
    upstream.resume();
  };
  upstream.on('data', onUpstreamData);
}

async function handleHttp(req, res) {
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
  } catch {
    sendText(res, 400, 'Bad request');
    return;
  }

  if (url.pathname === '/__servers') {
    if (req.method !== 'GET') {
      res.setHeader('allow', 'GET');
      sendText(res, 405, 'Method not allowed');
      return;
    }
    const current = selectServer(req);
    sendJson(res, 200, {
      current: current.id,
      default: SERVER_CONFIG.defaultId,
      servers: SERVER_CONFIG.list.map((entry) => ({
        id: entry.id,
        name: entry.name,
        url: entry.displayUrl,
        official: entry.official,
        isDefault: entry.id === SERVER_CONFIG.defaultId,
        active: entry.id === current.id,
      })),
    });
    return;
  }

  if (url.pathname === '/__servers/select') {
    if (req.method !== 'POST') {
      res.setHeader('allow', 'POST');
      sendText(res, 405, 'Method not allowed');
      return;
    }
    handleSelectServer(req, res);
    return;
  }

  if (isBackendPath(url.pathname)) {
    proxyHttp(req, res, selectServer(req, req.headers['x-dt-server']), url);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('allow', 'GET, HEAD');
    sendText(res, 405, 'Method not allowed');
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    sendText(res, 400, 'Bad request');
    return;
  }

  if (pathname === '/') pathname = '/index.html';
  else if (pathname === '/about') pathname = '/about/index.html';
  else if (pathname === '/servers' || pathname === '/servers/') pathname = '/local/servers.html';
  else if (pathname.endsWith('/')) pathname += 'index.html';

  if (pathname === '/index.html') {
    serveGameHtml(req, res, selectServer(req));
    return;
  }

  const filePath = resolveLocalFile(pathname);
  if (!filePath) {
    sendText(res, 404, 'Not found');
    return;
  }

  let info;
  try {
    info = await stat(filePath);
  } catch {
    sendText(res, 404, 'Not found');
    return;
  }
  if (!info.isFile()) {
    sendText(res, 404, 'Not found');
    return;
  }

  res.writeHead(200, {
    'content-type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
    'content-length': info.size,
    'cache-control': 'no-cache',
    'x-content-type-options': 'nosniff',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(filePath).on('error', () => res.destroy()).pipe(res);
}

const server = createHttpServer((req, res) => {
  handleHttp(req, res).catch((error) => {
    console.error('[http]', error.message);
    if (!res.headersSent) sendText(res, 500, 'Server error');
    else res.destroy();
  });
});

server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => {});
  try {
    proxyWebSocket(req, socket, head);
  } catch (error) {
    console.error('[ws] upgrade error:', error.message);
    rejectWebSocket(socket, 500, 'Internal Server Error', 'Internal server error');
  }
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Try: DIRTILLION_PORT=${PORT + 1} bun serve.mjs`);
  } else {
    console.error(error.message);
  }
  process.exit(1);
});

await startAutostartServers();

server.listen(PORT, HOST, () => {
  console.log(`Dirtillion local copy: http://${HOST}:${PORT}/`);
  console.log(`Servers: ${SERVER_CONFIG.list.map((entry) => entry.id).join(', ')} (default: ${SERVER_CONFIG.defaultId})`);
});

let closingSite = false;
async function shutdownSite(signal) {
  if (closingSite) return;
  closingSite = true;
  console.log(`Stopping Dirtillion local copy (${signal})...`);
  server.close();
  await stopManagedServers();
  process.exit(0);
}
process.on('SIGINT', () => { void shutdownSite('SIGINT'); });
process.on('SIGTERM', () => { void shutdownSite('SIGTERM'); });
