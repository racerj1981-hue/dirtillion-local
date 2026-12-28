(() => {
  const CSS = `
    .btn.big.local-servers-btn {
      position: fixed; top: calc(10px + var(--sat) + 66px); left: 10px; z-index: 3;
      color: var(--fg); text-decoration: none;
    }
    .local-servers-btn svg { width: 33px; height: 33px; display: block; }
    .local-change-server {
      position: fixed; left: 50%; bottom: max(42px, env(safe-area-inset-bottom, 0px)); transform: translateX(-50%);
      z-index: 60; display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 9px 20px 11px;
      color: var(--txt, #eef2ff); text-decoration: none; cursor: pointer; line-height: 1; font-size: 19px;
      background: linear-gradient(#5664a8 0 2px, #39447e 2px 50%, #2e376a 50% calc(100% - 3px), #1a2048 calc(100% - 3px));
      clip-path: polygon(0 3px, 3px 3px, 3px 0, calc(100% - 3px) 0, calc(100% - 3px) 3px, 100% 3px, 100% calc(100% - 3px), calc(100% - 3px) calc(100% - 3px), calc(100% - 3px) 100%, 3px 100%, 3px calc(100% - 3px), 0 calc(100% - 3px));
      box-shadow: inset 0 0 0 2px #0a0d1c; filter: drop-shadow(0 4px 0 rgba(4, 6, 16, .45));
    }
    .local-change-server:hover { filter: brightness(1.12) drop-shadow(0 4px 0 rgba(4, 6, 16, .45)); }
    .local-change-server span { color: #ffcc4d; }
    .local-change-server small { font-size: 14px; color: var(--txt2, #9aa6d6); }
    #loading.out .local-change-server { opacity: 0; pointer-events: none; visibility: hidden; }
    @media (max-width: 820px) {
      .btn.big.local-servers-btn { top: calc(6px + var(--sat) + 50px); left: calc(6px + var(--sal)); }
      .local-servers-btn svg { width: 24px; height: 24px; }
      .local-change-server { font-size: 16px; padding: 7px 16px 9px; }
    }
    @media (max-width: 699px) and (orientation: portrait) {
      .btn.big.local-servers-btn {
        position: fixed; top: 40%; left: calc(2px + var(--sal));
        width: 44px; min-width: 44px; height: 44px; padding: 0 8px 3px;
      }
    }
    @media (max-height: 500px) and (orientation: landscape) {
      .btn.big.local-servers-btn { top: calc(5px + var(--sat) + 41px); left: calc(6px + var(--sal)); }
      .local-servers-btn svg { width: 19px; height: 19px; }
    }
  `;

  const ICON = '<svg viewBox="0 0 16 16" aria-hidden="true" shape-rendering="crispEdges">'
    + '<path fill="currentColor" d="M2 1h12v1h1v5h-1v1H2V7H1V2h1V1zm1 2v3h10V3H3zm0 7h12v1h1v5h-1v1H2v-1H1v-5h1v-1zm1 2v3h10v-3H3zM4 4h2v1H4V4zm0 8h2v1H4v-1zm6-8h2v1h-2V4zm0 8h2v1h-2v-1z"/>'
    + '</svg>';

  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  const topLeft = document.getElementById('top-left');
  if (topLeft && !document.getElementById('local-servers-btn')) {
    const link = document.createElement('a');
    link.id = 'local-servers-btn';
    link.className = 'btn big local-servers-btn';
    link.href = '/servers';
    link.title = 'Servers';
    link.setAttribute('aria-label', 'Servers');
    link.innerHTML = ICON;
    topLeft.appendChild(link);
  }

  const loading = document.getElementById('loading');
  if (loading && !document.getElementById('local-loading-servers')) {
    const link = document.createElement('a');
    link.id = 'local-loading-servers';
    link.className = 'local-change-server';
    link.href = '/servers';
    const label = document.createElement('span');
    label.textContent = 'Change server';
    const name = document.createElement('small');
    name.textContent = 'Servers';
    link.append(label, name);
    loading.appendChild(link);
  }

  fetch('/__servers', { cache: 'no-store' })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      const current = data?.servers?.find((entry) => entry.id === window.__DT_SERVER__);
      if (!current) return;
      const button = document.getElementById('local-servers-btn');
      if (button) {
        button.title = `Servers (current: ${current.name})`;
        button.setAttribute('aria-label', button.title);
      }
      const loadingName = document.querySelector('#local-loading-servers small');
      if (loadingName) loadingName.textContent = current.name;
    })
    .catch(() => {});
})();
