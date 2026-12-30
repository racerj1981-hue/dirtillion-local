// Runs before main.js on the GitHub Pages copy only.
// GitHub Pages serves files and nothing else, so this file points the game to the real
// official Dirtillion server. The local copy (serve.mjs) does not use this file.
(() => {
  const OFFICIAL_ORIGIN = 'https://dirtillion.com';
  const OFFICIAL_WS_ORIGIN = 'wss://dirtillion.com';
  const currentScript = document.currentScript;
  const BASE = currentScript ? new URL('./', currentScript.src).pathname : '/';

  // Replays need files that the official server does not let other sites read.
  // Open replay links on the official site, where the replay viewer runs as usual.
  if (new URLSearchParams(location.search).get('replay')) {
    location.replace(`${OFFICIAL_ORIGIN}/${location.search}${location.hash}`);
    return;
  }

  // The game builds its WebSocket address from the page address. Send /ws to the
  // official server instead. The server accepts this connection (it does not check Origin).
  const NativeWebSocket = window.WebSocket;
  function mapWebSocketUrl(url) {
    try {
      const target = new URL(String(url), location.href);
      if (target.host === location.host && (target.pathname === '/ws' || target.pathname.startsWith('/ws/'))) {
        return `${OFFICIAL_WS_ORIGIN}${target.pathname}${target.search}`;
      }
    } catch {
      // Keep the original value so the native constructor reports a bad URL.
    }
    return url;
  }
  function PagesWebSocket(url, protocols) {
    if (protocols === undefined) return new NativeWebSocket(mapWebSocketUrl(url));
    return new NativeWebSocket(mapWebSocketUrl(url), protocols);
  }
  PagesWebSocket.prototype = NativeWebSocket.prototype;
  for (const key of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) {
    PagesWebSocket[key] = NativeWebSocket[key];
  }
  window.WebSocket = PagesWebSocket;

  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    let target;
    try {
      const source = typeof input === 'string' || input instanceof URL ? input : input?.url;
      target = new URL(source, location.href);
    } catch {
      return nativeFetch(input, init);
    }
    if (target.host !== location.host) return nativeFetch(input, init);

    // The official /room endpoint does not allow cross-site reads. The server still
    // decides who can enter, so let the retry loop try the WebSocket again.
    if (target.pathname === '/room') {
      return Promise.resolve(new Response(JSON.stringify({ room: true, wait: 10 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }));
    }

    // Error reports are fire-and-forget: send them to the official server without CORS.
    if (target.pathname === '/api/err') {
      const options = { ...(init || {}), mode: 'no-cors' };
      return nativeFetch(`${OFFICIAL_ORIGIN}${target.pathname}${target.search}`, options);
    }

    return nativeFetch(input, init);
  };

  // Links the game builds in chat (such as /about or a replay link) use paths from the
  // site root. Move them under the Pages base path as soon as they appear, and again just
  // before the browser follows them. Links that already include the base path stay as-is.
  const fixLink = (link) => {
    const href = link.getAttribute('href');
    if (href && href.startsWith('/') && !href.startsWith('//') && !href.startsWith(BASE)) {
      link.setAttribute('href', `${BASE}${href.slice(1)}`);
    }
  };
  const fixEventLink = (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (link) fixLink(link);
  };
  document.addEventListener('click', fixEventLink, true);
  document.addEventListener('auxclick', fixEventLink, true);
  new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches('a[href]')) fixLink(node);
        for (const link of node.querySelectorAll('a[href]')) fixLink(link);
      }
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
