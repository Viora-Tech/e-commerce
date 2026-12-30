/**
 * SOURCE OF TRUTH KEYWORDS: plain delivery checker, PIN code delivery date, delivery island
 * WHAT:  The product box's PIN code delivery check on a plain page (`showDeliveryEstimate`): the
 *        form React's `DeliveryEstimateWidget` draws before a check (`deliveryEstimateHtml`), the
 *        few rules its buttons need there (`DELIVERY_CSS`: the React page has the whole blocks
 *        stylesheet, the plain page only the box's files) and the script that answers it
 *        (`DELIVERY_ISLAND`). The script also answers the Blocks theme's checker
 *        (`.app-block-delivery-checker`, Rust `blocks/more.rs`), with that block's words.
 * WHY:   The box handed back to React for this one switch; the answer itself still comes from
 *        `estimateDeliveryAction` (`/theme-actions/island-delivery`), the same path as React's.
 * WHERE: `html.ts` puts the form after the dispatch line; `page.ts` / `render.ts` add the rules
 *        and the script. The Rust storefront writes the same bytes (`main_product/html.rs`,
 *        `generated/main-product-delivery.*`, written by `tools/page_parity/gen_cart_page.tsx`).
 */
import { deliveryEstimateContent as content } from '@/data/product'

const esc = (v: string) =>
  v
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')

/** The widget before a check: the heading, the PIN code field and Check (off until 6 digits). */
export function deliveryEstimateHtml(heading: string = content.heading): string {
  return `<div class="delivery-estimate"><p class="delivery-estimate__heading text-caption">${esc(heading)}</p><form class="delivery-estimate__form"><input class="field__input" inputMode="numeric" autoComplete="postal-code" placeholder="${esc(content.placeholder)}" aria-label="${esc(content.placeholder)}" value=""/><button type="submit" class="btn btn--secondary btn--small" disabled="">${esc(content.button)}</button></form></div>`
}

/** `.btn`, `.btn--secondary` and `.btn--small` from the blocks' base.css, kept to the widget. */
export const DELIVERY_CSS =
  '.delivery-estimate .btn{display:inline-flex;align-items:center;justify-content:center;gap:var(--space-2);height:var(--field-height);padding-inline:var(--space-4);border-radius:var(--radius-button,var(--radius-m));font-family:var(--font-body);font-size:12px;font-weight:500;letter-spacing:.02em;text-transform:var(--btn-transform,uppercase);white-space:nowrap;border:1px solid var(--color-ink);background-color:transparent;color:var(--color-ink);cursor:pointer}.delivery-estimate .btn:disabled{opacity:.5;cursor:not-allowed}@media (hover:hover) and (pointer:fine){.delivery-estimate .btn:not(:disabled):hover{background-color:var(--color-ink);color:var(--color-bg)}}'

/** Words the script says, by widget: the box's (`deliveryEstimateContent`) and the Blocks block's. */
const WORDS = {
  checking: content.checking,
  button: content.button,
  change: content.change,
  deliversBy: content.deliversBy('{range}'),
  dispatchToday: content.dispatchToday,
  dispatchOn: content.dispatchOn('{date}'),
  cod: content.cod,
  prepaidOnly: content.prepaidOnly,
  fallback: content.fallback,
  unserviceable: content.unserviceable('{pin}'),
  failed: content.rateLimited,
}

/**
 * Delegated from the document, so a variant swap that redraws the form keeps working: Check turns
 * on at six digits, a check posts the PIN code and draws the answer in place of the form (the
 * tone classes React's widget uses), Change brings the form back with the code kept.
 */
export const DELIVERY_ISLAND = `(function () {
  var W = ${JSON.stringify(WORDS).replace(/</g, '\\u003c')};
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
    if (btn) btn.disabled = input.value.replace(/\\D/g, '').length < 6;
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
    if (pin.replace(/\\D/g, '').length < 6) return;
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
        btn.disabled = input.value.replace(/\\D/g, '').length < 6;
        input.focus();
      });
      res.appendChild(change);
      form.replaceWith(res);
    };
    fetch('/theme-actions/island-delivery', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({pincode: pin}), credentials: 'same-origin'})
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(done, function () { done(null); });
  });
})();`
