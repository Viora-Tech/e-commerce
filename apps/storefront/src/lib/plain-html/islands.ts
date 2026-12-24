import {
  CONSENT_COOKIE,
  CONSENT_MAX_AGE,
  type PageConsentRegion,
  REGION_CHECK_TIMEOUT_MS,
  REGION_FALLBACK,
} from '@commerce/core/consent'
import { consentContent } from '@/data/online-store'
import type { ChatwootChat } from '../chatwoot'
import { marketSuggestionCopy } from '../market-labels'
import type { BrowserPixel } from '../pixels/track'
import { PRIVATE_PREFIXES } from '../tracking-paths'
import { fbqInit, gtmInit } from '../tracking-snippets'
import { islandModuleUrl } from './modules'

/**
 * The small scripts a plain HTML page needs (`lib/plain-html/render.ts`), in place of the React
 * runtime. One inline script with the request's CSP nonce, after the page's markup:
 *
 * - Theme boot: the theme's parked deferred and module scripts run once the page is parsed
 *   (`window.__commerceBootTheme`, `lib/liquid-shim.ts`). Nothing hydrates here, so there is
 *   nothing to wait for.
 * - Consent: the theme's own banner answers through the shim (`commerce:consent`). The choice
 *   goes into the `wc_consent` cookie at once and to `/theme-actions/consent` for the proof row,
 *   as `ConsentManager` does. The tags it allows load when the browser is idle.
 * - Analytics, after a yes: our visit beacon (`/api/beacon`), GA4 / Google Ads (gtag.js), Tag
 *   Manager, the Meta pixel, and the Umami app's tracker (cookieless: it may count before an
 *   answer when the store said so). A click on a product in a theme's recommendation row counts
 *   for Search & discovery (`DiscoveryTracker`).
 * - Pixels app, after a yes to marketing: its module (`pixels-module.ts`) loads when the browser
 *   is idle and sends PageView and every `commerce:track` event, as `PixelEvents` does.
 * - Inbox chat: the server draws the button (`chat-launcher.ts`); its module (`chat-module.ts`)
 *   loads on idle or on the first tap and opens the chat card in a frame.
 * - Our cookie banner, for a theme without its own, and the market suggestion: their modules
 *   (`banner-modules.ts`) draw the cards; the banner answers with the same `commerce:consent`
 *   event a theme's banner sends.
 * - Chatwoot app: its module (`chatwoot-module.ts`) once the store's chosen cookie category
 *   allows it, after the page has loaded.
 * - Experiments (GrowthBook): the experiments this page was drawn with, once, to
 *   `/api/experiments` (`ExperimentBeacon`). Only shoppers the server assigned have any.
 * - Page speed: LCP, INP and CLS to `/api/vitals`, anonymous, whatever the consent (as
 *   `WebVitalsBeacon`).
 *
 * The cart, predictive search, section rendering and recommendations need no island: the shim
 * already answers the theme's own calls (`/cart/add.js`, `/cart.js`, `?section_id=`).
 *
 * Island modules (`modules.ts`) load as separate files and register with
 * `window.__commerceIsland(name, fn)`; `fn` gets the module's config and the helpers `send`,
 * `inline`, `external` and `idle`.
 */
type IslandConfig = {
  /** Settings › Customer privacy: answers for an older banner version do not count. */
  bannerVersion: number
  /**
   * Shopify's model (`lib/consent-cookie.ts`): `ask` waits for a yes on the banner, `open` runs
   * everything until a no, `pending` (a page a shared cache may keep) asks `/api/consent-region`.
   */
  region: PageConsentRegion
  /** Validated tag ids from Preferences (empty when unset). */
  tracking: { ga4: string; gtm: string; metaPixel: string; googleAds: string }
  /** The Umami app's tracker, when installed and set up. */
  umami: { src: string; websiteId: string; waitForConsent: boolean } | null
  /** The Pixels app's pixels (they replace the legacy Meta pixel); null without the app. */
  pixels?: BrowserPixel[] | null | undefined
  /** Tracking keys of the experiments this page was drawn with. */
  experiments?: readonly string[] | undefined
  /** The Inbox chat's module, when the page drew its button (`chat-launcher.ts`). */
  chat?: { src: string; config: Record<string, unknown> } | null | undefined
  /** The Chatwoot app's chat, with the signed-in shopper's signed identity. */
  chatwoot?: ChatwootChat | null | undefined
  /** Our cookie banner, for a theme without its own: the store's wording (empty: ours). */
  consentBanner?: { message: string } | null | undefined
  /** Preferences › Markets › suggest the visitor's market, with more than one market live. */
  marketBanner?: boolean | undefined
  /** The page's language (`MARKET_HEADERS.locale`): the market pop-up's words follow it. */
  locale?: string | undefined
}

/** The market pop-up's words as templates the module fills in (`{country}`, `{store}`, `{symbol}`). */
function marketCopyTemplates(locale: string) {
  const copy = marketSuggestionCopy(locale)
  return {
    label: copy.label,
    close: copy.close,
    question: copy.question('{country}'),
    body: copy.body('{currency}'),
    store: copy.store('{country}'),
    switch: copy.switch('{store}', '{symbol}'),
    stay: copy.stay('{store}', '{symbol}'),
  }
}

/** The island script's body for `config`; `<` is escaped so no value can close the script. */
export function islandScript(config: IslandConfig): string {
  const t = config.tracking
  const data = {
    v: config.bannerVersion,
    region: config.region,
    fallback: REGION_FALLBACK,
    regionTimeout: REGION_CHECK_TIMEOUT_MS,
    cookie: CONSENT_COOKIE,
    maxAge: CONSENT_MAX_AGE,
    ga4: t.ga4 || null,
    ads: t.googleAds || null,
    gtm: t.gtm ? gtmInit(t.gtm) : null,
    // With the Pixels app installed its pixels replace the legacy one, as on the React page.
    meta: t.metaPixel && !config.pixels ? fbqInit([], t.metaPixel) : null,
    umami: config.umami,
    pixels: config.pixels?.length
      ? {
          src: islandModuleUrl('pixels'),
          config: {
            pixels: config.pixels,
            init: fbqInit(
              config.pixels.map((p) => p.id),
              null,
            ),
            private: PRIVATE_PREFIXES,
          },
        }
      : null,
    experiments: config.experiments?.length ? config.experiments : null,
    chat: config.chat ?? null,
    chatwoot: config.chatwoot
      ? {
          consent: config.chatwoot.widget.consent,
          src: islandModuleUrl('chatwoot'),
          config: {
            baseUrl: config.chatwoot.widget.baseUrl,
            websiteToken: config.chatwoot.widget.websiteToken,
            identity: config.chatwoot.identity,
          },
        }
      : null,
    consentBanner: config.consentBanner
      ? {
          src: islandModuleUrl('consent'),
          config: { copy: consentContent, message: config.consentBanner.message },
        }
      : null,
    market: config.marketBanner
      ? {
          src: islandModuleUrl('market'),
          config: {
            copy: marketCopyTemplates(config.locale ?? 'en'),
          },
        }
      : null,
  }
  return ISLANDS.replace('__CONFIG__', JSON.stringify(data).replace(/</g, '\\u003c'))
}

const ISLANDS = `(function () {
  var c = __CONFIG__;
  var nonce = (document.currentScript && document.currentScript.nonce) || '';
  function boot() {
    setTimeout(function () {
      if (window.__commerceBootTheme) window.__commerceBootTheme().catch(function () {});
    }, 0);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();

  function readConsent() {
    var raw = (new RegExp('(?:^|;\\\\s*)' + c.cookie + '=([^;]*)').exec(document.cookie) || [])[1] || '';
    var p = /^a([01])m([01])(?:\\.v(\\d{1,6})\\.t(\\d{1,12}))?$/.exec(raw);
    // Where the banner does not ask, a saved answer of any version stands, else all is allowed.
    if (c.region === 'open') return p ? { analytics: p[1] === '1', marketing: p[2] === '1' } : { analytics: true, marketing: true };
    if (c.region !== 'ask' || !p || (p[3] ? Number(p[3]) : 0) < c.v) return null;
    return { analytics: p[1] === '1', marketing: p[2] === '1' };
  }
  function idle(fn) {
    var run = function () { (window.requestIdleCallback || function (f) { setTimeout(f, 1); })(fn); };
    if (document.readyState === 'complete') run(); else window.addEventListener('load', run, { once: true });
  }
  function inline(code) {
    var s = document.createElement('script');
    if (nonce) s.nonce = nonce;
    s.textContent = code;
    document.head.appendChild(s);
  }
  function external(src, attrs) {
    var s = document.createElement('script');
    if (nonce) s.nonce = nonce;
    s.async = true;
    s.src = src;
    for (var k in attrs || {}) s.setAttribute(k, attrs[k]);
    document.head.appendChild(s);
  }
  function send(path, body) {
    var json = JSON.stringify(body);
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(path, new Blob([json], { type: 'application/json' }))) return;
    } catch (e) {}
    fetch(path, { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: json }).catch(function () {});
  }

  // Island modules: each file registers here and gets its config and these helpers.
  var modules = {};
  var api = { send: send, inline: inline, external: external, idle: idle, nonce: nonce };
  window.__commerceIsland = function (name, fn) {
    var m = modules[name];
    if (!m || m.started) return;
    m.started = true;
    try { fn(m.config, api); } catch (e) {}
  };
  function load(name, spec) {
    if (!spec || modules[name]) return;
    modules[name] = { config: spec.config, started: false };
    var s = document.createElement('script');
    if (nonce) s.nonce = nonce;
    s.type = 'module';
    s.src = spec.src;
    document.head.appendChild(s);
  }
  window.__commerceLoadIsland = load;

  // Search & discovery: a click on a product in a theme's recommendation row.
  var ROWS = '[data-recommendations], product-recommendations, .product-recommendations';
  function discoveryClick(event) {
    var a = event.target && event.target.closest ? event.target.closest('a[href]') : null;
    if (!a || a.origin !== location.origin) return;
    var m = /(?:^|\\/)products\\/([^/]+)\\/?$/.exec(a.pathname);
    var row = m && a.closest(ROWS);
    var now = readConsent();
    if (!row || !now || !now.analytics) return;
    var own = row.getAttribute('data-recommendations');
    var source = own === 'complementary' || own === 'related' ? own
      : row.getAttribute('data-intent') === 'complementary' || String(row.className).indexOf('complementary') >= 0 ? 'complementary' : 'related';
    var handle = m[1];
    try { handle = decodeURIComponent(handle); } catch (e) { return; }
    handle = handle.trim().toLowerCase();
    if (handle && handle.length <= 255) send('/api/beacon', { discovery: { kind: 'click', source: source, handle: handle } });
  }

  var done = {};
  function once(key, fn) { if (!done[key]) { done[key] = true; fn(); } }
  function gtag(id) {
    once('gtag:' + id, function () {
      if (!done.gtagjs) {
        done.gtagjs = true;
        external('https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(id));
        inline("window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}window.gtag=gtag;gtag('js',new Date());");
      }
      inline("gtag('config'," + JSON.stringify(id) + ");");
    });
  }
  // A Meta or Google ad click waits in this browser for the banner's answer (lib/pixels/ad-click.ts):
  // nothing is sent with it before a yes, and a no deletes it.
  function adClick(consent) {
    try {
      if (consent && consent.marketing === false) { localStorage.removeItem('wc_ad_click'); localStorage.removeItem('wc_gad_click'); return; }
      googleClick();
      var u = new URL(location.href);
      var fb = u.searchParams.get('fbclid');
      if (!fb || !/^[A-Za-z0-9_-]{1,500}$/.test(fb)) return;
      var kept = JSON.parse(localStorage.getItem('wc_ad_click') || 'null');
      if (kept && kept.fbclid === fb) return;
      Array.from(u.searchParams.keys()).forEach(function (k) {
        if (!/^(utm_[a-z]+|fbclid|gclid|gbraid|wbraid|ttclid|variant)$/.test(k)) u.searchParams.delete(k);
      });
      u.hash = '';
      localStorage.setItem('wc_ad_click', JSON.stringify({ fbclid: fb, at: Date.now(), landingUrl: u.toString() }));
    } catch (e) {}
  }
  function googleClick() {
    var u = new URL(location.href);
    var id = u.searchParams.get('gclid') || u.searchParams.get('gbraid') || u.searchParams.get('wbraid');
    if (!id || !/^[A-Za-z0-9_-]{1,500}$/.test(id)) return;
    var kept = JSON.parse(localStorage.getItem('wc_gad_click') || 'null');
    if (kept && kept.id === id) return;
    Array.from(u.searchParams.keys()).forEach(function (k) {
      if (!/^(utm_[a-z]+|fbclid|gclid|gbraid|wbraid|ttclid|variant)$/.test(k)) u.searchParams.delete(k);
    });
    u.hash = '';
    localStorage.setItem('wc_gad_click', JSON.stringify({ id: id, at: Date.now(), landingUrl: u.toString() }));
  }
  function keptOne(key) {
    try {
      var v = JSON.parse(localStorage.getItem(key) || 'null');
      var age = v ? Date.now() - v.at : NaN;
      return v && typeof v.landingUrl === 'string' && age > -60000 && age <= 604800000 ? { url: v.landingUrl, at: v.at } : null;
    } catch (e) { return null; }
  }
  // The newest kept ad landing for the visit beacon, after a yes to both (components/analytics/visit-beacon.tsx).
  function keptLanding(consent) {
    if (!consent.analytics || !consent.marketing) return null;
    var meta = keptOne('wc_ad_click');
    var google = keptOne('wc_gad_click');
    if (!meta) return google;
    return google && google.at > meta.at ? google : meta;
  }
  function sendVisit(kept) {
    var body = { href: location.href, referrer: document.referrer };
    if (kept) body.adClick = kept;
    send('/api/beacon', body);
  }
  function apply(consent) {
    adClick(consent);
    if (c.umami && (consent ? consent.analytics : !c.umami.waitForConsent)) {
      once('umami', function () { external(c.umami.src, { 'data-website-id': c.umami.websiteId }); });
    }
    // Chatwoot waits for the category its store picked; necessary loads it for everyone.
    if (c.chatwoot && (c.chatwoot.consent === 'necessary' || (consent && consent[c.chatwoot.consent] === true))) {
      idle(function () { load('chatwoot', c.chatwoot); });
    }
    // No yes yet: the server counts the visit without cookies (totals only); a later yes sends the full one.
    if (!(consent && consent.analytics)) {
      once('anon-visit', function () { send('/api/beacon', { href: location.href, referrer: document.referrer }); });
    }
    if (!consent) return;
    if (consent.analytics) {
      var kept = keptLanding(consent);
      // A yes to marketing after the visit was sent: once more, with the kept landing.
      if (kept && done.visit) once('ad-visit', function () { sendVisit(kept); });
      once('visit', function () {
        if (kept) done['ad-visit'] = true;
        sendVisit(kept);
        document.addEventListener('click', discoveryClick, { capture: true, passive: true });
      });
      idle(function () {
        if (c.ga4) gtag(c.ga4);
        if (c.gtm) once('gtm', function () { inline(c.gtm); });
      });
    }
    if (consent.marketing) {
      idle(function () {
        if (c.ads) gtag(c.ads);
        if (c.meta) once('meta', function () { inline(c.meta); });
        load('pixels', c.pixels);
      });
    }
  }

  // Our cookie banner (a theme without its own): from Cookie settings, and at once while
  // unanswered where the banner asks (start, below).
  if (c.consentBanner) {
    var reopen = function () {
      if (location.hash !== '#cookie-settings' || modules.consent) return;
      history.replaceState(null, '', location.pathname + location.search);
      c.consentBanner.config.reopen = true;
      load('consent', c.consentBanner);
    };
    reopen();
    window.addEventListener('hashchange', reopen);
  }
  // "Shop in AED?": asked for once the page has loaded.
  if (c.market) idle(function () { load('market', c.market); });

  // The Inbox chat: its module on idle, or at once (opening the chat) on a tap before that.
  var chatButton = c.chat && document.getElementById('wc-chat');
  if (chatButton) {
    chatButton.addEventListener('click', function () {
      var m = modules.chat;
      if (!m) { c.chat.config.openNow = true; load('chat', c.chat); } else if (!m.started) m.config.openNow = true;
    }, { once: true });
    idle(function () { load('chat', c.chat); });
  }

  // "Experiment viewed": the server only assigns shoppers who said yes to analytics.
  if (c.experiments) send('/api/experiments', { seen: c.experiments });

  function start() {
    var current = readConsent();
    if (window.__commerceConsentRegion) window.__commerceConsentRegion(current === null, current);
    if (current === null) {
      if (c.consentBanner && !modules.consent) { c.consentBanner.config.ask = true; load('consent', c.consentBanner); }
      try {
        if (!sessionStorage.getItem('wc_banner_shown')) {
          sessionStorage.setItem('wc_banner_shown', '1');
          navigator.sendBeacon('/api/consent-shown');
        }
      } catch (e) {}
    }
    apply(current);
  }
  // A page a shared cache may keep was drawn without the region: learn it once per tab.
  if (c.region === 'pending') {
    var known = null;
    try { known = sessionStorage.getItem('wc_consent_region'); } catch (e) {}
    if (known === 'open' || known === 'ask') { c.region = known; start(); }
    else {
      // A failed, odd or slow answer: no banner (REGION_FALLBACK), not saved for the tab.
      var settled = false;
      var settle = function (region, save) {
        if (settled) return;
        settled = true;
        c.region = region;
        if (save) { try { sessionStorage.setItem('wc_consent_region', region); } catch (e) {} }
        start();
      };
      setTimeout(function () { settle(c.fallback, false); }, c.regionTimeout);
      fetch('/api/consent-region', { credentials: 'same-origin' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (b) {
        if (b && (b.region === 'open' || b.region === 'ask')) settle(b.region, true);
        else settle(c.fallback, false);
      }, function () { settle(c.fallback, false); });
    }
  } else start();
  function onConsent(event) {
    window.__commerceConsentAnswer = null;
    var d = (event && event.detail) || {};
    var next = { analytics: d.analytics === true, marketing: d.marketing === true };
    var secure = location.protocol === 'https:' ? '; secure' : '';
    document.cookie = c.cookie + '=a' + (next.analytics ? 1 : 0) + 'm' + (next.marketing ? 1 : 0) + '.v' + c.v + '.t' + Math.floor(Date.now() / 1000) + '; path=/; max-age=' + c.maxAge + '; samesite=lax' + secure;
    fetch('/theme-actions/consent', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(next) }).catch(function () {});
    apply(next);
  }
  window.addEventListener('commerce:consent', onConsent);
  // An answer given before this listener existed (the banner works from the first paint).
  if (window.__commerceConsentAnswer) onConsent({ detail: window.__commerceConsentAnswer });

  // Page speed: Google's three Core Web Vitals, sent once as the page is left.
  if (window.top === window.self && !/[?&]theme-preview=/.test(location.search) && window.PerformanceObserver) {
    var vitals = {};
    var cls = 0;
    var observe = function (type, fn) {
      try { new PerformanceObserver(function (list) { list.getEntries().forEach(fn); }).observe({ type: type, buffered: true }); } catch (e) {}
    };
    observe('largest-contentful-paint', function (e) { vitals.LCP = e.startTime; });
    observe('layout-shift', function (e) { if (!e.hadRecentInput) { cls += e.value; vitals.CLS = cls; } });
    observe('event', function (e) { if (e.interactionId && (!vitals.INP || e.duration > vitals.INP)) vitals.INP = e.duration; });
    var sent = false;
    var flush = function (force) {
      if (sent || (force !== true && document.visibilityState !== 'hidden')) return;
      var readings = Object.keys(vitals).map(function (k) { return { metric: k, value: vitals[k] }; });
      if (!readings.length) return;
      sent = true;
      send('/api/vitals', { path: location.pathname, device: window.innerWidth < 768 ? 'mobile' : 'desktop', readings: readings });
    };
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('pagehide', function () { flush(true); });
  }
})();`
