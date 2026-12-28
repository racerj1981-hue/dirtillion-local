(() => {
  const serverId = window.__DT_SERVER__;
  if (!serverId) return;

  const TOKEN_KEY = 'dt.token';
  const scopedKey = `${TOKEN_KEY}.${serverId}`;
  const rawGet = Storage.prototype.getItem;
  const rawSet = Storage.prototype.setItem;
  const rawRemove = Storage.prototype.removeItem;

  function keyFor(key) {
    return key === TOKEN_KEY ? scopedKey : key;
  }

  Storage.prototype.getItem = function (key) {
    const value = rawGet.call(this, keyFor(key));
    if (value !== null || key !== TOKEN_KEY || serverId !== 'official') return value;
    const legacy = rawGet.call(this, TOKEN_KEY);
    if (legacy !== null) {
      rawSet.call(this, scopedKey, legacy);
      rawRemove.call(this, TOKEN_KEY);
    }
    return legacy;
  };

  Storage.prototype.setItem = function (key, value) {
    return rawSet.call(this, keyFor(key), value);
  };

  Storage.prototype.removeItem = function (key) {
    return rawRemove.call(this, keyFor(key));
  };

  function isBackend(pathname) {
    return pathname === '/room'
      || pathname.startsWith('/api/')
      || pathname.startsWith('/replay/');
  }

  function pinTarget(url, protocols) {
    try {
      const target = new URL(String(url), location.href);
      return target.host === location.host && protocols.includes(target.protocol) && isBackend(target.pathname)
        ? target
        : null;
    } catch {
      return null;
    }
  }

  const rawFetch = window.fetch;
  window.fetch = function (input, init) {
    if (typeof Request !== 'undefined' && input instanceof Request) {
      const target = pinTarget(input.url, ['http:', 'https:']);
      if (target) {
        const headers = new Headers(init?.headers || input.headers);
        headers.set('x-dt-server', serverId);
        input = new Request(input, { ...(init || {}), headers });
      }
    } else {
      const rawUrl = typeof input === 'string' || input instanceof URL ? input : null;
      const target = rawUrl === null ? null : pinTarget(rawUrl, ['http:', 'https:']);
      if (target) {
        const headers = new Headers(init?.headers);
        headers.set('x-dt-server', serverId);
        init = { ...(init || {}), headers };
      }
    }
    return rawFetch.call(this, input, init);
  };

  const rawOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    const result = rawOpen.call(this, method, url, ...rest);
    if (pinTarget(url, ['http:', 'https:'])) {
      try {
        this.setRequestHeader('x-dt-server', serverId);
      } catch {}
    }
    return result;
  };

  const rawWebSocket = window.WebSocket;
  function PageWebSocket(url, protocols) {
    let target = url;
    try {
      const parsed = new URL(String(url), location.href);
      if (parsed.host === location.host && (parsed.protocol === 'ws:' || parsed.protocol === 'wss:')
          && (parsed.pathname === '/ws' || parsed.pathname.startsWith('/ws/'))) {
        parsed.searchParams.set('dt_server', serverId);
        target = parsed.href;
      }
    } catch {}
    return protocols === undefined ? new rawWebSocket(target) : new rawWebSocket(target, protocols);
  }
  PageWebSocket.prototype = rawWebSocket.prototype;
  Object.setPrototypeOf(PageWebSocket, rawWebSocket);
  window.WebSocket = PageWebSocket;
})();
