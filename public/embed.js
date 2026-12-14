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

  var siteKey = ((script && script.getAttribute('data-luminae-key')) || '').trim();
  var rawAccent = (script && script.getAttribute('data-accent')) || '#0B7A6E';
  var accent = /^#[0-9a-fA-F]{6}$/.test(rawAccent.trim()) ? rawAccent.trim() : '#0B7A6E';
  var expectedOrigin = window.location.origin;
  try {
    expectedOrigin = new URL(base).origin;
  } catch (e) {}

  var isOpen = false;
  var lastUrl = window.location.href;

  // ── Tampon circulaire léger pour le diagnostic technique 1-clic (RGPD) ───
  // Stocke localement les 15 dernières erreurs JS et requêtes HTTP >= 400.
  // Rien n'est envoyé tant que le visiteur n'accepte pas explicitement.
  var diagConsoleErrors = [];
  var diagNetworkErrors = [];
  window.addEventListener('error', function (ev) {
    try {
      diagConsoleErrors.push({
        message: String(ev.message || 'Erreur JS').slice(0, 260),
        source: String(ev.filename || '').slice(0, 180),
        at: new Date().toISOString()
      });
      if (diagConsoleErrors.length > 15) diagConsoleErrors.shift();
    } catch (e) {}
  });
  window.addEventListener('unhandledrejection', function (ev) {
    try {
      var reason = ev.reason ? (ev.reason.message || String(ev.reason)) : 'Promesse rejetée';
      diagConsoleErrors.push({
        message: String(reason).slice(0, 260),
        source: 'unhandledrejection',
        at: new Date().toISOString()
      });
      if (diagConsoleErrors.length > 15) diagConsoleErrors.shift();
    } catch (e) {}
  });
  if (typeof window.fetch === 'function') {
    var origFetch = window.fetch;
    window.fetch = function () {
      var args = arguments;
      var reqUrl = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
      var reqMethod = (args[1] && args[1].method) || (args[0] && args[0].method) || 'GET';
      return origFetch.apply(this, args).then(function (res) {
        if (res && res.status >= 400) {
          try {
            var u = new URL(reqUrl, window.location.href);
            diagNetworkErrors.push({
              method: String(reqMethod).toUpperCase().slice(0, 10),
              url: (u.origin + u.pathname).slice(0, 220),
              status: res.status,
              at: new Date().toISOString()
            });
            if (diagNetworkErrors.length > 15) diagNetworkErrors.shift();
          } catch (e) {}
        }
        return res;
      });
    };
  }

  // ── Styles (Design System « Lumen ») ──────────────────────────────────────
  var style = document.createElement('style');
  style.textContent =
    '#luminae-launcher{position:fixed;bottom:20px;right:20px;width:56px;height:56px;border:0;border-radius:50%;' +
    'background:' + accent + ';color:#fff;cursor:pointer;box-shadow:0 8px 24px rgba(8,22,36,.22);z-index:2147483000;' +
    'display:flex;align-items:center;justify-content:center;transition:transform .15s ease,opacity .15s ease}' +
    '#luminae-launcher:hover{transform:scale(1.06)}' +
    '#luminae-launcher:focus-visible{outline:2px solid #2FC6D4;outline-offset:2px}' +
    '#luminae-launcher svg{width:26px;height:26px}' +
    '#luminae-frame{position:fixed;bottom:88px;right:20px;width:390px;height:640px;max-width:calc(100vw - 40px);' +
    'max-height:calc(100vh - 120px);border:0;border-radius:24px;overflow:hidden;box-shadow:0 12px 40px rgba(8,22,36,.22);' +
    'z-index:2147483000;background:#fff;opacity:0;visibility:hidden;transform:translateY(12px) scale(.98);pointer-events:none;' +
    'transition:opacity .18s ease,transform .18s ease,visibility .18s ease}' +
    '#luminae-frame.luminae-open{opacity:1;visibility:visible;transform:none;pointer-events:auto}' +
    '#luminae-bubble{position:fixed;bottom:86px;right:24px;background:#fff;color:#0F2233;padding:12px 14px;' +
    'border-radius:18px;box-shadow:0 10px 30px rgba(8,22,36,.16);border:1px solid #DCE5EB;font-family:system-ui,-apple-system,sans-serif;' +
    'font-size:12.5px;line-height:1.4;max-width:260px;z-index:2147482999;cursor:pointer;opacity:0;visibility:hidden;transform:translateY(8px) scale(.95);' +
    'pointer-events:none;transition:opacity .25s ease,transform .25s ease,visibility .25s ease;display:flex;align-items:start;gap:8px}' +
    '#luminae-bubble.luminae-bubble-show{opacity:1;visibility:visible;transform:none;pointer-events:auto}' +
    '#luminae-bubble:hover{transform:translateY(-2px);box-shadow:0 14px 34px rgba(8,22,36,.2)}' +
    '#luminae-bubble:focus-visible{outline:2px solid ' + accent + ';outline-offset:2px}' +
    '#luminae-bubble-close{background:none;border:none;color:#5A7794;cursor:pointer;font-size:14px;padding:0 2px;line-height:1}' +
    '#luminae-bubble-close:hover{color:#0F2233}' +
    '#luminae-laser{position:fixed;left:0;top:0;width:24px;height:24px;pointer-events:none;z-index:2147483002;' +
    'will-change:transform;transition:transform .08s ease-out;display:none}' +
    '#luminae-laser-dot{width:16px;height:16px;background:#E25C4A;border-radius:50%;box-shadow:0 0 0 4px rgba(226,92,74,.3),0 0 16px rgba(226,92,74,.8);margin:4px auto}' +
    '#luminae-laser-label{position:absolute;top:22px;left:50%;transform:translateX(-50%);background:#081624;color:#fff;font-size:10px;' +
    'padding:2px 6px;border-radius:6px;white-space:nowrap;font-family:system-ui,-apple-system,sans-serif;pointer-events:none;box-shadow:0 2px 6px rgba(8,22,36,.3)}' +
    '#luminae-cobrowse-frame{position:fixed;inset:0;pointer-events:none;z-index:2147482998;display:none;' +
    'box-shadow:inset 0 0 0 3px #0E8C7D}' +
    '#luminae-cobrowse-bar{position:fixed;top:0;left:0;right:0;background:#081624;color:#fff;z-index:2147483001;' +
    'display:none;align-items:center;justify-content:space-between;padding:8px 16px;font-family:system-ui,-apple-system,sans-serif;' +
    'font-size:12.5px;box-shadow:0 4px 20px rgba(8,22,36,.25);border-bottom:2px solid ' + accent + '}' +
    '#luminae-cobrowse-bar button{background:#E25C4A;color:#fff;border:none;border-radius:8px;padding:5px 12px;font-weight:600;' +
    'cursor:pointer;font-size:11.5px;transition:background .15s ease}' +
    '#luminae-cobrowse-bar button:hover{background:#C7452F}' +
    '@media (max-width:480px){' +
    '#luminae-frame{bottom:0;right:0;width:100vw;height:100dvh;max-width:100vw;max-height:100dvh;border-radius:0}' +
    '#luminae-launcher.luminae-launcher-open{display:none}' +
    '}';
  document.head.appendChild(style);

  // ── Iframe du widget ──────────────────────────────────────────────────────
  var frame = document.createElement('iframe');
  frame.id = 'luminae-frame';
  frame.title = 'Assistant Luminae';
  frame.setAttribute('allow', 'clipboard-write; microphone; camera; display-capture; autoplay');
  frame.src = base + '/widget?embed=1' + (siteKey ? '&key=' + encodeURIComponent(siteKey) : '');

  // ── Bulle d'accroche proactive (Trigger) ──────────────────────────────────
  var bubble = document.createElement('div');
  bubble.id = 'luminae-bubble';
  bubble.setAttribute('role', 'button');
  bubble.setAttribute('tabindex', '0');
  bubble.setAttribute('aria-label', 'Ouvrir l’assistant de discussion');

  var bubbleTextSpan = document.createElement('span');
  bubbleTextSpan.textContent = '👋 Besoin d’aide ou d’un conseil ? Notre équipe et l’IA sont là pour vous répondre !';
  var bubbleCloseBtn = document.createElement('button');
  bubbleCloseBtn.id = 'luminae-bubble-close';
  bubbleCloseBtn.type = 'button';
  bubbleCloseBtn.setAttribute('aria-label', 'Fermer la bulle d’aide');
  bubbleCloseBtn.textContent = '✕';
  bubble.appendChild(bubbleTextSpan);
  bubble.appendChild(bubbleCloseBtn);

  var bubbleShown = false;
  var pageLoadedAt = Date.now();
  function showProactiveBubble(text, suggestedPrompt) {
    try {
      if (isOpen || bubbleShown || sessionStorage.getItem('luminae_bubble_dismissed')) return;
    } catch (e) {
      if (isOpen || bubbleShown) return;
    }
    if (text && typeof text === 'string') {
      bubbleTextSpan.textContent = text;
    }
    if (suggestedPrompt && typeof suggestedPrompt === 'string') {
      bubbleTextSpan.setAttribute('data-prompt', suggestedPrompt);
    } else {
      bubbleTextSpan.removeAttribute('data-prompt');
    }
    bubbleShown = true;
    bubble.classList.add('luminae-bubble-show');
  }

  function hideProactiveBubble(e) {
    if (e) e.stopPropagation();
    bubble.classList.remove('luminae-bubble-show');
    try {
      sessionStorage.setItem('luminae_bubble_dismissed', '1');
    } catch (err) {}
  }

  function openFromProactiveBubble() {
    var promptHint = bubbleTextSpan.getAttribute('data-prompt') || '';
    var greetingText = bubbleTextSpan.textContent || '';
    hideProactiveBubble();
    if (!isOpen) toggle();
    try {
      frame.contentWindow.postMessage(
        {
          type: 'luminae:proactive_open',
          greeting: greetingText,
          suggestedPrompt: promptHint,
          href: window.location.href
        },
        expectedOrigin
      );
    } catch (err) {}
  }

  bubble.addEventListener('click', function (e) {
    if (e.target && e.target.id === 'luminae-bubble-close') {
      hideProactiveBubble(e);
      return;
    }
    openFromProactiveBubble();
  });

  bubble.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openFromProactiveBubble();
    } else if (e.key === 'Escape') {
      hideProactiveBubble(e);
    }
  });

  // 1. Déclenchement temporel intelligent selon le contexte de la page
  var defaultTriggerTimer = setTimeout(function () {
    var path = window.location.pathname.toLowerCase();
    if (path.includes('panier') || path.includes('cart') || path.includes('checkout')) {
      showProactiveBubble(
        '🛒 Une question sur votre commande ou la livraison ? Notre équipe vous répond en direct !',
        'J’ai une question concernant mon panier / ma commande'
      );
    } else if (path.includes('tarif') || path.includes('pricing') || path.includes('devis')) {
      showProactiveBubble(
        '💡 Besoin d’aide pour choisir la formule adaptée ? Discutez avec nous.',
        'Pouvez-vous me conseiller sur vos formules et tarifs ?'
      );
    } else {
      showProactiveBubble(
        '👋 Besoin d’aide ou d’un conseil ? Notre équipe et l’IA sont là pour vous répondre !',
        'Bonjour, j’aimerais avoir un renseignement'
      );
    }
  }, 18000);

  // 2. Détection d'intention de sortie (Exit-Intent Desktop) après au moins 5s sur la page
  document.addEventListener('mouseout', function (e) {
    if (isOpen || bubbleShown) return;
    if (Date.now() - pageLoadedAt < 5000) return;
    var to = e.relatedTarget || e.toElement;
    if (!to && e.clientY <= 8) {
      var path = window.location.pathname.toLowerCase();
      if (path.includes('panier') || path.includes('cart') || path.includes('checkout')) {
        showProactiveBubble(
          '⏳ Un doute avant de valider votre panier ? Posez-nous votre question en 1 clic !',
          'J’hésite avant de finaliser ma commande, pouvez-vous m’aider ?'
        );
      } else if (path.includes('tarif') || path.includes('pricing') || path.includes('devis')) {
        showProactiveBubble(
          '👋 Vous repartez déjà ? Demandez une démo ou un conseil personnalisé en 30 secondes.',
          'Je souhaiterais obtenir des précisions sur vos offres'
        );
      } else {
        showProactiveBubble(
          'Vous n’avez pas trouvé ce que vous cherchiez ? Posez votre question à notre assistant !',
          'Je cherche une information précise sur votre site'
        );
      }
    }
  });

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

  function sendVisibility(open) {
    try {
      frame.contentWindow.postMessage({ type: 'luminae:visibility', open: Boolean(open) }, expectedOrigin);
    } catch (e) {}
  }

  function sendInit() {
    try {
      frame.contentWindow.postMessage(
        { type: 'luminae:init', href: window.location.href, title: document.title, open: isOpen, siteKey: siteKey || null },
        expectedOrigin
      );
    } catch (e) {}
  }

  function sendNavigation(href, title) {
    try {
      frame.contentWindow.postMessage(
        { type: 'luminae:navigation', href: href, title: title || document.title },
        expectedOrigin
      );
    } catch (e) {}
  }

  function checkUrlChange() {
    if (window.location.href !== lastUrl) {
      lastUrl = window.location.href;
      sendNavigation(lastUrl, document.title);
      // Application monopage : la nouvelle page doit être recapturée, sinon le
      // conseiller garde la maquette de la page précédente.
      if (isCobrowsing) setTimeout(sendViewportSync, 250);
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
    launcher.classList.toggle('luminae-launcher-open', isOpen);
    launcher.innerHTML = isOpen ? ICON_CLOSE : ICON_CHAT;
    launcher.setAttribute('aria-label', isOpen ? 'Fermer le chat' : 'Ouvrir le chat');
    sendVisibility(isOpen);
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
    '<span><strong>Assistance en direct active</strong> avec votre conseiller Luminae (co-navigation)</span>' +
    '<button type="button" id="luminae-cobrowse-stop">Arrêter l’assistance</button>';

  var cobrowseCanvas = document.createElement('canvas');
  cobrowseCanvas.id = 'luminae-cobrowse-canvas';
  cobrowseCanvas.setAttribute('aria-hidden', 'true');
  cobrowseCanvas.style.cssText =
    'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483002;display:none;';

  var cobrowseNavToast = document.createElement('div');
  cobrowseNavToast.id = 'luminae-cobrowse-nav-toast';
  cobrowseNavToast.style.cssText =
    'position:fixed;top:52px;left:50%;transform:translateX(-50%);z-index:2147483004;display:none;' +
    'align-items:center;gap:10px;background:#081624;color:#fff;padding:10px 14px;border-radius:12px;' +
    'box-shadow:0 12px 30px rgba(8,22,36,0.35);font-family:system-ui,-apple-system,sans-serif;font-size:12px;max-width:92vw;';

  function resizeCobrowseCanvas() {
    cobrowseCanvas.width = window.innerWidth;
    cobrowseCanvas.height = window.innerHeight;
  }

  function clearCobrowseCanvas() {
    var ctx = cobrowseCanvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, cobrowseCanvas.width, cobrowseCanvas.height);
  }

  var isCobrowsing = false;
  var scrollDebounceTimer = null;
  var proactiveTimers = [];

  function stopCobrowse() {
    if (!isCobrowsing) return;
    isCobrowsing = false;
    unwatchMutations();
    laser.style.display = 'none';
    cobrowseBar.style.display = 'none';
    cobrowseFrame.style.display = 'none';
    cobrowseCanvas.style.display = 'none';
    cobrowseNavToast.style.display = 'none';
    clearCobrowseCanvas();
    try {
      frame.contentWindow.postMessage({ type: 'luminae:cobrowse_stop_from_host' }, expectedOrigin);
    } catch (e) {}
  }

  cobrowseBar.querySelector('#luminae-cobrowse-stop').addEventListener('click', stopCobrowse);

  // Miroir de src/lib/cobrowse.ts (isSensitiveField) : sous-chaînes distinctives
  // sur l'identifiant collé, sigles courts seulement en mots entiers (« exp »
  // ne doit pas masquer « Exporter », « tel » pas « Hôtel »).
  var SENSITIVE_SUBSTRINGS = [
    'password', 'passwd', 'motdepasse', 'secret', 'cardnumber', 'creditcard', 'debitcard',
    'cartebancaire', 'cartebleue', 'cartedecredit', 'numerodecarte', 'numerocarte',
    'cryptogramme', 'codedesecurite', 'codesecurite', 'securitycode', 'dateexpiration',
    'dateexp', 'expirationdate', 'expirydate', 'securitesociale', 'numerosecu',
    'numerodesecu', 'codepin', 'onetimecode', 'ccnumber', 'ccexp', 'cccsc', 'ccname',
    'cctype', 'iban', 'token', 'telephone'
  ];
  var SENSITIVE_WORDS = {
    password: 1, passwd: 1, pwd: 1, mdp: 1, secret: 1, card: 1, carte: 1, cb: 1, cvv: 1, cvc: 1,
    ccv: 1, cvn: 1, csc: 1, exp: 1, expiry: 1, expiration: 1, token: 1, ssn: 1, iban: 1, rib: 1,
    bic: 1, otp: 1, pin: 1, '2fa': 1, secu: 1, nir: 1, phone: 1, tel: 1, telephone: 1, mobile: 1,
    email: 1, mail: 1
  };
  function isSensitiveIdent(raw) {
    if (!raw) return false;
    var plain = String(raw);
    try {
      plain = plain.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    } catch (e) {}
    plain = plain.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
    var glued = plain.replace(/[^a-z0-9]/g, '');
    for (var i = 0; i < SENSITIVE_SUBSTRINGS.length; i++) {
      if (glued.indexOf(SENSITIVE_SUBSTRINGS[i]) !== -1) return true;
    }
    var words = plain.split(/[^a-z0-9]+/);
    for (var j = 0; j < words.length; j++) {
      if (SENSITIVE_WORDS[words[j]] === 1) return true;
    }
    return false;
  }

  function isSensitiveDomField(el) {
    var type = (el.getAttribute('type') || '').toLowerCase();
    if (type === 'password' || type === 'hidden' || type === 'email' || type === 'tel') return true;
    var ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (/(^|\s)cc-|current-password|new-password|one-time-code/.test(ac)) return true;
    return (
      isSensitiveIdent(el.id || '') ||
      isSensitiveIdent(el.getAttribute('name') || '') ||
      isSensitiveIdent(el.getAttribute('placeholder') || '') ||
      isSensitiveIdent(el.getAttribute('aria-label') || '')
    );
  }

  // Un clic à distance ne doit jamais soumettre un formulaire ni toucher un
  // formulaire de paiement ou de mot de passe : le pointeur reste affiché, le
  // clic est ignoré.
  function isRemoteClickForbidden(el) {
    if (!el || !el.closest) return true;
    var tag = (el.tagName || '').toLowerCase();
    var type = (el.getAttribute('type') || '').toLowerCase();
    if (type === 'submit' || type === 'image' || type === 'reset') return true;
    if (tag === 'button' && (type === '' || type === 'submit') && el.closest('form')) return true;
    var form = el.closest('form');
    if (form) {
      if (form.querySelector('input[type="password"]')) return true;
      var fields = form.querySelectorAll('input, select, textarea');
      for (var i = 0; i < fields.length; i++) {
        var ac = (fields[i].getAttribute('autocomplete') || '').toLowerCase();
        if (/(^|\s)cc-|current-password|new-password|one-time-code/.test(ac)) return true;
        if (isSensitiveIdent((fields[i].id || '') + ' ' + (fields[i].getAttribute('name') || ''))) return true;
      }
      if (isSensitiveIdent(form.id || '') || isSensitiveIdent(form.getAttribute('action') || '')) return true;
    }
    return false;
  }

  function captureDomWireframe() {
    var summary = [];
    try {
      var vw = window.innerWidth || 1280;
      var vh = window.innerHeight || 800;
      var nodes = document.querySelectorAll(
        'header, nav, section, article, form, [role="alert"], h1, h2, h3, h4, p, button, a, input, select, textarea, [role="button"]'
      );
      for (var i = 0; i < nodes.length && summary.length < 85; i++) {
        var el = nodes[i];
        if (
          el.id === 'luminae-frame' ||
          el.id === 'luminae-launcher' ||
          el.id === 'luminae-cobrowse-bar' ||
          el.id === 'luminae-cobrowse-frame' ||
          el.id === 'luminae-laser' ||
          el.id === 'luminae-bubble' ||
          el.id === 'luminae-proactive-bubble' ||
          el.closest('#luminae-cobrowse-bar') ||
          el.closest('#luminae-bubble') ||
          el.closest('#luminae-proactive-bubble')
        ) {
          continue;
        }
        var rect = el.getBoundingClientRect();
        if (rect.width < 12 || rect.height < 10) continue;
        if (rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw) continue;

        var cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') < 0.05) continue;

        var tag = (el.tagName || 'div').toLowerCase();
        var isContainerTag = tag === 'header' || tag === 'nav' || tag === 'section' || tag === 'article' || tag === 'form';
        var hasStructuredChild = !isContainerTag && Boolean(el.querySelector('h1, h2, h3, h4, p'));
        var bg = cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent' ? cs.backgroundColor : '';
        var borderW = parseFloat(cs.borderTopWidth || '0') || parseFloat(cs.borderBottomWidth || '0');
        var border = borderW > 0 && cs.borderTopColor && cs.borderTopColor !== 'rgba(0, 0, 0, 0)' ? cs.borderTopColor : '';
        var radius = Math.min(999, Math.max(0, Math.round(parseFloat(cs.borderRadius || '0') || 0)));
        var fontSize = Math.min(48, Math.max(10, Math.round(parseFloat(cs.fontSize || '14') || 14)));
        var bold = (parseInt(cs.fontWeight || '400', 10) || 400) >= 600;
        var align = cs.textAlign === 'center' ? 'center' : cs.textAlign === 'right' ? 'right' : 'left';
        var color = cs.color || '';

        var kind = 'text';
        var text = '';

        if (tag === 'input' || tag === 'textarea' || tag === 'select') {
          if (isSensitiveDomField(el)) {
            kind = 'masked';
            text = '🔒 Champ masqué (RGPD)';
          } else {
            kind = 'input';
            text = el.getAttribute('placeholder') || el.getAttribute('aria-label') || '';
          }
        } else if (isContainerTag || hasStructuredChild) {
          // Conteneur visuel (carte, section, bouton accordéon contenant h2/p) :
          // on ne duplique pas le texte des enfants, on garde seulement la surface visuelle.
          if (!bg && !border) continue;
          kind = 'card';
          text = '';
        } else if (tag === 'button' || el.getAttribute('role') === 'button') {
          kind = 'button';
          text = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 70);
        } else if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') {
          kind = 'heading';
          text = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 100);
        } else if (tag === 'a') {
          kind = 'link';
          text = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 70);
        } else {
          kind = 'text';
          text = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120);
          if (!text) continue;
        }

        summary.push({
          tag: tag,
          kind: kind,
          text: text,
          top: Math.round(rect.top),
          left: Math.round(rect.left),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          bg: bg,
          color: color,
          border: border,
          radius: radius,
          fontSize: fontSize,
          bold: bold,
          align: align
        });
      }
    } catch (e) {}
    return summary;
  }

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
          title: document.title,
          elementsSummary: captureDomWireframe()
        },
        expectedOrigin
      );
    } catch (e) {}
  }

  // Recapture quand le contenu change (onglet ouvert, formulaire déplié…),
  // limitée à une fois toutes les 1,5 s pour ne pas inonder le canal.
  var mutationObserver = null;
  var mutationTimer = null;
  function watchMutations() {
    if (mutationObserver || typeof MutationObserver === 'undefined') return;
    mutationObserver = new MutationObserver(function (records) {
      // Les mutations de nos propres éléments (laser, barre) ne comptent pas.
      var external = records.some(function (r) {
        return r.target !== laser && !laser.contains(r.target) && r.target !== cobrowseBar && !cobrowseBar.contains(r.target);
      });
      if (!external || mutationTimer) return;
      mutationTimer = setTimeout(function () {
        mutationTimer = null;
        sendViewportSync();
      }, 1500);
    });
    mutationObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'open', 'aria-expanded'] });
  }
  function unwatchMutations() {
    if (mutationObserver) mutationObserver.disconnect();
    mutationObserver = null;
    if (mutationTimer) clearTimeout(mutationTimer);
    mutationTimer = null;
  }

  window.addEventListener('scroll', function () {
    if (!isCobrowsing) return;
    if (scrollDebounceTimer) clearTimeout(scrollDebounceTimer);
    scrollDebounceTimer = setTimeout(sendViewportSync, 80);
  }, { passive: true });

  window.addEventListener('resize', function () {
    if (isCobrowsing) {
      resizeCobrowseCanvas();
      sendViewportSync();
    }
  }, { passive: true });

  var cobrowseFrame = document.createElement('div');
  cobrowseFrame.id = 'luminae-cobrowse-frame';
  cobrowseFrame.setAttribute('aria-hidden', 'true');

  // Arrêt d'urgence clavier (touche Échap) pendant une session de co-navigation.
  window.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && isCobrowsing) {
      stopCobrowse();
    }
  });

  window.addEventListener('message', function (e) {
    if (!e.data || typeof e.data !== 'object') return;
    // SEC-H03 : vérification stricte de la fenêtre source ET de l'origine exacte
    if (!frame || e.source !== frame.contentWindow || e.origin !== expectedOrigin) return;

    if (e.data.type === 'luminae:close') {
      if (isOpen) toggle();
    } else if (e.data.type === 'luminae:triggers' && Array.isArray(e.data.triggers)) {
      if (defaultTriggerTimer) {
        clearTimeout(defaultTriggerTimer);
        defaultTriggerTimer = null;
      }
      proactiveTimers.forEach(function (tm) { clearTimeout(tm); });
      proactiveTimers = [];
      var currentPath = (window.location.pathname || '/').toLowerCase();
      e.data.triggers.forEach(function (t) {
        if (!t || !t.enabled || !t.message) return;
        var rawPat = String(t.url_pattern || '*').trim().toLowerCase();
        if (rawPat === '/' && currentPath !== '/' && currentPath !== '') return;
        if (rawPat && rawPat !== '*' && rawPat !== '/') {
          var matchPattern = rawPat.replace(/\*/g, '');
          if (matchPattern && !currentPath.includes(matchPattern)) return;
        }
        var delayMs = Math.max(1, Number(t.delay_seconds) || 10) * 1000;
        var tm = setTimeout(function () {
          showProactiveBubble(String(t.message));
        }, delayMs);
        proactiveTimers.push(tm);
      });
    } else if (e.data.type === 'luminae:open') {
      // Demande de co-navigation, d'appel ou de diagnostic alors que le widget est replié.
      if (!isOpen) toggle();
    } else if (e.data.type === 'luminae:branding') {
      // Personnalisation dynamique de la bulle flottante (couleur + logo personnel)
      if (typeof e.data.accent_color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(e.data.accent_color)) {
        launcher.style.background = e.data.accent_color;
      }
      if (typeof e.data.avatar_url === 'string' && /^(https:\/\/|\/)/i.test(e.data.avatar_url.trim())) {
        var logoUrl = e.data.avatar_url.trim();
        var existingImg = launcher.querySelector('#luminae-custom-logo');
        if (!existingImg) {
          existingImg = document.createElement('img');
          existingImg.id = 'luminae-custom-logo';
          existingImg.alt = '';
          existingImg.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:9999px;display:block;pointer-events:none;';
          var firstIcon = launcher.querySelector('svg');
          if (firstIcon) firstIcon.style.display = 'none';
          launcher.insertBefore(existingImg, launcher.firstChild);
        }
        existingImg.src = logoUrl;
      }
    } else if (e.data.type === 'luminae:open_external') {
      // Ouverture au niveau top-level d'un protocole autorisé (évite le blocage iframe Chrome/Edge).
      if (e.data.url === 'ms-quick-assist:') {
        try {
          var aExt = document.createElement('a');
          aExt.href = 'ms-quick-assist:';
          aExt.style.display = 'none';
          document.body.appendChild(aExt);
          aExt.click();
          setTimeout(function () {
            if (aExt.parentNode) aExt.parentNode.removeChild(aExt);
          }, 500);
        } catch (err) {}
      }
    } else if (e.data.type === 'luminae:cobrowse_scroll') {
      if (!isCobrowsing) return;
      var dy = Math.max(-1200, Math.min(1200, Number(e.data.deltaY) || 0));
      if (dy !== 0) {
        try {
          window.scrollBy({ top: dy, behavior: 'smooth' });
          setTimeout(sendViewportSync, 260);
        } catch (err) {}
      }
    } else if (e.data.type === 'luminae:cobrowse_scroll_top') {
      if (!isCobrowsing) return;
      try {
        window.scrollTo({ top: 0, behavior: 'smooth' });
        setTimeout(sendViewportSync, 280);
      } catch (err) {}
    } else if (e.data.type === 'luminae:cobrowse_refresh') {
      if (isCobrowsing) sendViewportSync();
    } else if (e.data.type === 'luminae:cobrowse_draw') {
      if (!isCobrowsing || !Array.isArray(e.data.points) || e.data.points.length < 2) return;
      try {
        resizeCobrowseCanvas();
        cobrowseCanvas.style.display = 'block';
        var ctx = cobrowseCanvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.strokeStyle = typeof e.data.color === 'string' ? e.data.color : '#E25C4A';
          ctx.lineWidth = 4;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.shadowColor = 'rgba(8,22,36,0.35)';
          ctx.shadowBlur = 4;
          ctx.beginPath();
          e.data.points.forEach(function (pt, idx) {
            var px = (Number(pt.x) / 100) * cobrowseCanvas.width;
            var py = (Number(pt.y) / 100) * cobrowseCanvas.height;
            if (idx === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.stroke();
          ctx.restore();
        }
      } catch (err) {}
    } else if (e.data.type === 'luminae:cobrowse_clear_draw') {
      if (!isCobrowsing) return;
      clearCobrowseCanvas();
    } else if (e.data.type === 'luminae:cobrowse_fill') {
      if (!isCobrowsing || typeof e.data.value !== 'string') return;
      try {
        var fx = (Number(e.data.x) / 100) * window.innerWidth;
        var fy = (Number(e.data.y) / 100) * window.innerHeight;
        var prevPtrF = cobrowseFrame.style.pointerEvents;
        cobrowseFrame.style.pointerEvents = 'none';
        var fillTarget = document.elementFromPoint(fx, fy);
        cobrowseFrame.style.pointerEvents = prevPtrF;
        if (
          fillTarget &&
          !fillTarget.closest('#luminae-frame') &&
          !fillTarget.closest('#luminae-launcher') &&
          !fillTarget.closest('#luminae-cobrowse-bar')
        ) {
          var field = fillTarget.closest('input, textarea') || fillTarget;
          var tag = (field.tagName || '').toLowerCase();
          var inputType = (field.type || '').toLowerCase();
          if (
            (tag === 'input' || tag === 'textarea') &&
            inputType !== 'password' &&
            inputType !== 'hidden' &&
            inputType !== 'file' &&
            !isSensitiveDomField(field)
          ) {
            var proto = tag === 'textarea' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
            var desc = Object.getOwnPropertyDescriptor(proto, 'value');
            if (desc && desc.set) desc.set.call(field, e.data.value);
            else field.value = e.data.value;
            field.dispatchEvent(new Event('input', { bubbles: true }));
            field.dispatchEvent(new Event('change', { bubbles: true }));
            var oldOutline = field.style.outline;
            field.style.outline = '2px solid #0E8C7D';
            setTimeout(function () { field.style.outline = oldOutline; }, 1600);
            setTimeout(sendViewportSync, 200);
          }
        }
      } catch (err) {}
    } else if (e.data.type === 'luminae:cobrowse_navigate' && typeof e.data.url === 'string') {
      if (!isCobrowsing) return;
      try {
        var navUrl = new URL(e.data.url);
        if (navUrl.protocol === 'https:') {
          cobrowseNavToast.innerHTML = '';
          var navMsg = document.createElement('span');
          navMsg.textContent =
            (typeof e.data.label === 'string' && e.data.label.trim()
              ? e.data.label.trim() + ' : '
              : 'Votre conseiller vous propose d’ouvrir : ') +
            navUrl.hostname +
            navUrl.pathname;
          var navGo = document.createElement('button');
          navGo.type = 'button';
          navGo.textContent = 'Ouvrir';
          navGo.style.cssText =
            'background:#0E8C7D;color:#fff;border:0;border-radius:8px;padding:5px 10px;font-weight:600;cursor:pointer;flex-shrink:0;';
          navGo.addEventListener('click', function () {
            window.location.href = navUrl.toString();
          });
          var navDismiss = document.createElement('button');
          navDismiss.type = 'button';
          navDismiss.textContent = 'Ignorer';
          navDismiss.style.cssText =
            'background:rgba(255,255,255,0.14);color:#fff;border:0;border-radius:8px;padding:5px 10px;cursor:pointer;flex-shrink:0;';
          navDismiss.addEventListener('click', function () {
            cobrowseNavToast.style.display = 'none';
          });
          cobrowseNavToast.appendChild(navMsg);
          cobrowseNavToast.appendChild(navGo);
          cobrowseNavToast.appendChild(navDismiss);
          cobrowseNavToast.style.display = 'flex';
        }
      } catch (err) {}
    } else if (e.data.type === 'luminae:diagnostic_capture') {
      try {
        frame.contentWindow.postMessage(
          {
            type: 'luminae:diagnostic_data',
            diagnostic: {
              url: window.location.href,
              user_agent: navigator.userAgent,
              language: navigator.language || '',
              screen: (window.screen ? window.screen.width + 'x' + window.screen.height : ''),
              viewport: window.innerWidth + 'x' + window.innerHeight,
              console_errors: diagConsoleErrors.slice(-15),
              network_errors: diagNetworkErrors.slice(-15)
            }
          },
          expectedOrigin
        );
      } catch (err) {}
    } else if (e.data.type === 'luminae:cobrowse_start') {
      isCobrowsing = true;
      resizeCobrowseCanvas();
      clearCobrowseCanvas();
      cobrowseBar.style.display = 'flex';
      cobrowseFrame.style.display = 'block';
      cobrowseCanvas.style.display = 'block';
      sendViewportSync();
      watchMutations();
    } else if (e.data.type === 'luminae:cobrowse_stop') {
      isCobrowsing = false;
      unwatchMutations();
      laser.style.display = 'none';
      cobrowseBar.style.display = 'none';
      cobrowseFrame.style.display = 'none';
      cobrowseCanvas.style.display = 'none';
      cobrowseNavToast.style.display = 'none';
      clearCobrowseCanvas();
    } else if (e.data.type === 'luminae:cobrowse_cursor') {
      if (!isCobrowsing) return;
      var cx = (Number(e.data.x) / 100) * window.innerWidth;
      var cy = (Number(e.data.y) / 100) * window.innerHeight;
      laser.style.transform = 'translate3d(' + (cx - 12) + 'px,' + (cy - 12) + 'px,0)';
      laser.style.display = 'block';
      if (e.data.agent_name) {
        var label = laser.querySelector('#luminae-laser-label');
        if (label) label.textContent = String(e.data.agent_name);
      }
    } else if (e.data.type === 'luminae:cobrowse_click') {
      if (!isCobrowsing) return;
      var clickX = (Number(e.data.x) / 100) * window.innerWidth;
      var clickY = (Number(e.data.y) / 100) * window.innerHeight;
      laser.style.transform = 'translate3d(' + (clickX - 12) + 'px,' + (clickY - 12) + 'px,0)';
      laser.style.display = 'block';

      // Effet visuel d'onde de clic pour guider le regard du visiteur
      var pulse = document.createElement('div');
      pulse.style.position = 'fixed';
      pulse.style.left = clickX + 'px';
      pulse.style.top = clickY + 'px';
      pulse.style.width = '36px';
      pulse.style.height = '36px';
      pulse.style.borderRadius = '50%';
      pulse.style.border = '2px solid #E25C4A';
      pulse.style.background = 'rgba(226,92,74,0.2)';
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

      // Si le conseiller est en mode clic interactif, déclenche un clic sûr sur l'élément non-sensible visé
      if (e.data.interactive) {
        try {
          var prevPtr = cobrowseFrame.style.pointerEvents;
          cobrowseFrame.style.pointerEvents = 'none';
          var targetEl = document.elementFromPoint(clickX, clickY);
          cobrowseFrame.style.pointerEvents = prevPtr;
          if (
            targetEl &&
            !targetEl.closest('#luminae-frame') &&
            !targetEl.closest('#luminae-launcher') &&
            !targetEl.closest('#luminae-cobrowse-bar') &&
            !isSensitiveDomField(targetEl)
          ) {
            var clickable = targetEl.closest('button, a, summary, [role="button"], label, input:not([type="password"])') || targetEl;
            if (
              clickable &&
              typeof clickable.click === 'function' &&
              !isSensitiveDomField(clickable) &&
              !isRemoteClickForbidden(clickable) &&
              !isRemoteClickForbidden(targetEl)
            ) {
              clickable.click();
              setTimeout(sendViewportSync, 280);
            }
          }
        } catch (err) {}
      } else {
        // Mode Spotlight non intrusif : halo lumineux + étiquette de guidage sur l'élément pointé
        try {
          var prevPtrS = cobrowseFrame.style.pointerEvents;
          cobrowseFrame.style.pointerEvents = 'none';
          var spotTarget = document.elementFromPoint(clickX, clickY);
          cobrowseFrame.style.pointerEvents = prevPtrS;
          if (
            spotTarget &&
            !spotTarget.closest('#luminae-frame') &&
            !spotTarget.closest('#luminae-launcher') &&
            !spotTarget.closest('#luminae-cobrowse-bar')
          ) {
            var oldSpot = document.getElementById('luminae-spotlight');
            if (oldSpot && oldSpot.parentNode) oldSpot.parentNode.removeChild(oldSpot);
            var r = spotTarget.getBoundingClientRect();
            if (r.width > 8 && r.height > 8) {
              var spot = document.createElement('div');
              spot.id = 'luminae-spotlight';
              spot.style.cssText =
                'position:fixed;pointer-events:none;z-index:2147483003;border-radius:10px;' +
                'border:3px solid #0E8C7D;box-shadow:0 0 0 6px rgba(14,140,125,0.22),0 8px 24px rgba(8,22,36,0.2);' +
                'transition:opacity 0.35s ease;left:' + Math.max(0, r.left - 4) + 'px;top:' + Math.max(0, r.top - 4) + 'px;' +
                'width:' + (r.width + 8) + 'px;height:' + (r.height + 8) + 'px;';
              var pill = document.createElement('div');
              pill.textContent = (typeof e.data.label === 'string' && e.data.label.trim()) ? e.data.label.trim().slice(0, 60) : 'Ici';
              pill.style.cssText =
                'position:absolute;top:-28px;left:0;background:#081624;color:#fff;font-size:11px;font-weight:600;' +
                'padding:3px 9px;border-radius:999px;white-space:nowrap;font-family:system-ui,-apple-system,sans-serif;' +
                'box-shadow:0 4px 12px rgba(8,22,36,0.3);';
              spot.appendChild(pill);
              document.body.appendChild(spot);
              setTimeout(function () {
                spot.style.opacity = '0';
                setTimeout(function () {
                  if (spot.parentNode) spot.parentNode.removeChild(spot);
                }, 400);
              }, 3800);
            }
          }
        } catch (err) {}
      }
    }
  });

  var pendingIdentity = null;

  function sendIdentity(payload) {
    if (!payload || typeof payload !== 'object') return;
    pendingIdentity = payload;
    try {
      frame.contentWindow.postMessage({ type: 'luminae:identify', identity: payload }, expectedOrigin);
    } catch (e) {}
  }

  // API publique sur la page hôte : window.Luminae.identify({ profile, name, email, metadata, signature, issued_at })
  window.Luminae = {
    open: function () {
      if (!isOpen) toggle();
    },
    close: function () {
      if (isOpen) toggle();
    },
    toggle: toggle,
    identify: sendIdentity
  };

  frame.addEventListener('load', function () {
    if (pendingIdentity) sendIdentity(pendingIdentity);
  });

  function mount() {
    document.body.appendChild(frame);
    document.body.appendChild(bubble);
    document.body.appendChild(launcher);
    document.body.appendChild(laser);
    document.body.appendChild(cobrowseBar);
    document.body.appendChild(cobrowseFrame);
    document.body.appendChild(cobrowseCanvas);
    document.body.appendChild(cobrowseNavToast);
  }
  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount);
})();
