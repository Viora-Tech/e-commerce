/**
 * SOURCE OF TRUTH KEYWORDS: hero video downloaded twice, video.load autoplay, carousel video stop
 * WHAT:  A theme that stops an autoplaying background video with `preload = 'none'; load()` (Zero
 *        Drift's hero carousel, to end its download) really stops it.
 * WHY:   `load()` on a video that still has its `autoplay` attribute starts it again, unseen: the
 *        browser threw away what it had and fetched the file from the top. www.waimers.in, 21 Dec
 *        2026: one 4.6 MB clip was asked for four times in 14 seconds, 12 MB of it, and again at
 *        every turn of the carousel.
 * HOW:   Only for that exact call on a paused video whose file is still the same:
 *        - before the page has loaded, the clip restarts from what is already here, which is what
 *          the shopper saw before too (reload, autoplay, first frame), without a second download;
 *        - after it, the theme's own calls decide. `autoplay` goes, and the reload waits a moment:
 *          a `play()` in between (the slide is shown again at once) keeps the download, else the
 *          theme's `load()` runs as written.
 * WHERE: appended to the theme shim (`liquid-shim.ts`), before any theme script.
 */

/** How long a stopped clip keeps its download, in case the theme plays it again at once. */
export const STOP_GRACE_MS = 250

export const VIDEO_STOP_SCRIPT = `(function () {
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
    }, ${STOP_GRACE_MS}));
  };
  proto.play = function () {
    if (waiting.has(this)) { clearTimeout(waiting.get(this)); waiting.delete(this); }
    return play.apply(this, arguments);
  };
})();`
