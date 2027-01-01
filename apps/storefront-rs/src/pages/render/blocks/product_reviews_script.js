(function () {
  // The Reviews block's widget in the browser, as React's ReviewsWidget, ReviewCard, ReviewForm,
  // StarPicker and ReviewPhotoInput behave (packages/blocks/src/components/reviews/). Filled by
  // `product_reviews::script_data`; posts to the storefront's /reviews/* routes as React does.
  var D = __DATA__;
  var PAGE = 6, MAX = 5, LONG = 2000;
  var CHIP = 'inline-flex min-h-9 touch-manipulation items-center rounded-full border! border-solid! px-3.5 text-sm transition-[color,background-color,border-color,scale] duration-(--duration-press) ease-out active:scale-(--motion-press-scale)';
  var CHIP_ON = 'border-ink! bg-ink! text-bg!', CHIP_OFF = 'border-line! bg-surface! text-ink! hover:border-ink!';
  var STAR = 'flex size-11 cursor-pointer touch-manipulation items-center justify-center rounded-md transition-[color,scale] duration-(--duration-press) ease-out active:scale-(--motion-press-scale) has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand';
  var NAMES = ['', 'Poor', 'Fair', 'Okay', 'Good', 'Excellent'];
  var ERR = {
    rating: 'Please pick a star rating.', body: 'Please write a few words about the product.', name: 'Please add your name.',
    email: 'Please check your email address.', not_allowed: 'Only customers who bought this product can review it.',
    limit: 'You have sent a lot of reviews today. Please try again tomorrow.', already: 'You have already reviewed this product. Thank you!',
    product: 'This product cannot be reviewed right now.', busy: 'Too many tries. Please wait a few minutes and try again.',
    photo: 'That photo could not be added. Use a JPG, PNG or WebP picture.', generic: 'Something went wrong. Please try again.'
  };
  var FILTERS = {
    all: function () { return true; },
    photos: function (c) { return c.photos; },
    five: function (c) { return c.rating === 5; },
    four: function (c) { return c.rating === 4; },
    low: function (c) { return c.rating <= 3; }
  };
  function el(html) { var t = document.createElement('template'); t.innerHTML = html; return t.content.firstElementChild; }
  function text(s) { var d = document.createElement('div'); d.textContent = s; return d.innerHTML.replace(/"/g, '&quot;'); }
  function errorText(key) { return (key && Object.prototype.hasOwnProperty.call(ERR, key) && ERR[key]) || ERR.generic; }

  async function shrink(file) {
    try {
      var bitmap = await createImageBitmap(file);
      var scale = Math.min(1, LONG / Math.max(bitmap.width, bitmap.height));
      var canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      var ctx = canvas.getContext('2d');
      if (ctx) ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      var blob = await new Promise(function (resolve) { canvas.toBlob(resolve, 'image/jpeg', 0.85); });
      return blob || file;
    } catch (e) {
      return file;
    }
  }
  async function upload(file) {
    var blob = await shrink(file);
    var body = new FormData();
    body.set('photo', blob, file.name.replace(/\.[^.]+$/, '') || 'photo');
    var res = await fetch('/reviews/photo', { method: 'POST', body: body });
    var data = await res.json().catch(function () { return null; });
    return res.ok && data && data.ok ? { token: data.token, url: data.url } : null;
  }

  function bind(root) {
    var grid = root.firstElementChild;
    var dialog = grid && grid.querySelector(':scope > dialog');
    if (!dialog) return;
    var left = grid.firstElementChild;
    var right = grid.children.length > 2 ? grid.children[1] : null;
    var pristine = dialog.innerHTML;
    var s = { chip: 'all', shown: PAGE };
    var mounted = new Map();
    var votes = new WeakMap();

    // ---- The list: chips, cards, "Show more" (React keeps a card mounted while it stays listed) ----
    function drawList() {
      if (!right) return;
      var bar = right.firstElementChild;
      Array.prototype.forEach.call(bar.children, function (b, i) {
        var on = D.chips[i] === s.chip;
        b.setAttribute('aria-pressed', String(on));
        b.className = CHIP + ' ' + (on ? CHIP_ON : CHIP_OFF);
      });
      var list = D.cards.filter(FILTERS[s.chip] || FILTERS.all);
      var shown = list.slice(0, s.shown);
      var keep = new Map();
      var nodes = [];
      if (list.length === 0) nodes.push(el('<p class="m-0 text-muted">No reviews match this filter yet.</p>'));
      shown.forEach(function (c) {
        var node = mounted.get(c.id) || el(c.html);
        keep.set(c.id, node);
        nodes.push(node);
      });
      if (list.length > s.shown) nodes.push(el('<button type="button" class="btn btn--secondary self-start">Show more reviews</button>'));
      while (bar.nextSibling) bar.nextSibling.remove();
      nodes.forEach(function (n) { right.appendChild(n); });
      mounted = keep;
    }
    if (right) {
      Array.prototype.forEach.call(right.querySelectorAll(':scope > article'), function (a, i) { if (D.cards[i]) mounted.set(D.cards[i].id, a); });
      right.addEventListener('click', function (e) {
        var t = e.target instanceof Element ? e.target : null;
        if (!t) return;
        var bar = right.firstElementChild;
        var chip = t.closest('button');
        if (!chip) return;
        if (chip.parentElement === bar) {
          s.chip = D.chips[Array.prototype.indexOf.call(bar.children, chip)] || 'all';
          s.shown = PAGE;
          drawList();
          return;
        }
        if (chip.parentElement === right) {
          s.shown += PAGE;
          drawList();
          return;
        }
        var card = chip.closest('article');
        if (card && chip.parentElement && chip.parentElement.tagName === 'FOOTER') vote(card, chip);
      });
    }

    // ---- Helpful (ReviewCard) ----
    function vote(card, btn) {
      var id = null;
      mounted.forEach(function (node, key) { if (node === card) id = key; });
      var c = D.cards.find(function (x) { return x.id === id; });
      if (!c) return;
      var v = votes.get(card) || { helpful: c.helpful, voted: false, failed: false };
      votes.set(card, v);
      if (v.voted) return;
      function paint() {
        btn.disabled = v.voted;
        btn.setAttribute('aria-pressed', String(v.voted));
        btn.innerHTML = '<span aria-hidden="true">\u{1F44D}</span>' + (v.voted ? 'Thanks!' : '') + ' ' + v.helpful;
        var foot = btn.parentElement, st = foot.querySelector('[role="status"]');
        if (v.failed && !st) foot.appendChild(el('<span role="status">Your vote did not go through. Please try again in a moment.</span>'));
        if (!v.failed && st) st.remove();
      }
      function undo() { v.voted = false; v.helpful -= 1; v.failed = true; paint(); }
      v.voted = true; v.failed = false; v.helpful += 1; paint();
      fetch('/reviews/helpful', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: c.id }) })
        .then(function (res) {
          return res.json().catch(function () { return null; }).then(function (data) {
            if (res.ok && data && data.ok && typeof data.count === 'number') { v.helpful = data.count; paint(); } else undo();
          });
        })
        .catch(undo);
    }

    // ---- The form (ReviewForm; a fresh one each time "Write a review" opens it) ----
    var f;
    function fresh() {
      f = { rating: 0, photos: [], uploading: 0, error: null, sending: false, done: null };
    }
    fresh();
    function form() { return dialog.querySelector('form'); }
    function paintStars() {
      var fm = form();
      if (!fm) return;
      Array.prototype.forEach.call(fm.querySelectorAll('fieldset label'), function (l, i) {
        l.className = STAR + ' ' + (i + 1 <= f.rating ? 'text-brand' : 'text-line');
      });
      fm.querySelector('fieldset p').textContent = f.rating > 0 ? f.rating + ' out of 5 \u00b7 ' + (NAMES[f.rating] || '') : 'Tap a star';
    }
    function paintPhotos() {
      var fm = form();
      if (!fm) return;
      var input = fm.querySelector('input[type="file"]'), box = input.parentElement, tiles = input.nextElementSibling;
      tiles.innerHTML = f.photos.map(function (p) {
        return '<span class="relative size-16 overflow-hidden rounded-md border border-line"><img src="' + text(p.url) + '" alt="" class="size-full object-cover"/><button type="button" aria-label="Remove photo" class="absolute top-0.5 right-0.5 flex size-6 touch-manipulation items-center justify-center rounded-full bg-bg/90! text-ink">' + D.close + '</button></span>';
      }).join('') + new Array(f.uploading + 1).join('<span class="flex size-16 animate-pulse items-center justify-center rounded-md border border-line bg-surface text-xs text-muted">Adding photo...</span>');
      var add = tiles.nextElementSibling;
      var room = f.photos.length + f.uploading < MAX;
      if (room && !add) box.appendChild(el('<button type="button" class="flex min-h-14 w-full touch-manipulation items-center justify-center rounded-md border! border-dashed! border-line! text-sm text-muted transition-colors hover:text-ink">Add up to ' + MAX + ' photos</button>'));
      if (!room && add) add.remove();
    }
    function paintError() {
      var fm = form();
      if (!fm) return;
      var send = fm.querySelector('button[type="submit"]'), now = fm.querySelector('[role="alert"]');
      if (!f.error) { if (now) now.remove(); return; }
      if (!now) { now = el('<p class="m-0 text-sm text-danger" role="alert"></p>'); fm.insertBefore(now, send); }
      now.textContent = f.error;
    }
    function paintSending() {
      var fm = form();
      if (!fm) return;
      var send = fm.querySelector('button[type="submit"]');
      send.disabled = f.sending;
      send.textContent = f.sending ? 'Sending...' : 'Send review';
    }
    function paintDone() {
      dialog.innerHTML = '<div class="flex flex-col items-start gap-3 p-6"><h2 class="m-0 text-xl font-semibold text-ink">Thank you!</h2><p class="m-0 text-ink">' +
        (f.done === 'published' ? 'Your review is live on this page.' : 'Your review will show here once the store has had a look.') +
        '</p><button type="button" class="btn btn--primary">Done</button></div>';
    }
    function open() {
      fresh();
      dialog.innerHTML = pristine;
      dialog.showModal();
    }
    var writeBtn = left && left.querySelector(':scope > button');
    if (writeBtn) writeBtn.addEventListener('click', open);

    dialog.addEventListener('click', function (e) {
      var t = e.target instanceof Element ? e.target : null;
      var b = t && t.closest('button');
      if (!b || b.type === 'submit') return;
      if (f.done) {
        if (f.done === 'published') window.location.reload(); else dialog.close();
        return;
      }
      var fm = form();
      if (b.getAttribute('aria-label') === 'Close' && b.closest('header')) { dialog.close(); return; }
      if (b.getAttribute('aria-label') === 'Remove photo') {
        var tile = b.parentElement, at = Array.prototype.indexOf.call(tile.parentElement.children, tile);
        var token = f.photos[at] && f.photos[at].token;
        f.photos = f.photos.filter(function (p) { return p.token !== token; });
        paintPhotos();
        return;
      }
      var input = fm && fm.querySelector('input[type="file"]');
      if (input && b.parentElement === input.parentElement) input.click();
    });
    dialog.addEventListener('change', async function (e) {
      var t = e.target;
      if (!(t instanceof HTMLInputElement)) return;
      if (t.type === 'radio' && t.name === 'rating') { f.rating = Number(t.value); paintStars(); return; }
      if (t.type !== 'file') return;
      var files = Array.prototype.slice.call(t.files || []).slice(0, MAX - f.photos.length);
      t.value = '';
      if (files.length === 0) return;
      var before = f.photos, mine = f;
      f.uploading = files.length;
      paintPhotos();
      var added = [];
      for (var i = 0; i < files.length; i++) {
        var done = await upload(files[i]).catch(function () { return null; });
        if (mine !== f) return;
        if (done) added.push(done);
        else { f.error = ERR.photo; paintError(); }
        f.uploading -= 1;
        paintPhotos();
      }
      f.photos = before.concat(added).slice(0, MAX);
      paintPhotos();
    });
    dialog.addEventListener('submit', async function (e) {
      e.preventDefault();
      var fm = e.target, mine = f;
      if (f.rating === 0) { f.error = ERR.rating; paintError(); return; }
      var body = new FormData(fm);
      body.set('product_id', D.productId);
      body.set('rating', String(f.rating));
      f.photos.forEach(function (p) { body.append('photos', p.token); });
      f.sending = true; f.error = null;
      paintSending(); paintError();
      try {
        var res = await fetch('/reviews/submit', { method: 'POST', body: body });
        var data = await res.json().catch(function () { return null; });
        if (mine !== f) return;
        if (res.ok && data && data.ok) f.done = data.status;
        else f.error = errorText(data && data.ok === false ? data.error : undefined);
      } catch (err) {
        if (mine !== f) return;
        f.error = ERR.generic;
      }
      f.sending = false;
      if (f.done) paintDone(); else { paintSending(); paintError(); }
    });

    // `?write_review` (a "Write a review" button elsewhere) or a review card's `?write=1`.
    var q = new URLSearchParams(window.location.search);
    var asked = q.has('write_review') || (q.getAll('write').length === 1 && q.get('write') === '1');
    if (asked && D.write === 'open') dialog.showModal();
  }

  Array.prototype.forEach.call(document.querySelectorAll('[id="reviews"]'), bind);
})();
