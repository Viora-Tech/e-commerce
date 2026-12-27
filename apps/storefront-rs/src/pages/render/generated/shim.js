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
    var body = init && init.body;
    var headers = {};
    if (typeof body === 'string') headers['content-type'] = 'application/json';
    return nativeFetch('/theme-actions/cart-add', {
      method: 'POST', body: body, headers: Object.assign(headers, { accept: 'application/json' })
    }).then(function (res) {
      if (res.ok && config.cartDrawer) { window.dispatchEvent(new CustomEvent('commerce:cart-added')); return res; }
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
})();