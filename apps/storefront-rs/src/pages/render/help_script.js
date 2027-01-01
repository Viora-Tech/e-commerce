(function () {
  var D = "@@HELP@@";
  var input = document.getElementById('help-search');
  if (!input) return;
  var box = input.parentNode;
  var root = box.parentNode;
  var live = box.nextElementSibling;
  var card = live.nextElementSibling;
  var chips = root.querySelector('fieldset');
  var buttons = chips ? Array.prototype.slice.call(chips.querySelectorAll('button')) : [];
  // The server drew every question in order; each keeps its element (React's key).
  var els = Array.prototype.slice.call(card.querySelectorAll('details'));
  var props = els.map(function (_, i) { return i === 0; });
  var none = null;
  var clear = null;
  var query = '';
  var topic = null;
  var fold = function (s) { return s.toLocaleLowerCase().normalize('NFKD').replace(/\s+/g, ' '); };
  var draw = function () {
    var words = fold(query).split(' ').filter(Boolean);
    var shown = [];
    D.items.forEach(function (item, i) {
      if (topic && item.topic !== topic) return;
      if (words.length) {
        var hay = fold(item.question + ' ' + item.answer + ' ' + (item.topic || ''));
        if (!words.every(function (w) { return hay.indexOf(w) >= 0; })) return;
      }
      shown.push(i);
    });
    var filtered = query.trim() !== '' || topic !== null;
    buttons.forEach(function (b, i) {
      var on = (i === 0 ? null : D.topics[i - 1]) === topic;
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.className = on ? D.on : D.off;
    });
    if (query && !clear) {
      var t = document.createElement('template');
      t.innerHTML = D.clear;
      clear = t.content.firstChild;
      clear.addEventListener('click', function () { query = ''; input.value = ''; draw(); input.focus(); });
      box.appendChild(clear);
    } else if (!query && clear) {
      clear.remove();
      clear = null;
    }
    live.textContent = filtered ? (shown.length === 1 ? '1 question' : shown.length + ' questions') : '';
    els.forEach(function (el) { if (el.parentNode === card) card.removeChild(el); });
    if (none) { none.remove(); none = null; }
    if (shown.length === 0) {
      var n = document.createElement('template');
      n.innerHTML = D.none;
      none = n.content.firstChild;
      card.appendChild(none);
    }
    shown.forEach(function (i, at) {
      var el = els[i];
      var open = at === 0 && !filtered;
      if (props[i] !== open) { el.open = open; props[i] = open; }
      card.appendChild(el);
    });
  };
  input.addEventListener('input', function () { query = input.value; draw(); });
  buttons.forEach(function (b, i) {
    b.addEventListener('click', function () { topic = i === 0 ? null : D.topics[i - 1]; draw(); });
  });
})();
