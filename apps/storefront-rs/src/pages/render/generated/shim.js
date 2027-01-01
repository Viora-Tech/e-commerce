(function () {
  if (window.__commerceShim) return;
  window.__commerceShim = true;
  var config = @@RS_CONFIG@@;
  var granted = config.granted || { analytics: false, marketing: false };
  var consent = {
    shouldShowBanner: function () { return config.askConsent === true && !config.consentPending; },
    regionPending: function () { return config.consentPending === true; },
    setTrackingConsent: function (choice, done) {
      config.askConsent = false;
      var detail = { analytics: !!(choice && choice.analytics), marketing: !!(choice && choice.marketing) };
      granted = detail;
      // Kept until a listener takes it: a shopper can answer before the page's listener exists
      // (the plain page's island script, or ConsentManager before React hydrates).
      window.__commerceConsentAnswer = detail;
      window.dispatchEvent(new CustomEvent('commerce:consent', { detail: detail }));
      if (typeof done === 'function') done();
    },
    analyticsProcessingAllowed: function () { return granted.analytics; },
    marketingAllowed: function () { return granted.marketing; }
  };
  // The region, learned after the page was drawn, with the answer the browser saved (a shared
  // copy is drawn without it): an asking banner shows now, else the saved answer or everything.
  window.__commerceConsentRegion = function (ask, saved) {
    if (!config.consentPending) return;
    config.consentPending = false;
    config.askConsent = !!ask;
    if (saved) granted = { analytics: saved.analytics === true, marketing: saved.marketing === true };
    else if (!ask) granted = { analytics: true, marketing: true };
    var waiting = window.__commerceConsentReveal || [];
    window.__commerceConsentReveal = [];
    if (ask) for (var i = 0; i < waiting.length; i++) { try { waiting[i](); } catch (e) {} }
  };
  window.Shopify = window.Shopify || {};
  if (config.designMode) window.Shopify.designMode = true;
  var prefix = config.prefix || '';
  window.Shopify.routes = window.Shopify.routes || { root: prefix + '/' };
  function unprefixed(pathname) {
    if (prefix && (pathname === prefix || pathname.indexOf(prefix + '/') === 0)) return pathname.slice(prefix.length) || '/';
    return pathname;
  }
  window.Shopify.locale = 'en';
  window.Shopify.country = 'IN';
  window.Shopify.currency = { active: 'INR', rate: '1.0' };
  window.Shopify.customerPrivacy = consent;
  window.Shopify.loadFeatures = function (features, done) {
    setTimeout(function () { if (typeof done === 'function') done(null); }, 0);
  };
  // React draws parts of the theme's page too (the cart, the account, the product). A theme
  // script that moves a node React owns (a reveal wrapping a heading's words in a span) leaves
  // React removing it from, or inserting before it in, a parent it has left: the DOM throws and
  // the page falls to its error screen. These follow the node to where the theme put it.
  var NodeType = window.Node;
  if (NodeType) {
    var removeChild = NodeType.prototype.removeChild;
    var insertBefore = NodeType.prototype.insertBefore;
    NodeType.prototype.removeChild = function (child) {
      if (child instanceof NodeType && child.parentNode !== this) {
        if (child.parentNode) removeChild.call(child.parentNode, child);
        return child;
      }
      return removeChild.call(this, child);
    };
    NodeType.prototype.insertBefore = function (node, ref) {
      if (ref instanceof NodeType && ref.parentNode && ref.parentNode !== this) {
        return insertBefore.call(ref.parentNode, node, ref);
      }
      // Customize draws the theme's sections again itself, so React may name one it took out: the
      // new section goes in at the end and the editor's order puts it in place.
      if (config.designMode && ref instanceof NodeType && !ref.parentNode) ref = null;
      return insertBefore.call(this, node, ref);
    };
  }
  var nativeFetch = window.fetch.bind(window);
  var preview = config.preview || null;
  // A previewed page's calls carry the preview (a frame has no preview cookie): same-origin
  // paths stay paths.
  function previewed(href) {
    if (!preview) return href;
    var u = new URL(href, location.href);
    u.searchParams.set('theme-preview', preview.token);
    if (preview.version) u.searchParams.set('theme-version', preview.version);
    return u.origin === location.origin ? u.pathname + u.search : u.href;
  }
  // A string or URL the theme passed, with the preview; a Request it built goes untouched.
  function passOn(input, url) {
    var request = input && typeof input === 'object' && typeof input.clone === 'function';
    return preview && !request ? previewed(url.href) : input;
  }
  var pending = function () { return new Promise(function () {}); };
  var reply = function (body, type) {
    return Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': type } }));
  };
  function toUrl(input) {
    try { return new URL(typeof input === 'string' ? input : input && input.url, location.href); }
    catch (e) { return null; }
  }
  // The last refused add's reason, until the theme posts its form for real or adds again.
  var refused = null;
  function clearRefusal() {
    refused = null;
    document.querySelectorAll('[data-commerce-cart-refusal]').forEach(function (p) { p.remove(); });
  }
  function showRefusal(form, text) {
    clearRefusal();
    var p = document.createElement('p');
    p.setAttribute('data-commerce-cart-refusal', '');
    p.setAttribute('role', 'alert');
    p.style.cssText = 'margin:0.5rem 0 0;flex-basis:100%;font-size:0.875rem;line-height:1.4;font-weight:600;color:inherit';
    p.textContent = text;
    if (form) form.appendChild(p);
    // No form any more, or a card that keeps its button out of sight until it is pointed at: a note at the foot of the screen.
    if (!form || (p.checkVisibility && !p.checkVisibility({ opacityProperty: true, visibilityProperty: true }))) {
      p.style.cssText = 'position:fixed;left:50%;bottom:1.5rem;transform:translateX(-50%);z-index:2147483000;margin:0;width:max-content;max-width:calc(100vw - 2rem);padding:0.75rem 1rem;border-radius:0.5rem;background:#111;color:#fff;font-size:0.875rem;line-height:1.4;font-weight:600;box-shadow:0 0.5rem 1.5rem rgba(0,0,0,0.25)';
      document.body.appendChild(p);
      setTimeout(function () { p.remove(); }, 8000);
    }
  }
  // The theme writes /cart/add; our renderer turns it into our own address.
  function addsToCart(form) {
    return /\/(cart\/add(\.js)?|theme-actions\/cart-add)(\?|$)/.test(form.getAttribute('action') || '');
  }
  var FormType = window.HTMLFormElement;
  if (FormType) {
    var submitForm = FormType.prototype.submit;
    FormType.prototype.submit = function () {
      var text = refused;
      refused = null;
      if (text && addsToCart(this)) return showRefusal(this, text);
      return submitForm.call(this);
    };
  }
  function showReturnedRefusal() {
    var kept = /(?:^|; )wc_cart_refused=([^;]*)/.exec(document.cookie);
    if (!kept) return;
    document.cookie = 'wc_cart_refused=; path=/; max-age=0';
    var text;
    try { text = decodeURIComponent(kept[1]); } catch (e) { return; }
    // The form of the product that was refused: a list has one per card.
    var cut = text.indexOf('|');
    var form = Array.prototype.slice.call(document.forms).filter(function (f) {
      var id = f.querySelector('[name="id"]');
      return addsToCart(f) && id && id.value === text.slice(0, cut);
    })[0];
    showRefusal(form, text.slice(cut + 1));
    if (form && form.scrollIntoView) form.scrollIntoView({ block: 'center' });
  }
  function addToCart(init) {
    clearRefusal();
    // The button the shopper pressed, for the add-to-cart animation (`lib/cart-motion.ts`).
    var pressed = document.activeElement;
    if (!pressed || !pressed.matches || !pressed.matches('button,[type="submit"]')) pressed = null;
    var body = init && init.body;
    var headers = {};
    if (typeof body === 'string') headers['content-type'] = 'application/json';
    return nativeFetch('/theme-actions/cart-add', {
      method: 'POST', body: body, headers: Object.assign(headers, { accept: 'application/json' })
    }).then(function (res) {
      if (res.ok && (config.cartDrawer || config.cartFrame)) {
        window.dispatchEvent(new CustomEvent('commerce:cart-added', { detail: { button: pressed, theme: true } }));
        return res;
      }
      if (res.ok) { location.href = prefix + '/cart'; return pending(); }
      if (res.status !== 422) return res;
      // Read before the theme is answered, so its form post a moment later finds the reason.
      return res.clone().json().then(function (body) { refused = (body && body.description) || null; })
        .catch(function () {}).then(function () { return res; });
    });
  }
  function sectionUrl(url) {
    // `?sections=a,b` asks for JSON keyed by every section; `?section_id=` for one section's HTML.
    var q = new URLSearchParams({ path: unprefixed(url.pathname) });
    // The page's own query goes along: a collection's filters, sort and page shape the section
    // (a product finder asks for `/collections/mice?filter.p.m.custom.grip=Claw&section_id=…`).
    url.searchParams.forEach(function (value, key) {
      if (key !== 'path' && key !== 'section_id' && key !== 'sections') q.append(key, value);
    });
    if (url.searchParams.has('sections')) q.set('sections', url.searchParams.get('sections') || '');
    else q.set('section_id', url.searchParams.get('section_id') || '');
    return '/theme-actions/section?' + q.toString();
  }
  window.fetch = function (input, init) {
    var url = toUrl(input);
    if (!url || url.origin !== location.origin) return nativeFetch(input, init);
    var path = unprefixed(url.pathname).replace(/\/$/, '');
    var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    if (/^\/cart\/add(\.js)?$/.test(path)) return addToCart(init);
    if (path === '/cart.js') return nativeFetch('/theme-actions/cart', { headers: { accept: 'application/json' } });
    if (/^\/cart\/(change|update|clear)(\.js)?$/.test(path)) { location.href = prefix + '/cart'; return pending(); }
    if (/^\/search\/suggest/.test(path)) return nativeFetch(passOn(input, url), init);
    if (/^\/recommendations\/products/.test(path)) {
      // Our route answers; a failure (unknown product, no such section) reads as an empty row.
      var json = /\.json$/.test(path) || !url.searchParams.get('section_id');
      return nativeFetch(passOn(input, url), init).then(function (res) {
        if (res.ok) return res;
        return json ? reply('{"intent":"related","products":[]}', 'application/json') : reply('', 'text/html');
      });
    }
    if (method === 'GET' && (url.searchParams.has('section_id') || url.searchParams.has('sections'))) {
      return nativeFetch(previewed(sectionUrl(url)), init);
    }
    return nativeFetch(input, init);
  };
  var booted = Object.create(null);
  function runParked(node) {
    return new Promise(function (done) {
      // Its section was drawn again meanwhile (Customize): a script put beside it never loads.
      if (!node.isConnected) { done(); return; }
      var src = node.getAttribute('data-theme-src');
      var key = src ? new URL(src, location.href).href : null;
      if (node.getAttribute('data-theme-ran') || (key && booted[key])) { done(); return; }
      node.setAttribute('data-theme-ran', '1');
      if (key) booted[key] = true;
      var script = document.createElement('script');
      for (var i = 0; i < node.attributes.length; i++) {
        var a = node.attributes[i];
        if (a.name === 'type' || a.name.indexOf('data-theme-') === 0) continue;
        script.setAttribute(a.name, a.value);
      }
      if (node.nonce) script.nonce = node.nonce;
      if (node.hasAttribute('data-theme-module')) script.type = 'module';
      if (src) {
        script.async = false;
        script.onload = script.onerror = function () { done(); };
        script.src = src;
      } else {
        script.textContent = node.textContent;
        setTimeout(done, 0);
      }
      node.parentNode.insertBefore(script, node.nextSibling);
    });
  }
  function promoteSheets() {
    // [onload]: a layout cached before the server started marking the link.
    document.querySelectorAll('link[rel="stylesheet"][media="print"][data-theme-promote], link[rel="stylesheet"][media="print"][onload]').forEach(function (link) {
      if (!link.hasAttribute('data-theme-promote') && !/this\.media\s*=\s*'all'/.test(link.getAttribute('onload') || '')) return;
      var promote = function () { link.media = 'all'; };
      if (link.sheet) promote(); else link.addEventListener('load', promote, { once: true });
    });
  }
  function runInOrder(nodes, chain) {
    return nodes.reduce(function (c, node) {
      return c.then(function () { return runParked(node); });
    }, chain || Promise.resolve());
  }
  function sectionOf(node) {
    return node.closest('.shopify-section') || node.parentElement;
  }
  function whenNear(scripts, videos) {
    var waiting = new Map();
    scripts.forEach(function (node) {
      var box = sectionOf(node);
      if (!box) return;
      if (!waiting.has(box)) waiting.set(box, { scripts: [], videos: [] });
      waiting.get(box).scripts.push(node);
    });
    videos.forEach(function (video) {
      var box = sectionOf(video) || video;
      if (!waiting.has(box)) waiting.set(box, { scripts: [], videos: [] });
      waiting.get(box).videos.push(video);
    });
    if (!waiting.size) return Promise.resolve();
    var chain = Promise.resolve();
    function start(box) {
      var due = waiting.get(box);
      if (!due) return;
      waiting.delete(box);
      chain = runInOrder(due.scripts, chain);
      due.videos.forEach(function (video) {
        video.autoplay = true;
        var played = video.play();
        if (played && played.catch) played.catch(function () {});
      });
    }
    if (!('IntersectionObserver' in window)) {
      Array.from(waiting.keys()).forEach(start);
      return chain;
    }
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        observer.unobserve(entry.target);
        start(entry.target);
      });
    }, { rootMargin: '100% 0px' });
    // A section with no box of its own (hidden, display: contents) is never seen: start it now.
    Array.from(waiting.keys()).forEach(function (box) {
      if (box.getClientRects().length) observer.observe(box); else start(box);
    });
    return chain;
  }
  window.__commerceBootTheme = function () {
    promoteSheets();
    if (window.__commerceScriptFonts) window.__commerceScriptFonts();
    showReturnedRefusal();
    var parked = Array.prototype.slice.call(document.querySelectorAll('script[type="text/x-theme-deferred"]'));
    var now = parked.filter(function (node) { return !node.hasAttribute('data-theme-near'); });
    var near = parked.filter(function (node) { return node.hasAttribute('data-theme-near'); });
    var videos = Array.prototype.slice.call(document.querySelectorAll('video[data-theme-autoplay]'));
    return runInOrder(now).then(function () { return whenNear(near, videos); });
  };

  function noDrawer(d) { if (!config.cartStay || (d && d.theme)) location.href = prefix + '/cart'; }
  if (config.cartFrame === false) {
    window.addEventListener('commerce:cart-added', function (e) { noDrawer(e && e.detail); });
  } else if (config.cartFrame === true) (function () {
    var frame = null, state = null, queue = [], shown = false, back = null, timer = 0;
    var sheet = document.createElement('style');
    sheet.textContent = "cart-drawer,cart-notification,#CartDrawer,#cart-notification,.cart-notification-wrapper,.free-shipping-bar,.cart-drawer__free-shipping{display:none!important}#wc-cart-frame{position:fixed!important;inset:0;width:100%;height:100%;border:0!important;margin:0!important;padding:0!important;max-width:none!important;max-height:none!important;z-index:2147483000!important;background:transparent!important;color-scheme:normal;visibility:hidden;pointer-events:none}#wc-cart-frame.is-open{visibility:visible;pointer-events:auto}";
    (document.head || document.documentElement).appendChild(sheet);
    function ensure() {
      if (frame || !document.body) return;
      frame = document.createElement('iframe');
      frame.id = 'wc-cart-frame';
      frame.setAttribute('title', 'Cart');
      frame.setAttribute('tabindex', '-1');
      frame.src = prefix + "/cart/drawer-frame";
      document.body.appendChild(frame);
      timer = setTimeout(function () { if (!state) { state = { drawer: false }; flush(); } }, 6000);
    }
    function flush() { queue.splice(0).forEach(function (fn) { fn(); }); }
    function when(fn) { if (state) fn(); else { queue.push(fn); ensure(); } }
    function post(m) { if (frame && frame.contentWindow) frame.contentWindow.postMessage(m, location.origin); }
    function count() {
      fetch('/cart.js', { headers: { accept: 'application/json' } }).then(function (r) { return r.json(); }).then(function (c) {
        var n = c && typeof c.item_count === 'number' ? c.item_count : null;
        if (n === null) return;
        document.querySelectorAll('[data-cart-count]').forEach(function (el) { el.textContent = n > 0 ? String(n) : ''; });
        document.querySelectorAll('a[href="/cart"] > span.absolute:not([data-cart-count])').forEach(function (el) {
          el.textContent = n > 99 ? '99+' : String(n);
          el.hidden = n <= 0;
        });
      }).catch(function () {});
    }
    function show(on) {
      if (!frame || on === shown) return;
      shown = on;
      frame.classList.toggle('is-open', on);
      document.documentElement.classList.toggle('cart-drawer-open', on);
      document.documentElement.style.overflow = on ? 'hidden' : '';
      if (on) { back = document.activeElement; frame.focus(); return; }
      if (back && back.focus) back.focus({ preventScroll: true });
      count();
    }
    function cartLink(target) {
      var a = target && target.closest ? target.closest('a[href]') : null;
      if (!a) return null;
      if (a.classList.contains('header__cart-link')) return a;
      try {
        var url = new URL(a.href, location.href);
        var path = url.pathname.replace(/\/$/, '');
        return url.origin === location.origin && (path === '/cart' || path === prefix + '/cart') ? a : null;
      } catch (e) { return null; }
    }
    window.__commerceCartFrame = { owns: function () { return !!(state && state.drawer && state.openOnAdd); } };
    window.addEventListener('message', function (e) {
      if (!frame || e.source !== frame.contentWindow || e.origin !== location.origin) return;
      var d = e.data || {};
      if (d.wcCart === 'ready') {
        clearTimeout(timer);
        state = { drawer: d.drawer === true, openOnAdd: d.openOnAdd === true };
        if (state.drawer && /^(off|simple|fly)$/.test(d.motion)) window.__commerceCartMotion = d.motion;
        flush();
      } else if (d.wcCart === 'open') show(true);
      else if (d.wcCart === 'closed') show(false);
    });
    // At the press: the drawer opens with the line before the cart answers (owner, 31 Dec 2026).
    window.addEventListener('commerce:cart-adding', function (e) {
      var d = (e && e.detail) || {};
      if (!d.variantId) return;
      when(function () {
        if (!state.drawer || !state.openOnAdd) return;
        post({ wcCart: 'adding', line: { variantId: String(d.variantId), title: String(d.title || ''), variantTitle: d.variantTitle ? String(d.variantTitle) : null, imageUrl: d.imageUrl || null, handle: d.handle || null, quantity: d.quantity > 0 ? d.quantity : 1, priceText: d.priceText || null } });
      });
    });
    window.addEventListener('commerce:cart-add-failed', function (e) {
      var d = (e && e.detail) || {};
      if (!d.variantId) return;
      when(function () { if (state.drawer) post({ wcCart: 'failed', variantId: String(d.variantId), error: String(d.error || '') }); });
    });
    window.addEventListener('commerce:cart-added', function (e) {
      var d = (e && e.detail) || {};
      var from = window.__commerceCartMotionSource ? window.__commerceCartMotionSource(d) : null;
      when(function () {
        if (!state.drawer) { noDrawer(d); return; }
        post({ wcCart: 'added', variantId: d.variantId || null, rect: from ? from.rect : null, src: from ? from.src : null });
      });
    });
    document.addEventListener('click', function (e) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      var a = cartLink(e.target);
      if (!a || (state && !state.drawer)) return;
      e.preventDefault();
      e.stopPropagation();
      var href = a.href;
      when(function () { if (state.drawer) post({ wcCart: 'open' }); else location.href = href; });
    }, true);
    document.addEventListener('pointerdown', function (e) {
      var t = e.target;
      if (t && t.closest && (t.closest('button,[type="submit"]') || cartLink(t))) ensure();
    }, { capture: true, passive: true });
    // Warmed ahead, so the first add opens the drawer at once (local test, 31 Dec 2026: ~1.4 s
    // cold): after `load`, when the browser is idle, in a tab the shopper sees, on a page with
    // something to add, and never on Save-Data or a 2G link (the press builds it there, as
    // before). The frame only draws the drawer closed: no cart read and no stats until it opens.
    // Never for a crawler that runs scripts (owner, 1 Jan 2027): automation says so in
    // `navigator.webdriver`, the rest by user agent, the same list the server's bot checks use.
    function crawler() {
      var ua = String(navigator.userAgent || '').trim();
      return navigator.webdriver === true || !ua || /(?:^|[^a-z])bot|bot(?:[^a-z]|$)|crawler|spider|crawling|preview|facebookexternalhit|facebookcatalog|whatsapp\/|slack-imgproxy|embedly|vkshare|quora link|headlesschrome|lighthouse|curl\/|wget\/|python-requests|python-urllib|httpclient|okhttp|go-http-client|axios\/|node-fetch|java\/|libwww|scrapy|feedfetcher|google-read-aloud|apple-pubsub|uptime|pingdom/i.test(ua);
    }
    function warm() {
      if (frame || crawler()) return;
      if (document.visibilityState === 'hidden') {
        document.addEventListener('visibilitychange', function seen() {
          if (document.visibilityState === 'hidden') return;
          document.removeEventListener('visibilitychange', seen);
          idle();
        });
        return;
      }
      var c = navigator.connection;
      if (c && (c.saveData || /2g$/.test(c.effectiveType || ''))) return;
      if (document.querySelector("form[action*=\"/cart/add\"],form[action*=\"/theme-actions/cart-add\"],[data-slot=\"buy-buttons\"],button[data-variant-id],button[name=\"add\"]")) ensure();
    }
    function idle() {
      if (window.requestIdleCallback) window.requestIdleCallback(warm, { timeout: 3000 });
      else setTimeout(warm, 1500);
    }
    if (document.readyState === 'complete') idle();
    else window.addEventListener('load', idle, { once: true });
  })();
})();(function () {
  if (window.__commerceVideoFallback || !window.document) return;
  window.__commerceVideoFallback = true;
  var doc = window.document;
  function watch(v) {
    if (v.__coverWatch) return;
    v.__coverWatch = true;
    var cover = v.getAttribute('data-cover') || v.getAttribute('data-poster');
    if (!cover) return;
    function show() {
      if (!v.getAttribute('poster') || v.hasAttribute('data-auto-poster')) v.setAttribute('poster', cover);
    }
    v.addEventListener('error', show);
    var sources = v.querySelectorAll('source');
    if (sources.length) sources[sources.length - 1].addEventListener('error', show);
    setTimeout(function () {
      if (v.error || v.paused || v.readyState < 2) show();
    }, 3000);
  }
  function scan() {
    Array.prototype.forEach.call(doc.querySelectorAll('video[data-cover], video[data-poster]'), watch);
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', scan);
  else scan();
  window.addEventListener('load', scan);
})();(function () {
  if (window.__commerceVideoStop || !window.HTMLMediaElement) return;
  window.__commerceVideoStop = true;
  var proto = window.HTMLMediaElement.prototype, load = proto.load, play = proto.play;
  var waiting = new WeakMap();
  function sameFile(v) {
    var now = v.currentSrc;
    if (!now) return false;
    if (v.hasAttribute('src')) return v.src === now;
    return Array.prototype.some.call(v.querySelectorAll('source'), function (s) { return s.src === now; });
  }
  function rewind(v) {
    try { v.currentTime = 0; } catch (e) {}
  }
  proto.load = function () {
    var v = this;
    if (waiting.has(v)) {
      if (sameFile(v)) return;
      clearTimeout(waiting.get(v));
      waiting.delete(v);
    }
    if (!v.hasAttribute('autoplay') || !v.paused || v.preload !== 'none' || v.error || !v.readyState || !sameFile(v)) {
      return load.call(v);
    }
    rewind(v);
    if (window.document.readyState !== 'complete') {
      var again = play.call(v);
      if (again && again.catch) again.catch(function () {});
      return;
    }
    v.removeAttribute('autoplay');
    waiting.set(v, setTimeout(function () {
      waiting.delete(v);
      if (v.paused) load.call(v);
    }, 250));
  };
  proto.play = function () {
    if (waiting.has(this)) { clearTimeout(waiting.get(this)); waiting.delete(this); }
    return play.apply(this, arguments);
  };
})();(function () {
  if (window.__commerceScriptFonts) return;
  var ATTR = 'data-theme-script-font';
  // Characters such a family may have: not Latin, right-to-left, Indic or emoji ones.
  var WIDE = /[\u0250-\u058f\u2000-\ufdcf\ufe10-\uffef\u{20000}-\u{3ffff}]/gu;
  window.__commerceScriptFonts = function () {
    var addresses = Array.prototype.map.call(document.querySelectorAll('link[' + ATTR + ']'), function (parked) {
      var address = parked.getAttribute(ATTR);
      parked.removeAttribute(ATTR);
      return address;
    });
    if (!addresses.length) return;
    var asked = new Set(), fresh = new Set(), timer = 0, watch = null;
    function link(text) {
      addresses.forEach(function (address) {
        var sheet = document.createElement('link');
        sheet.rel = 'stylesheet';
        sheet.href = address + (text ? '&text=' + encodeURIComponent(text) : '');
        document.head.appendChild(sheet);
      });
    }
    function read(text) {
      var found = text && text.match(WIDE);
      if (found) found.forEach(function (c) { if (!asked.has(c)) { asked.add(c); fresh.add(c); } });
    }
    function ask() {
      timer = 0;
      if (!fresh.size) return;
      if (asked.size > 150) {
        if (watch) watch.disconnect();
        document.removeEventListener('input', typed, true);
        link('');
      } else link(Array.from(fresh).sort().join(''));
      fresh.clear();
    }
    function soon() { if (fresh.size && !timer) timer = setTimeout(ask, 50); }
    function typed(e) { read(e.target && e.target.value); soon(); }
    function walk(root) {
      if (root.nodeType === 3) { read(root.data); return; }
      if (root.nodeType !== 1 || /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/.test(root.nodeName)) return;
      var text = document.createTreeWalker(root, 4), node;
      while ((node = text.nextNode())) {
        if (!/^(SCRIPT|STYLE|NOSCRIPT)$/.test(node.parentNode.nodeName)) read(node.data);
      }
      if (root.placeholder) read(root.placeholder);
      Array.prototype.forEach.call(root.querySelectorAll('[placeholder],input[value]'), function (el) {
        read(el.placeholder); read(el.value);
      });
    }
    read("–—‘’“”„•…‹›€₹™←↑→↓↗↘−×÷■□▲△▴▶▸►▼▽▾◀◂◆◇○●★☆♡♥♪✓✔✕✖✗✦✧❤、。「」『』【】・ー〜");
    walk(document.body);
    if (asked.size <= 150) {
      var latin = '';
      for (var i = 32; i < 256; i++) if (i < 127 || i > 160) latin += String.fromCharCode(i);
      link(latin);
      watch = new MutationObserver(function (changes) {
        changes.forEach(function (change) {
          if (change.type === 'characterData') read(change.target.data);
          else Array.prototype.forEach.call(change.addedNodes, walk);
        });
        soon();
      });
      watch.observe(document.body, { childList: true, characterData: true, subtree: true });
      document.addEventListener('input', typed, true);
    }
    ask();
  };
})();;(function () {
  if (window.__commerceMotionOn || !window.addEventListener) return;
  window.__commerceMotionOn = true;
  var EASE = 'cubic-bezier(.16,0,.1,1)';
  var SPRING = 'cubic-bezier(.34,1.56,.64,1)';
  var BADGE = '[data-cart-count],.cart-count-bubble,a[href$="/cart"] > span.absolute';
  var TOTAL = '[data-cu-total]';
  var TOP = 2147483646;
  function level() { var l = window.__commerceCartMotion; return l === 'off' || l === 'fly' ? l : 'simple'; }
  function still() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function play(el, frames, o) { try { return el && el.animate ? el.animate(frames, o) : null; } catch (e) { return null; } }
  function box(el) { var r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null; return r && r.width && r.height ? r : null; }
  function seen(r) { return r && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth; }
  function layer(r, css) {
    var el = document.createElement('span');
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'position:fixed;margin:0;padding:0;pointer-events:none;z-index:' + TOP + ';left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px;' + (css || '');
    document.body.appendChild(el);
    return el;
  }
  function gone(el, a) { if (a) a.onfinish = a.oncancel = function () { el.remove(); }; else el.remove(); }
  function clear(c) { return !c || c === 'transparent' || /rgba\(.*,\s*0\)$/.test(c); }

  // ---- What the add came from ----
  function buttonOf(d) {
    var b = d && d.button;
    // `null`: the add came from no button here (the cart frame, a theme form with none in focus).
    if (b === null) return null;
    if (!b) { var a = document.activeElement; if (a && a.matches && a.matches('button,[type="submit"],[role="button"]')) b = a; }
    return b && b.isConnected ? b : null;
  }
  function pictureOf(d, b) {
    if (d && d.image && d.image.isConnected) return d.image;
    if (!b) return null;
    var best = null, most = 0;
    for (var at = b.parentElement, i = 0; at && at !== document.body && i < 8 && !best; at = at.parentElement, i++) {
      at.querySelectorAll('img').forEach(function (img) {
        var r = box(img);
        if (!r || r.width < 48 || !seen(r) || !(img.currentSrc || img.src)) return;
        if (r.width * r.height > most) { best = img; most = r.width * r.height; }
      });
    }
    return best;
  }
  // The picture's box and address, for a flight drawn in this document or in the cart frame.
  function source(d) {
    if (d && d.rect && d.src) return { rect: d.rect, src: d.src };
    var img = pictureOf(d, buttonOf(d));
    var r = box(img);
    return r && seen(r) ? { rect: { left: r.left, top: r.top, width: r.width, height: r.height }, src: img.currentSrc || img.src } : null;
  }
  window.__commerceCartMotionSource = source;

  // ---- The button: press, spring, tick ----
  function press(b) {
    var dip = play(b, [{ transform: 'scale(1)' }, { transform: 'scale(.97)' }], { duration: 110, easing: 'ease-out', fill: 'forwards' });
    if (!dip) return;
    dip.onfinish = function () {
      var back = play(b, [{ transform: 'scale(.97)' }, { transform: 'scale(1)' }], { duration: 260, easing: SPRING });
      dip.cancel();
      return back;
    };
  }
  function tick(b) {
    var r = box(b);
    if (!r) return;
    var cs = getComputedStyle(b);
    if (clear(cs.backgroundColor)) return;
    var t = layer(r, 'display:flex;align-items:center;justify-content:center;border-radius:' + cs.borderRadius + ';background:' + cs.backgroundColor + ';color:' + cs.color + ';font-size:' + cs.fontSize);
    t.innerHTML = '<svg viewBox="0 0 24 24" width="1.25em" height="1.25em" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1"/></svg>';
    play(t, [{ opacity: 0 }, { opacity: 1 }], { duration: 90, easing: 'ease-out' });
    play(t.querySelector('path'), [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 280, delay: 60, easing: 'ease-out', fill: 'forwards' });
    gone(t, play(t, [{ opacity: 1 }, { opacity: 0 }], { duration: 160, delay: 900, easing: 'ease-in', fill: 'forwards' }));
  }

  // ---- The flight and where it lands ----
  function land(el, shine) {
    play(el, [{ transform: 'scale(1.04)' }, { transform: 'scale(1)' }], { duration: 140, easing: 'ease-out' });
    var r = box(el);
    if (!shine || !r) return;
    var s = layer(r, 'overflow:hidden;border-radius:' + getComputedStyle(el).borderRadius);
    s.innerHTML = '<span style="position:absolute;top:-50%;left:-60%;width:40%;height:200%;background:linear-gradient(90deg,rgba(255,255,255,0),rgba(255,255,255,.55),rgba(255,255,255,0))"></span>';
    gone(s, play(s.firstChild, [{ transform: 'translateX(0) rotate(25deg)' }, { transform: 'translateX(' + Math.round(r.width * 2.8) + 'px) rotate(25deg)' }], { duration: 420, easing: 'ease-out' }));
  }
  function fly(from, src, to, shine) {
    var t = box(to);
    if (!t || !seen(t)) return;
    var c = layer(from, 'object-fit:contain;border-radius:0.5rem;transform-origin:0 0;will-change:transform');
    var img = document.createElement('img');
    img.alt = '';
    img.src = src;
    img.style.cssText = 'display:block;width:100%;height:100%;object-fit:contain;border-radius:inherit';
    c.appendChild(img);
    var s = Math.min(t.width / from.width, t.height / from.height);
    var dx = t.left + (t.width - from.width * s) / 2 - from.left;
    var dy = t.top + (t.height - from.height * s) / 2 - from.top;
    var a = play(c, [
      { transform: 'translate(0,0) scale(1)', opacity: 1 },
      { transform: 'translate(' + dx * 0.35 + 'px,' + (dy * 0.35 - 10) + 'px) scale(' + (1 + (s - 1) * 0.35) + ')', opacity: 1, offset: 0.35 },
      { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + s + ')', opacity: 0.9 }
    ], { duration: 460, easing: EASE, fill: 'forwards' });
    if (!a) { c.remove(); return; }
    a.onfinish = function () { c.remove(); land(to, shine); };
    a.oncancel = function () { c.remove(); };
  }
  function cartIcon() {
    var found = null;
    document.querySelectorAll('a[href$="/cart"],.header__cart-link,#cart-icon-bubble').forEach(function (a) {
      var r = box(a);
      if (!found && r && seen(r) && r.width < 160 && !a.closest('.cu-drawer')) found = a;
    });
    return found;
  }
  // The new line's picture in the drawer once it has slid in and stopped moving; null after 2.5s.
  function lineThumb(variant, done) {
    var started = Date.now(), last = null;
    (function look() {
      var line = variant ? document.querySelector('[data-cu-line="' + variant.replace(/"/g, '') + '"] [data-cu-thumb]') : null;
      var el = line || document.querySelector('[data-cu-thumb]');
      var r = box(el);
      if (r && last && Math.abs(r.left - last.left) < 0.5 && Math.abs(r.top - last.top) < 0.5) return done(el);
      last = r;
      if (Date.now() - started > 2500) return done(null);
      requestAnimationFrame(look);
    })();
  }
  function drawerOpen() {
    return document.documentElement.classList.contains('cart-drawer-open') || !!document.querySelector('dialog[open] .cu-drawer');
  }

  // ---- Numbers: badge pop and odometer roll ----
  var watching = 0, popped = [];
  function pop(el) {
    if (popped.indexOf(el) >= 0) return;
    popped.push(el);
    setTimeout(function () { popped.splice(popped.indexOf(el), 1); }, 400);
    if (getComputedStyle(el).display === 'inline') el.style.display = 'inline-block';
    play(el, [{ transform: 'scale(.55)' }, { transform: 'scale(1.15)', offset: 0.6 }, { transform: 'scale(1)' }], { duration: 360, easing: 'ease-out' });
  }
  function roll(el, old) {
    var r = box(el);
    if (getComputedStyle(el).display === 'inline') el.style.display = 'inline-block';
    if (r && old) {
      var cs = getComputedStyle(el);
      var g = layer(r, 'display:flex;align-items:center;justify-content:' + (cs.textAlign === 'right' ? 'flex-end' : 'center') + ';white-space:nowrap;font:' + cs.font + ';color:' + cs.color + ';background:' + (clear(cs.backgroundColor) ? 'transparent' : cs.backgroundColor) + ';border-radius:' + cs.borderRadius);
      g.textContent = old;
      gone(g, play(g, [{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(-60%)', opacity: 0 }], { duration: 160, easing: 'ease-in', fill: 'forwards' }));
    }
    return play(el, [{ transform: 'translateY(60%)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], { duration: 240, delay: 60, easing: EASE, fill: 'backwards' });
  }
  function changed(el, old) {
    var fly = level() === 'fly';
    if (el.matches(TOTAL)) { if (fly && old !== el.textContent) roll(el, old); return; }
    if (old === el.textContent && old !== null) return;
    if (fly && old) { var a = roll(el, old); if (a) { a.onfinish = function () { pop(el); }; return; } }
    pop(el);
  }
  var watcher = typeof MutationObserver === 'function' ? new MutationObserver(function (list) {
    if (Date.now() > watching) { watcher.disconnect(); return; }
    list.forEach(function (m) {
      var node = m.target.nodeType === 3 ? m.target.parentElement : m.target;
      var el = node && node.closest ? node.closest(BADGE + ',' + TOTAL) : null;
      if (el) {
        var old = m.type === 'characterData' ? m.oldValue : null;
        if (m.type === 'childList') m.removedNodes.forEach(function (n) { if (n.nodeType === 3) old = (old || '') + n.nodeValue; });
        changed(el, old);
        return;
      }
      if (m.type === 'childList') m.addedNodes.forEach(function (n) {
        if (n.nodeType !== 1) return;
        var found = n.matches(BADGE) ? [n] : [].slice.call(n.querySelectorAll(BADGE));
        found.forEach(function (b) { changed(b, null); });
      });
    });
  }) : null;
  function watch() {
    if (!watcher || !document.body) return;
    if (Date.now() > watching) watcher.observe(document.body, { subtree: true, childList: true, characterData: true, characterDataOldValue: true });
    watching = Date.now() + 4000;
  }

  window.addEventListener('commerce:cart-added', function (e) {
    var lv = level();
    if (lv === 'off' || still()) return;
    var d = (e && e.detail) || {};
    var b = buttonOf(d);
    if (b) { press(b); tick(b); }
    watch();
    if (lv !== 'fly') return;
    var from = source(d);
    if (!from) return;
    var frame = window.__commerceCartFrame;
    if (frame && frame.owns && frame.owns()) return;
    // The drawer opens in this event's other listeners: look once they have run.
    setTimeout(function () {
      if (drawerOpen()) lineThumb(d.variantId, function (el) { if (el) fly(from.rect, from.src, el, true); });
      else { var icon = cartIcon(); if (icon) fly(from.rect, from.src, icon, false); }
    }, 0);
  });
})();
