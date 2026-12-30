(function () {
  var W = {"checking":"Checking…","button":"Check","change":"Change","deliversBy":"Delivery by {range}","dispatchToday":"Order now, dispatches today.","dispatchOn":"Dispatches {date}.","cod":"Cash on delivery available.","prepaidOnly":"Prepaid only for this PIN code.","fallback":"Estimate based on typical transit times.","unserviceable":"Sorry, we cannot deliver to {pin} yet.","failed":"Too many checks. Try again in a minute."};
  var B = {checking: 'Checking', button: 'Check'};
  function words(box) { return box.classList.contains('app-block-delivery-checker') ? Object.assign({}, W, B) : W; }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function lines(r, w) {
    if (!r || r.ok !== true) return [r && r.error ? String(r.error) : w.failed];
    if (!r.serviceable) return [w.unserviceable.replace('{pin}', r.pincode)];
    var out = [w.deliversBy.replace('{range}', r.dateRange), r.dispatchesToday ? w.dispatchToday : w.dispatchOn.replace('{date}', r.dispatchLabel), r.codAvailable ? w.cod : w.prepaidOnly];
    if (r.fallback) out.push(w.fallback);
    return out;
  }
  document.addEventListener('input', function (e) {
    var input = e.target;
    if (!input.matches || !input.matches('.delivery-estimate__form input')) return;
    var btn = input.form && input.form.querySelector('button[type=submit]');
    if (btn) btn.disabled = input.value.replace(/\D/g, '').length < 6;
  });
  document.addEventListener('submit', function (e) {
    var form = e.target;
    if (!form.matches || !form.matches('.delivery-estimate__form')) return;
    e.preventDefault();
    var box = form.closest('.delivery-estimate');
    var input = form.querySelector('input');
    var btn = form.querySelector('button[type=submit]');
    var w = words(box);
    var pin = input.value;
    if (pin.replace(/\D/g, '').length < 6) return;
    btn.disabled = true;
    btn.textContent = w.checking;
    var done = function (r) {
      var ok = r && r.ok === true && r.serviceable;
      var res = el('div', 'delivery-estimate__result ' + (ok ? 'is-positive' : 'is-negative'));
      lines(r, w).forEach(function (l) { res.appendChild(el('p', 'text-small', l)); });
      var change = el('button', 'delivery-estimate__change', w.change);
      change.type = 'button';
      change.addEventListener('click', function () {
        res.replaceWith(form);
        btn.textContent = w.button;
        btn.disabled = input.value.replace(/\D/g, '').length < 6;
        input.focus();
      });
      res.appendChild(change);
      form.replaceWith(res);
    };
    fetch('/theme-actions/island-delivery', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({pincode: pin}), credentials: 'same-origin'})
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(done, function () { done(null); });
  });
})();