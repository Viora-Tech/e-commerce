/**
 * The Pixels app on a plain HTML page (`modules.ts`): the same work as `PixelEvents` and
 * `lib/pixels/track.ts` on the React page, as plain JS. Loaded by the inline island only after a
 * yes to marketing. Starts fbevents.js, initialises every pixel with the shopper's hashed advanced
 * matching from `/api/px/me` (or without it after 1.5 s), sends a PageView, then every
 * `commerce:track` event (and any reported before it loaded), each twice with one event id: to the
 * browser pixels that have the event on (`fbq('trackSingle', …, { eventID })`) and to `/api/px`.
 *
 * Config: `{ pixels: [{ id, events, browserPurchase }], init, private }` where `init` is the
 * fbevents.js loader (`fbqInit`, no `init`: this module does that) and `private` the paths nothing is sent
 * from (`lib/tracking-paths.ts`). Kept in step with `track.ts` by `pixels-module.test.ts`.
 */
export const PIXELS_MODULE = `window.__commerceIsland && window.__commerceIsland('pixels', function (c, api) {
  var EVENTS = ['PageView', 'ViewContent', 'AddToCart', 'InitiateCheckout', 'AddPaymentInfo', 'Purchase', 'Search'];
  var ADD_COUNT_KEY = 'wc_px_atc';
  api.inline(c.init);

  function allowed() {
    var p = location.pathname;
    return !c.private.some(function (x) { return p === x || p.indexOf(x + '/') === 0; });
  }
  function nextAddCount(variantId) {
    try {
      var counts = JSON.parse(sessionStorage.getItem(ADD_COUNT_KEY) || '{}');
      var n = ((counts[variantId] || 0) % 9999) + 1;
      counts[variantId] = n;
      sessionStorage.setItem(ADD_COUNT_KEY, JSON.stringify(counts));
      return n;
    } catch (e) {
      return Math.floor(Math.random() * 9999) + 1;
    }
  }
  function eventId(d) {
    if (d.eventId) return d.eventId;
    if (d.name === 'AddToCart' && d.variantId) return 'atc_' + d.variantId + '_' + nextAddCount(d.variantId);
    return crypto.randomUUID();
  }
  function data(d) {
    var o = {};
    if (typeof d.valuePaise === 'number') { o.value = Math.round(d.valuePaise) / 100; o.currency = 'INR'; }
    var ids = d.contentIds || (d.variantId ? [d.variantId] : []);
    if (ids.length) { o.content_ids = ids; o.content_type = 'product'; }
    if (typeof d.numItems === 'number') o.num_items = d.numItems;
    if (d.name === 'Search' && typeof d.searchString === 'string' && d.searchString.trim()) o.search_string = d.searchString.trim().slice(0, 100);
    return o;
  }
  /* A Meta ad click kept before the yes (lib/pixels/ad-click.ts): 7 days, then dropped. */
  var AD_CLICK_KEY = 'wc_ad_click';
  var AD_CLICK_MS = 7 * 24 * 60 * 60 * 1000;
  function adClick() {
    try {
      var v = JSON.parse(window.localStorage.getItem(AD_CLICK_KEY) || 'null');
      if (!v || typeof v.fbclid !== 'string' || !/^[A-Za-z0-9_-]{1,500}$/.test(v.fbclid) || typeof v.at !== 'number') return null;
      var age = Date.now() - v.at;
      if (age < -60000 || age > AD_CLICK_MS) { window.localStorage.removeItem(AD_CLICK_KEY); return null; }
      return v;
    } catch (e) {
      return null;
    }
  }
  /* Its _fbc (first-seen time), unless the browser has one for the same or a newer click. */
  function applyAdClick() {
    var k = adClick();
    if (!k) return;
    try {
      var m = /(?:^|; )_fbc=([^;]*)/.exec(window.document.cookie);
      if (m) {
        var parts = decodeURIComponent(m[1]).split('.');
        if (parts.slice(3).join('.') === k.fbclid || Number(parts[2]) >= k.at) return;
      }
      var left = Math.floor((k.at + AD_CLICK_MS - Date.now()) / 1000);
      if (left <= 0) return;
      window.document.cookie = '_fbc=fb.1.' + k.at + '.' + k.fbclid + '; path=/; max-age=' + left + '; samesite=lax' + (location.protocol === 'https:' ? '; secure' : '');
    } catch (e) {}
  }
  /* Manual advanced matching: SHA-256 hex values only, as /api/px/me hashes them (lib/pixels/match.ts). */
  var MATCH_KEYS = ['em', 'ph', 'fn', 'ln', 'ct', 'st', 'zp', 'country', 'external_id'];
  function match(raw) {
    var o = {}, n = 0;
    MATCH_KEYS.forEach(function (k) {
      if (raw && typeof raw[k] === 'string' && /^[0-9a-f]{64}$/.test(raw[k])) { o[k] = raw[k]; n += 1; }
    });
    return n === 0 || (n === 1 && o.country) ? null : o;
  }
  function send(d) {
    d.handled = true;
    if (EVENTS.indexOf(d.name) < 0 || !allowed()) return;
    var id = eventId(d);
    var custom = data(d);
    c.pixels.forEach(function (p) {
      if (p.events.indexOf(d.name) < 0) return;
      if (d.name === 'Purchase' && !p.browserPurchase) return;
      window.fbq('trackSingle', p.id, d.name, custom, { eventID: id });
    });
    var body = { name: d.name, eventId: id, url: location.href, productId: d.productId, variantId: d.variantId };
    if (d.name === 'AddToCart' && typeof d.numItems === 'number') body.quantity = d.numItems;
    if (d.name === 'Search' && typeof d.searchString === 'string') body.searchString = d.searchString;
    var k = adClick();
    if (k && typeof k.landingUrl === 'string') body.landingUrl = k.landingUrl;
    api.send('/api/px', body);
  }
  /* Each pixel is initialised once, with the matching when /api/px/me answers in time. */
  var started = false;
  function start(raw) {
    if (started) return;
    started = true;
    var m = match(raw);
    applyAdClick();
    c.pixels.forEach(function (p) { if (m) window.fbq('init', p.id, m); else window.fbq('init', p.id); });
    (window.__commerceTrack || []).forEach(function (d) { if (!d.handled) send(d); });
    send({ name: 'PageView' });
  }
  window.addEventListener('commerce:track', function (e) { if (started && e && e.detail) send(e.detail); });
  if (typeof fetch !== 'function') { start(null); return; }
  setTimeout(function () { start(null); }, 1500);
  fetch('/api/px/me', { credentials: 'same-origin' })
    .then(function (r) { return r.ok && r.status !== 204 ? r.json() : null; })
    .then(function (j) { start(j && j.match); }, function () { start(null); });
});
`
