/**
 * The behaviour swap for an imported Shopify theme's own JavaScript (see the swap
 * table, `@commerce/core` theme-import `swap.ts`). Theme JS that is pure look
 * (sliders, reveals, marquees) runs untouched; the calls it makes to Shopify's
 * endpoints are answered by our features instead:
 *
 * - `/cart/add(.js)` → our cart (`/theme-actions/cart-add`), then the cart page (or, with the
 *   Cart drawer app live, our drawer).
 *   Refused, the theme's script gets Shopify's 422 with the reason. A form with no place for it
 *   (a product card, a sticky bar) is then posted for real by the theme: the reason is shown in
 *   the form instead. After a plain form post it comes back in a cookie and shows the same way.
 * - `/cart.js` → our cart's count and total, in the fields themes read.
 * - `/cart/change.js`, `/cart/update.js`, `/cart/clear.js` → our cart page.
 * - `?section_id=` / `?sections=` (section rendering) → our renderer of the theme's
 *   own section (`/theme-actions/section`), so lazy tabs and carousels fill in: one section's
 *   HTML, or JSON keyed by every section asked for (`lib/section-rendering.ts`). On a
 *   previewed page, it and the two below carry `?theme-preview=` (a frame has no preview cookie).
 * - `Node#removeChild` / `Node#insertBefore` → follow a node a theme script moved, so React
 *   never throws over markup it draws that the theme rearranged (a heading's reveal span).
 * - `/search/suggest(.json)` → passed through untouched: our own predictive search answers it
 *   in Shopify's shape (`lib/predictive-route.ts`), JSON or the theme's section with results.
 * - `/recommendations/products(.json)` → passed through: our related products answer
 *   in Shopify's shape (`lib/recommendations-route.ts`), JSON or the theme's section filled;
 *   a failed answer reads as an empty row.
 * - `Shopify.customerPrivacy` (the theme's cookie banner) → our consent: whether to ask
 *   comes from our consent cookie and the visitor's region (`lib/consent-cookie.ts`), and the answer goes to `ConsentManager`
 *   (`commerce:consent` event), which stores it and loads the allowed tags.
 * - The theme's deferred and module scripts (parked by `lib/liquid-defer.ts`) →
 *   `window.__commerceBootTheme()`, called once React has hydrated (`liquid-boot.tsx`):
 *   runs them in document order, each external file once, so no theme script edits markup
 *   React is still hydrating. The common "print stylesheet, then all" pattern is switched on
 *   here too: `lib/liquid-defer.ts` swaps its inline `onload` (blocked by our CSP) for
 *   `data-theme-promote`; one for a Japanese, Chinese or Korean font alone is asked for by the
 *   page's own characters (`lib/liquid-script-fonts.ts`). A placeholder no longer on the page is
 *   skipped: Customize draws each section again as it opens, and waiting for a script in the old copy, which never loads, kept
 *   every later one from starting (the theme's reveal, so headings stayed invisible).
 * - Sections below the fold (`lib/liquid-fold.ts`): their parked scripts (`data-theme-near`)
 *   run once the rest have, when the section comes within a screen of the viewport, and an
 *   autoplaying video (`data-theme-autoplay`) starts then.
 * - `video.load()` to stop an autoplaying clip ends its download instead of starting it over
 *   (`lib/liquid-video-stop.ts`).
 *
 * Inline, before any theme script, with the request's CSP nonce.
 */

import { CART_FRAME_LOADER } from './cart-frame'
import { CART_MOTION_SCRIPT } from './cart-motion'
import { SCRIPT_FONT_SCRIPT } from './liquid-script-fonts'
import { VIDEO_FALLBACK_SCRIPT } from './liquid-video-fallback'
import { VIDEO_STOP_SCRIPT } from './liquid-video-stop'

/** Why a plain `/cart/add` form post was refused, as `<variant id of the form>|<reason>`, for the page it goes back to (a minute). */
export const CART_REFUSED_COOKIE = 'wc_cart_refused'

export type LiquidShimConfig = {
  /** No consent stored yet (or for an older banner version): the theme's banner may ask. */
  askConsent: boolean
  /**
   * The page was drawn without the visitor's consent region (a copy a shared cache may keep):
   * the banner waits until `ConsentManager` or the plain page's island learns it and calls
   * `window.__commerceConsentRegion(ask)` (`lib/liquid-consent-reveal.ts` shows it then).
   */
  consentPending?: boolean | undefined
  /**
   * What `analyticsProcessingAllowed()` and `marketingAllowed()` answer before any choice on this
   * page: true in a region that does not require consent (Shopify's model), else false.
   */
  granted?: { analytics: boolean; marketing: boolean } | undefined
  /**
   * The market's path prefix (`/ae`), or empty. The theme's links carry it
   * (`lib/liquid-market-links.ts`), so its calls do too: they are matched without it.
   */
  prefix?: string
  /**
   * Customize's "Theme scripts" canvas (`?theme-design-mode=1`): `Shopify.designMode` is true, as
   * in Shopify's editor, so the theme's scripts skip what they skip there (popups opening on
   * their own, a cookie banner) and listen for the editor's section events.
   */
  designMode?: boolean
  /**
   * The verified theme preview this page renders (`x-theme-preview`, and `x-theme-version` for
   * Versions › Preview). A frame (Customize's Theme scripts view, the Themes page preview) never
   * holds the preview cookie, so the theme's calls that render theme code (section rendering,
   * predictive search, recommendations) carry it as `?theme-preview=` instead; without it they
   * render the live theme, and a section only the previewed theme has answers 404.
   */
  preview?: LiquidShimPreview | undefined
  /**
   * The Cart drawer & upsells app is live: a theme's add to cart opens our drawer
   * (`commerce:cart-added`) and the theme's call completes, instead of a jump to the cart page.
   */
  cartDrawer?: boolean | undefined
  /**
   * Set only by the pages with no React (the plain HTML page, Rust): `true` loads the Cart drawer
   * app's drawer in a frame (`lib/cart-frame.ts`), `false` opens the cart page after an add.
   */
  cartFrame?: boolean | undefined
  /**
   * Set only by Rust on a Blocks theme page: with no drawer for this shopper an add from the
   * Blocks scripts (product page, sticky bar, card Quick add) leaves the shopper on the page
   * (animation and count only) instead of opening the cart page (`lib/cart-frame.ts`). The
   * imported shell's own forms (`/cart/add.js`, detail `theme: true`) still open the cart page.
   */
  cartStay?: boolean | undefined
}

type LiquidShimPreview = { token: string; version?: string }

/** The shim's `preview` from the proxy's verified headers; none for a page that is not a preview. */
export function shimPreview(headers: Headers | null): LiquidShimPreview | undefined {
  const token = headers?.get('x-theme-preview')
  if (!token) return undefined
  const version = headers?.get('x-theme-version')
  return version ? { token, version } : { token }
}

export function liquidShim(config: LiquidShimConfig): string {
  return (
    SHIM.replaceAll('__COOKIE__', CART_REFUSED_COOKIE).replace(
      '__CONFIG__',
      JSON.stringify(config).replace(/</g, '\\u003c'),
    ) +
    VIDEO_FALLBACK_SCRIPT +
    VIDEO_STOP_SCRIPT +
    SCRIPT_FONT_SCRIPT +
    CART_MOTION_SCRIPT
  )
}

const SHIM = `(function () {
  if (window.__commerceShim) return;
  window.__commerceShim = true;
  var config = __CONFIG__;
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
    return /\\/(cart\\/add(\\.js)?|theme-actions\\/cart-add)(\\?|$)/.test(form.getAttribute('action') || '');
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
    var kept = /(?:^|; )__COOKIE__=([^;]*)/.exec(document.cookie);
    if (!kept) return;
    document.cookie = '__COOKIE__=; path=/; max-age=0';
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
    // The button the shopper pressed, for the add-to-cart animation (\`lib/cart-motion.ts\`).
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
    // \`?sections=a,b\` asks for JSON keyed by every section; \`?section_id=\` for one section's HTML.
    var q = new URLSearchParams({ path: unprefixed(url.pathname) });
    // The page's own query goes along: a collection's filters, sort and page shape the section
    // (a product finder asks for \`/collections/mice?filter.p.m.custom.grip=Claw&section_id=…\`).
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
    var path = unprefixed(url.pathname).replace(/\\/$/, '');
    var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    if (/^\\/cart\\/add(\\.js)?$/.test(path)) return addToCart(init);
    if (path === '/cart.js') return nativeFetch('/theme-actions/cart', { headers: { accept: 'application/json' } });
    if (/^\\/cart\\/(change|update|clear)(\\.js)?$/.test(path)) { location.href = prefix + '/cart'; return pending(); }
    if (/^\\/search\\/suggest/.test(path)) return nativeFetch(passOn(input, url), init);
    if (/^\\/recommendations\\/products/.test(path)) {
      // Our route answers; a failure (unknown product, no such section) reads as an empty row.
      var json = /\\.json$/.test(path) || !url.searchParams.get('section_id');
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
      if (!link.hasAttribute('data-theme-promote') && !/this\\.media\\s*=\\s*'all'/.test(link.getAttribute('onload') || '')) return;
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
${CART_FRAME_LOADER}})();`
