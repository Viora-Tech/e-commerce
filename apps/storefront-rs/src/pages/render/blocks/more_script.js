function () {
  var esc = function (s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  };
  var money = function (p) {
    try { return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: p % 100 ? 2 : 0 }).format(p / 100); }
    catch (e) { return '₹' + (p / 100); }
  };
  var C = {
    panel: 'absolute inset-x-0 top-[calc(100%+0.5rem)] z-50 flex max-h-[70dvh] flex-col overflow-y-auto rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) bg-(--background) p-2 shadow-lg',
    heading: 'm-0 px-2 pt-1 pb-2 text-xs font-medium text-(--muted-foreground) uppercase tracking-wide',
    empty: 'm-0 p-2 text-sm text-(--muted-foreground)',
    item: 'flex items-center gap-3 rounded-[calc(var(--radius)/2)] p-2 text-(--foreground) no-underline hover:bg-(--muted) focus-visible:bg-(--muted) focus-visible:outline-none',
    thumb: 'relative size-12 shrink-0 overflow-hidden rounded-[calc(var(--radius)/2)] bg-(--muted) [&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-cover',
    name: 'line-clamp-1 text-sm font-medium',
    meta: 'text-xs text-(--muted-foreground)',
    all: 'mt-1 rounded-[calc(var(--radius)/2)] p-2 text-sm font-medium text-(--foreground) underline-offset-4 hover:underline'
  };
  // BlocksPredictiveSearch: suggestions from /api/search/suggest while the shopper types.
  function predictive(root) {
    if (root.dataset.bkOn) return;
    root.dataset.bkOn = '1';
    var input = root.querySelector('input[name=q]');
    if (!input) return;
    var m = /^bk-suggest-(\d+)-/.exec(input.getAttribute('aria-controls') || '');
    var limit = m ? Math.max(1, Number(m[1])) : 5;
    var panel = null, timer = 0, ctl = null, results = null, open = false;
    function draw() {
      var term = input.value.trim();
      if (panel) { panel.remove(); panel = null; }
      if (!open || results === null || term.length < 2) return;
      var shown = results.slice(0, limit);
      var h = shown.length === 0
        ? '<p class="' + C.empty + '">No products match “' + esc(term) + '”</p>'
        : '<p class="' + C.heading + '">Suggestions</p>' + shown.map(function (s) {
          return '<a href="/products/' + esc(s.handle) + '" class="' + C.item + '"><span class="' + C.thumb + '">' +
            (s.image ? '<img src="' + esc(s.image.url) + '" alt="" loading="lazy">' : '') +
            '</span><span class="flex min-w-0 flex-col"><span class="' + C.name + '">' + esc(s.title) + '</span><span class="' + C.meta + '">' +
            (s.available ? (s.pricePaise !== null ? esc(money(s.pricePaise)) : '') : 'Sold out') + '</span></span></a>';
        }).join('');
      h += '<a href="/search?q=' + encodeURIComponent(term) + '" class="' + C.all + '">See all results for “' + esc(term) + '”</a>';
      panel = document.createElement('div');
      panel.id = input.getAttribute('aria-controls') || '';
      panel.className = C.panel;
      panel.innerHTML = h;
      root.appendChild(panel);
    }
    input.addEventListener('input', function () {
      open = true;
      var term = input.value.trim();
      if (ctl) ctl.abort();
      clearTimeout(timer);
      if (term.length < 2) { results = null; draw(); return; }
      ctl = 'AbortController' in window ? new AbortController() : null;
      var c = ctl;
      timer = setTimeout(function () {
        fetch('/api/search/suggest?q=' + encodeURIComponent(term), c ? { signal: c.signal } : {})
          .then(function (r) { return r.ok ? r.json() : []; })
          .then(function (j) { results = j; draw(); })
          .catch(function () {});
      }, 200);
    });
    input.addEventListener('focus', function () { open = true; draw(); });
    document.addEventListener('pointerdown', function (e) { if (!root.contains(e.target)) { open = false; draw(); } });
    root.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { open = false; draw(); return; }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      var stops = Array.prototype.slice.call(root.querySelectorAll('input, a'));
      if (stops.length < 2) return;
      e.preventDefault();
      var at = stops.indexOf(document.activeElement);
      var next = e.key === 'ArrowDown' ? (at + 1) % stops.length : (at - 1 + stops.length) % stops.length;
      stops[next].focus();
    });
  }
  // BlocksPdpDescription: Read more / Show less.
  function readMore(b) {
    if (b.dataset.bkOn) return;
    b.dataset.bkOn = '1';
    var text = b.previousElementSibling;
    b.addEventListener('click', function () {
      var cut = text.classList.toggle('line-clamp-5');
      b.textContent = cut ? 'Read more' : 'Show less';
    });
  }
  function run() {
    document.querySelectorAll('[data-slot=predictive-search]').forEach(predictive);
    document.querySelectorAll('.line-clamp-5 + button[type=button]').forEach(readMore);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
  document.addEventListener('commerce:piece-ready', run);
}
