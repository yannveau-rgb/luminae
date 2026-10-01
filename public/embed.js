/**
 * Luminae — script d'intégration pour sites tiers.
 *
 * Usage (une ligne, avant </body>) :
 *   <script src="https://luminae.vercel.app/embed.js"
 *           data-luminae-src="https://luminae.vercel.app"></script>
 *
 * Injecte un bouton flottant qui ouvre le widget de chat (/widget) dans une
 * iframe. Inclut déclencheurs proactifs e-commerce et synchronisation SPA.
 */
(function () {
  'use strict';

  if (window.__luminaeEmbedLoaded) return;
  window.__luminaeEmbedLoaded = true;

  var script = document.currentScript;
  var base =
    (script && script.getAttribute('data-luminae-src')) ||
    (script && script.src ? new URL(script.src).origin : window.location.origin);
  base = base.replace(/\/+$/, '');

  var accent = (script && script.getAttribute('data-accent')) || '#0B7A6E';
  var isOpen = false;
  var lastUrl = window.location.href;

  // ── Styles ────────────────────────────────────────────────────────────────
  var style = document.createElement('style');
  style.textContent =
    '#luminae-launcher{position:fixed;bottom:20px;right:20px;width:56px;height:56px;border:0;border-radius:50%;' +
    'background:' + accent + ';color:#fff;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,.18);z-index:2147483000;' +
    'display:flex;align-items:center;justify-content:center;transition:transform .15s ease,opacity .15s ease}' +
    '#luminae-launcher:hover{transform:scale(1.06)}' +
    '#luminae-launcher svg{width:26px;height:26px}' +
    '#luminae-frame{position:fixed;bottom:88px;right:20px;width:390px;height:640px;max-width:calc(100vw - 40px);' +
    'max-height:calc(100vh - 120px);border:0;border-radius:24px;overflow:hidden;box-shadow:0 12px 40px rgba(0,0,0,.22);' +
    'z-index:2147483000;background:#fff;opacity:0;transform:translateY(12px) scale(.98);pointer-events:none;' +
    'transition:opacity .18s ease,transform .18s ease}' +
    '#luminae-frame.luminae-open{opacity:1;transform:none;pointer-events:auto}' +
    '#luminae-bubble{position:fixed;bottom:86px;right:24px;background:#fff;color:#0f172a;padding:12px 14px;' +
    'border-radius:18px;box-shadow:0 10px 30px rgba(0,0,0,.16);border:1px solid rgba(0,0,0,.08);font-family:system-ui,-apple-system,sans-serif;' +
    'font-size:12.5px;line-height:1.4;max-width:260px;z-index:2147482999;cursor:pointer;opacity:0;transform:translateY(8px) scale(.95);' +
    'transition:opacity .25s ease,transform .25s ease;display:flex;align-items:start;gap:8px}' +
    '#luminae-bubble.luminae-bubble-show{opacity:1;transform:none}' +
    '#luminae-bubble:hover{transform:translateY(-2px);box-shadow:0 14px 34px rgba(0,0,0,.2)}' +
    '#luminae-bubble-close{background:none;border:none;color:#94a3b8;cursor:pointer;font-size:14px;padding:0 2px;line-height:1}' +
    '#luminae-bubble-close:hover{color:#0f172a}' +
    '#luminae-laser{position:fixed;width:24px;height:24px;pointer-events:none;z-index:2147483002;' +
    'transform:translate(-50%,-50%);transition:top .08s ease-out,left .08s ease-out;display:none}' +
    '#luminae-laser-dot{width:16px;height:16px;background:#ef4444;border-radius:50%;box-shadow:0 0 0 4px rgba(239,68,68,.3),0 0 16px rgba(239,68,68,.8);margin:4px auto}' +
    '#luminae-laser-label{position:absolute;top:22px;left:50%;transform:translateX(-50%);background:#0f172a;color:#fff;font-size:10px;' +
    'padding:2px 6px;border-radius:6px;white-space:nowrap;font-family:system-ui,-apple-system,sans-serif;pointer-events:none;box-shadow:0 2px 6px rgba(0,0,0,.3)}' +
    '#luminae-cobrowse-bar{position:fixed;top:0;left:0;right:0;background:#0f172a;color:#fff;z-index:2147483001;' +
    'display:none;align-items:center;justify-content:space-between;padding:8px 16px;font-family:system-ui,-apple-system,sans-serif;' +
    'font-size:12.5px;box-shadow:0 4px 20px rgba(0,0,0,.25);border-bottom:2px solid ' + accent + '}' +
    '#luminae-cobrowse-bar button{background:#ef4444;color:#fff;border:none;border-radius:8px;padding:5px 12px;font-weight:600;' +
    'cursor:pointer;font-size:11.5px;transition:background .15s ease}' +
    '#luminae-cobrowse-bar button:hover{background:#dc2626}' +
    '@media (max-width:480px){#luminae-frame{bottom:0;right:0;width:100vw;height:100dvh;max-width:100vw;max-height:100dvh;border-radius:0}}';
  document.head.appendChild(style);

  // ── Iframe du widget ──────────────────────────────────────────────────────
  var frame = document.createElement('iframe');
  frame.id = 'luminae-frame';
  frame.title = 'Assistant Luminae';
  frame.setAttribute('allow', 'clipboard-write');
  frame.src = base + '/widget';

  // ── Bulle d'accroche proactive (Trigger) ──────────────────────────────────
  var bubble = document.createElement('div');
  bubble.id = 'luminae-bubble';
  bubble.innerHTML =
    '<span>👋 <strong>Besoin d’aide ou d’un conseil ?</strong> Notre équipe et l’IA sont là pour vous répondre !</span>' +
    '<button id="luminae-bubble-close" aria-label="Fermer">✕</button>';

  var bubbleShown = false;
  function showProactiveBubble(text) {
    if (isOpen || bubbleShown || sessionStorage.getItem('luminae_bubble_dismissed')) return;
    if (text) {
      bubble.querySelector('span').innerHTML = text;
    }
    bubbleShown = true;
    bubble.classList.add('luminae-bubble-show');
  }

  function hideProactiveBubble(e) {
    if (e) e.stopPropagation();
    bubble.classList.remove('luminae-bubble-show');
    sessionStorage.setItem('luminae_bubble_dismissed', '1');
  }

  bubble.addEventListener('click', function (e) {
    if (e.target && e.target.id === 'luminae-bubble-close') {
      hideProactiveBubble(e);
      return;
    }
    hideProactiveBubble();
    toggle();
  });

  // Déclenchement automatique après 18s ou sur pages chaudes (panier, tarifs)
  setTimeout(function () {
    var path = window.location.pathname.toLowerCase();
    if (path.includes('panier') || path.includes('cart') || path.includes('checkout')) {
      showProactiveBubble('🛒 <strong>Une question sur votre commande ?</strong> Profitez de notre assistance en direct !');
    } else if (path.includes('tarif') || path.includes('pricing')) {
      showProactiveBubble('💡 <strong>Besoin d’un conseil sur nos formules ?</strong> Discutez avec notre équipe.');
    } else {
      showProactiveBubble();
    }
  }, 18000);

  // ── Bouton flottant ───────────────────────────────────────────────────────
  var launcher = document.createElement('button');
  launcher.id = 'luminae-launcher';
  launcher.type = 'button';
  launcher.setAttribute('aria-label', 'Ouvrir le chat');
  var ICON_CHAT =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  var ICON_CLOSE =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  launcher.innerHTML = ICON_CHAT;

  function sendInit() {
    try {
      frame.contentWindow.postMessage(
        { type: 'luminae:init', href: window.location.href, title: document.title },
        base
      );
    } catch (e) {}
  }

  function sendNavigation(href, title) {
    try {
      frame.contentWindow.postMessage(
        { type: 'luminae:navigation', href: href, title: title || document.title },
        base
      );
    } catch (e) {}
  }

  function checkUrlChange() {
    if (window.location.href !== lastUrl) {
      lastUrl = window.location.href;
      sendNavigation(lastUrl, document.title);
    }
  }

  var origPushState = history.pushState;
  if (origPushState) {
    history.pushState = function () {
      origPushState.apply(this, arguments);
      setTimeout(checkUrlChange, 60);
    };
  }

  var origReplaceState = history.replaceState;
  if (origReplaceState) {
    history.replaceState = function () {
      origReplaceState.apply(this, arguments);
      setTimeout(checkUrlChange, 60);
    };
  }

  window.addEventListener('popstate', checkUrlChange);
  window.addEventListener('hashchange', checkUrlChange);
  setInterval(checkUrlChange, 1500);

  function toggle() {
    isOpen = !isOpen;
    if (isOpen) hideProactiveBubble();
    frame.classList.toggle('luminae-open', isOpen);
    launcher.innerHTML = isOpen ? ICON_CLOSE : ICON_CHAT;
    launcher.setAttribute('aria-label', isOpen ? 'Fermer le chat' : 'Ouvrir le chat');
    if (isOpen) {
      sendInit();
      sendNavigation(window.location.href, document.title);
    }
  }

  launcher.addEventListener('click', toggle);
  frame.addEventListener('load', function () {
    sendInit();
    if (isOpen) sendNavigation(window.location.href, document.title);
  });

  // ── Assistance en direct / Co-navigation (DOM Co-browsing RGPD) ────────
  var laser = document.createElement('div');
  laser.id = 'luminae-laser';
  laser.innerHTML = '<div id="luminae-laser-dot"></div><div id="luminae-laser-label">Conseiller</div>';

  var cobrowseBar = document.createElement('div');
  cobrowseBar.id = 'luminae-cobrowse-bar';
  cobrowseBar.innerHTML =
    '<span>🤝 <strong>Assistance en direct active</strong> avec votre conseiller Luminae (co-navigation)</span>' +
    '<button type="button" id="luminae-cobrowse-stop">Arrêter l’assistance</button>';

  var isCobrowsing = false;
  var scrollDebounceTimer = null;

  function stopCobrowse() {
    if (!isCobrowsing) return;
    isCobrowsing = false;
    laser.style.display = 'none';
    cobrowseBar.style.display = 'none';
    try {
      frame.contentWindow.postMessage({ type: 'luminae:cobrowse_stop_from_host' }, base);
    } catch (e) {}
  }

  cobrowseBar.querySelector('#luminae-cobrowse-stop').addEventListener('click', stopCobrowse);

  function sendViewportSync() {
    if (!isCobrowsing) return;
    try {
      frame.contentWindow.postMessage(
        {
          type: 'luminae:cobrowse_viewport_sync',
          scrollX: window.scrollX || window.pageXOffset || 0,
          scrollY: window.scrollY || window.pageYOffset || 0,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          docWidth: document.documentElement.scrollWidth,
          docHeight: document.documentElement.scrollHeight,
          url: window.location.href,
          title: document.title
        },
        base
      );
    } catch (e) {}
  }

  window.addEventListener('scroll', function () {
    if (!isCobrowsing) return;
    if (scrollDebounceTimer) clearTimeout(scrollDebounceTimer);
    scrollDebounceTimer = setTimeout(sendViewportSync, 30);
  }, { passive: true });

  window.addEventListener('resize', function () {
    if (isCobrowsing) sendViewportSync();
  }, { passive: true });

  window.addEventListener('message', function (e) {
    if (!e.data || typeof e.data !== 'object') return;
    // Vérification de provenance : accepter soit la fenêtre iframe source, soit l'origine correspondante
    var isFromWidget = (frame && e.source === frame.contentWindow) || (e.origin && base && (e.origin === base || base.indexOf(e.origin) === 0));
    if (!isFromWidget) return;

    if (e.data.type === 'luminae:cobrowse_start') {
      isCobrowsing = true;
      cobrowseBar.style.display = 'flex';
      sendViewportSync();
    } else if (e.data.type === 'luminae:cobrowse_stop') {
      isCobrowsing = false;
      laser.style.display = 'none';
      cobrowseBar.style.display = 'none';
    } else if (e.data.type === 'luminae:cobrowse_cursor') {
      if (!isCobrowsing) return;
      var cx = (e.data.x / 100) * window.innerWidth;
      var cy = (e.data.y / 100) * window.innerHeight;
      laser.style.left = cx + 'px';
      laser.style.top = cy + 'px';
      laser.style.display = 'block';
      if (e.data.agent_name) {
        var label = laser.querySelector('#luminae-laser-label');
        if (label) label.textContent = e.data.agent_name;
      }
    } else if (e.data.type === 'luminae:cobrowse_click') {
      if (!isCobrowsing) return;
      var clickX = (e.data.x / 100) * window.innerWidth;
      var clickY = (e.data.y / 100) * window.innerHeight;
      laser.style.left = clickX + 'px';
      laser.style.top = clickY + 'px';
      laser.style.display = 'block';

      // Effet visuel d'onde de clic pour guider le regard du visiteur
      var pulse = document.createElement('div');
      pulse.style.position = 'fixed';
      pulse.style.left = clickX + 'px';
      pulse.style.top = clickY + 'px';
      pulse.style.width = '36px';
      pulse.style.height = '36px';
      pulse.style.borderRadius = '50%';
      pulse.style.border = '2px solid #ef4444';
      pulse.style.background = 'rgba(239,68,68,0.2)';
      pulse.style.transform = 'translate(-50%, -50%) scale(0.5)';
      pulse.style.transition = 'transform 0.4s ease-out, opacity 0.4s ease-out';
      pulse.style.zIndex = '2147483003';
      pulse.style.pointerEvents = 'none';
      document.body.appendChild(pulse);
      requestAnimationFrame(function () {
        pulse.style.transform = 'translate(-50%, -50%) scale(1.6)';
        pulse.style.opacity = '0';
      });
      setTimeout(function () {
        if (pulse.parentNode) pulse.parentNode.removeChild(pulse);
      }, 450);
    }
  });

  function mount() {
    document.body.appendChild(frame);
    document.body.appendChild(bubble);
    document.body.appendChild(launcher);
    document.body.appendChild(laser);
    document.body.appendChild(cobrowseBar);
  }
  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount);
})();
