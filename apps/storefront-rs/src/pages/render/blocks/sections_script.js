function (P) {
  // BlocksDismiss: a closed announcement bar stays closed for the visit.
  function dismiss(root) {
    var b = root.querySelector(':scope > button[aria-label]');
    var id = root.getAttribute('data-block-id') || '';
    if (!b || b.dataset.bkOn) return;
    b.dataset.bkOn = '1';
    try { if (sessionStorage.getItem('bk-dismissed:' + id) === '1') root.hidden = true; } catch (e) {}
    b.addEventListener('click', function () {
      root.hidden = true;
      try { sessionStorage.setItem('bk-dismissed:' + id, '1'); } catch (e) {}
    });
  }
  // KitPopupControls.
  function popup(overlay) {
    if (overlay.dataset.bkOn) return;
    overlay.dataset.bkOn = '1';
    var c = P[overlay.getAttribute('data-block-id') || 'popup'];
    var button = overlay.querySelector('[role=dialog] > button[aria-label]');
    if (!c || !button) return;
    try {
      var at = Number(localStorage.getItem(c.key));
      if (c.again > 0 && isFinite(at) && at > 0 && Date.now() - at < c.again * 86400000) return;
    } catch (e) {}
    var shown = false;
    function open() {
      if (shown) return;
      shown = true;
      overlay.hidden = false;
      button.focus();
    }
    function close() {
      overlay.hidden = true;
      try { localStorage.setItem(c.key, String(Date.now())); } catch (e) {}
    }
    button.addEventListener('click', close);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !overlay.hidden) close(); });
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
    if (c.trigger === 'delay') setTimeout(open, c.delay * 1000);
    if (c.trigger === 'exit') document.addEventListener('mouseout', function (e) { if (e.clientY <= 0) open(); });
    if (c.trigger === 'scroll')
      window.addEventListener('scroll', function () {
        var max = document.documentElement.scrollHeight - window.innerHeight;
        if (max > 0 && window.scrollY / max >= 0.5) open();
      }, { passive: true });
  }
  // KitStickyControls: in once past the first screen.
  function sticky(bar) {
    if (bar.dataset.bkOn || !bar.querySelector(':scope > span[hidden]')) return;
    bar.dataset.bkOn = '1';
    var away = bar.classList.contains('top-0') ? '-translate-y-full' : 'translate-y-full';
    function read() { bar.classList.toggle(away, window.scrollY < window.innerHeight * 0.8); }
    read();
    window.addEventListener('scroll', read, { passive: true });
  }
  // InViewVideo: an autoplaying clip plays while a quarter of it is on screen.
  function clip(v) {
    if (v.dataset.bkOn || !v.muted || v.autoplay || !('IntersectionObserver' in window)) return;
    v.dataset.bkOn = '1';
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var net = navigator.connection;
    if (net && (net.saveData || /2g/.test(net.effectiveType || ''))) return;
    new IntersectionObserver(function (es) {
      if (es[0] && es[0].isIntersecting) { var p = v.play(); if (p && p.catch) p.catch(function () {}); }
      else v.pause();
    }, { threshold: 0.25 }).observe(v);
  }
  function run() {
    document.querySelectorAll('[data-dismissible]').forEach(dismiss);
    document.querySelectorAll('[data-kit-popup]').forEach(popup);
    document.querySelectorAll('[data-kit-sticky]').forEach(sticky);
    document.querySelectorAll('video[data-block-id][preload=none],video[data-block-id][preload=metadata]').forEach(clip);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
  document.addEventListener('commerce:piece-ready', run);
}
