import { createServer as createHttpServer, request as httpsRequest } from 'node:https';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { connect as netConnect, isIP } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const HOST = process.env.DIRTILLION_HOST || '127.0.0.1';
const PORT = Number(process.env.DIRTILLION_PORT || 8080);
const CONNECT_TIMEOUT_MS = 15000;

// All game, account, shop, chat, and replay traffic goes to the real server.
const UPSTREAM = new URL('https://dirtillion.com');
const UPSTREAM_HOSTNAME = UPSTREAM.hostname;
const UPSTREAM_PORT = 443;
const UPSTREAM_HOST_HEADER = UPSTREAM.host;
const UPSTREAM_ORIGIN = UPSTREAM.origin;

const MIME = {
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

// Only routes and files that the live site serves are available.
// This keeps project files such as .git, mirror-manifest.json, and serve.mjs private.
const PAGE_ROUTES = new Map([
  ['/', 'index.html'],
  ['/index.html', 'index.html'],
  ['/about', 'about/index.html'],
]);
const STATIC_FILES = new Set([
  '/style.css',
  '/main.js',
  '/spritework.js',
  '/voice.js',
  '/manifest.webmanifest',
  '/robots.txt',
]);

function resolveLocalFile(pathname) {
  if (PAGE_ROUTES.has(pathname)) return path.join(ROOT, PAGE_ROUTES.get(pathname));
  if (STATIC_FILES.has(pathname)) return path.join(ROOT, pathname.slice(1));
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
]);

function isBackendPath(pathname) {
  return pathname === '/room'
    || pathname.startsWith('/api/')
    || pathname.startsWith('/replay/');
}

function sendText(res, status, body) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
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

function proxyHttp(req, res, url) {
  const headers = { ...req.headers };
  for (const name of REQUEST_HEADERS_TO_STRIP) delete headers[name];
  headers.host = UPSTREAM_HOST_HEADER;
  if (headers.origin) headers.origin = UPSTREAM_ORIGIN;
  if (headers.referer) headers.referer = `${UPSTREAM_ORIGIN}/`;

  const options = {
    hostname: UPSTREAM_HOSTNAME,
    port: UPSTREAM_PORT,
    method: req.method,
    path: url.pathname + url.search,
    headers,
  };
  if (!isIP(UPSTREAM_HOSTNAME)) options.servername = UPSTREAM_HOSTNAME;

  const upstreamReq = httpsRequest(options, (upstreamRes) => {
    res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
    upstreamRes.pipe(res);
    upstreamRes.on('error', () => res.destroy());
  });

  upstreamReq.setTimeout(CONNECT_TIMEOUT_MS, () => {
    upstreamReq.destroy(new Error('upstream timeout'));
  });
  upstreamReq.on('error', (error) => {
    if (res.destroyed) return;
    console.error(`[proxy] ${req.method} ${url.pathname}: ${error.message}`);
    if (res.headersSent) res.destroy();
    else sendText(res, 502, 'The Dirtillion server is not reachable.');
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

  let upstream;
  try {
    const options = {
      host: UPSTREAM_HOSTNAME,
      port: UPSTREAM_PORT,
      ALPNProtocols: ['http/1.1'],
    };
    if (!isIP(UPSTREAM_HOSTNAME)) options.servername = UPSTREAM_HOSTNAME;
    upstream = tlsConnect(options);
  } catch (error) {
    console.error(`[ws] ${url.pathname}: ${error.message}`);
    rejectWebSocket(clientSocket, 502, 'Bad Gateway', 'The Dirtillion server is not reachable.');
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
    failed = true;
    handshakeDone = true;
    clearTimeout(timer);
    upstream.removeAllListeners();
    upstream.on('error', () => {});
    upstream.destroy();
  };

  clientSocket.on('error', clientGone);
  clientSocket.on('close', clientGone);
  upstream.on('error', (error) => {
    if (handshakeDone) {
      closeBoth();
    } else {
      console.error(`[ws] ${url.pathname}: ${error.message}`);
      failHandshake(502, 'Bad Gateway', 'The Dirtillion server is not reachable.');
    }
  });
  upstream.on('close', () => {
    if (tunneling) clientSocket.destroy();
    else if (!handshakeDone) failHandshake(502, 'Bad Gateway', 'The Dirtillion server closed the connection.');
  });

  timer = setTimeout(() => {
    failHandshake(504, 'Gateway Timeout', 'The Dirtillion server did not answer.');
  }, CONNECT_TIMEOUT_MS);

  const onConnected = () => {
    if (handshakeDone) return;
    const lines = [
      `GET ${url.pathname}${url.search} HTTP/1.1`,
      `Host: ${UPSTREAM_HOST_HEADER}`,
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
    lines.push(`Origin: ${UPSTREAM_ORIGIN}`);
    lines.push(`User-Agent: ${req.headers['user-agent'] || 'Dirtillion-local-mirror'}`);
    lines.push('', '');
    upstream.write(lines.join('\r\n'));
  };
  upstream.on('secureConnect', onConnected);

  const onUpstreamData = (chunk) => {
    handshakeBuffer = Buffer.concat([handshakeBuffer, chunk]);
    const end = handshakeBuffer.indexOf('\r\n\r\n');
    if (end === -1) {
      if (handshakeBuffer.length > 65536) {
        failHandshake(502, 'Bad Gateway', 'Invalid WebSocket response from the Dirtillion server.');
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

  if (isBackendPath(url.pathname)) {
    proxyHttp(req, res, url);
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

server.listen(PORT, HOST, () => {
  console.log(`Dirtillion local copy: http://${HOST}:${PORT}/`);
  console.log(`Game server: ${UPSTREAM_ORIGIN} (official)`);
});

let closing = false;
function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log(`Stopping Dirtillion local copy (${signal})...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
  server.closeAllConnections?.();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
