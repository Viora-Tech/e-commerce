(function (L, E) {
  var root = document.querySelector('[data-slot="blocks-main-cart"]');
  if (!root) return;
  var busy = false;
  function post(action, body) {
    return fetch('/theme-actions/' + action, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body), credentials: 'same-origin'})
      .then(function (r) { return r.ok ? r.json() : null; });
  }
  function reload() { location.reload(); }
  function lineOf(el) {
    var li = el.closest('[data-slot="cart-lines"] > li');
    if (!li) return null;
    var i = Array.prototype.indexOf.call(li.parentNode.children, li);
    return L[i] ? {li: li, id: L[i][0], max: L[i][1]} : null;
  }
  function setQty(line, q) {
    if (busy) return;
    busy = true;
    root.querySelectorAll('[data-slot="cart-lines"]').forEach(function (list) {
      list.setAttribute('aria-busy', 'true');
      list.querySelectorAll('button').forEach(function (b) { b.disabled = true; });
    });
    post('cart-quantity', {lineId: line.id, quantity: q}).then(reload, reload);
  }
  var code = root.querySelector('[data-pending-code="discount"]');
  var apply = root.querySelector('.discount-field__apply');
  function clearError() {
    var p = root.querySelector('.discount-field__error[role=alert]');
    if (p) p.remove();
  }
  function showError(msg) {
    clearError();
    var p = document.createElement('p');
    p.className = 'discount-field__error text-small';
    p.setAttribute('role', 'alert');
    p.textContent = msg;
    var form = root.querySelector('.discount-field__form');
    if (form) form.after(p);
  }
  function applyCode() {
    var c = code && code.value.trim();
    if (!c) return;
    clearError();
    code.disabled = true;
    apply.disabled = true;
    post('discount-apply', {code: c}).then(function (r) {
      if (r && r.ok) return reload();
      code.disabled = false;
      apply.disabled = !code.value.trim();
      showError(E[r && r.reason] || E.invalid);
    }, function () {
      code.disabled = false;
      apply.disabled = !code.value.trim();
      showError(E.invalid);
    });
  }
  root.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('button');
    if (!t || t.disabled) return;
    var line = lineOf(t);
    if (line && t.parentNode.tagName === 'FIELDSET') {
      var q = parseInt(t.parentNode.querySelector('output').textContent, 10) || 1;
      var next = t === t.parentNode.firstElementChild ? q - 1 : q + 1;
      if (next >= 1 && !(line.max > 0 && next > line.max)) setQty(line, next);
    } else if (line) {
      setQty(line, 0);
    } else if (t === apply) {
      applyCode();
    } else if (t.classList.contains('discount-field__remove')) {
      t.disabled = true;
      post('discount-remove', {}).then(reload, reload);
    }
  });
  if (code && apply) {
    code.addEventListener('input', function () {
      var at = code.selectionStart;
      code.value = code.value.toUpperCase();
      try { code.setSelectionRange(at, at); } catch (_) {}
      apply.disabled = !code.value.trim();
    });
    code.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      applyCode();
    });
  }
  root.querySelectorAll('a[data-slot="checkout"]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      var c = code && code.value.trim();
      if (!c) return;
      e.preventDefault();
      location.assign('/checkout/start?discount=' + encodeURIComponent(c));
    });
  });
  var note = document.getElementById('blocks-cart-note');
  if (note) {
    try { note.value = localStorage.getItem('cu-order-note') || ''; } catch (_) {}
    note.addEventListener('input', function () {
      try {
        if (note.value.trim()) localStorage.setItem('cu-order-note', note.value);
        else localStorage.removeItem('cu-order-note');
      } catch (_) {}
    });
  }
})
