import type { BreakLook, BreakProduct, QuantityBreakDeal } from '@commerce/blocks/quantity-breaks'
import {
  CURRENCIES,
  formatPresentment,
  formatPresentmentCart,
  hasFixedPrice,
  isCurrency,
  type MarketPricing,
} from '@commerce/money'
import { BREAKS_DRAW } from './breaks-draw'

/**
 * SOURCE OF TRUTH KEYWORDS: plain Quantity breaks, tier cards in the plain buy box
 * WHAT:  The Quantity breaks app's tier cards above the plain buy box's buttons: the data they
 *        are drawn from (`PlainBreaks`), the first state's HTML with the island's data
 *        (`breaksHtml`), their stylesheet (`BREAKS_CSS`, the Tailwind classes of
 *        `quantity-break-*.tsx` written out, as the page has no Tailwind) and their island
 *        (`BREAKS_ISLAND`: picking a tier, each item's variant, the gift's colour, the add-ons;
 *        Add to cart and Buy it now then post the pick to `/theme-actions/break-add` and
 *        `/theme-actions/break-buy-now`, `addBreakAction` / `buyBreakNowAction`).
 * WHY:   Waimers sells with a deal on most products; the box could not be drawn plain with one.
 *        Every amount is `qbTierAmount`'s (= `tierAmount`), and the server prices the add again.
 * WHERE: `load.ts` builds the data, `html.ts` puts the cards in the `aboveBuy` slot,
 *        `render.ts` adds the island; Rust: `src/pages/render/main_product/breaks.rs`.
 */

export type PlainBreaks = {
  deal: QuantityBreakDeal
  /** Without `numericId`: the plain box posts our own ids. */
  product: BreakProduct
  look: BreakLook
  /** `breakStyleVars` as an inline style: the `--qb-*` colours and the corners. */
  style: string
}

type Pick = {
  count: number
  total: string
  problem: string | null
  picks: string[]
  body: unknown
}
type Draw = (
  data: PlainBreaks,
  state: {
    variantId: string | null
    quantity: number
    chosen: Record<number, string>
    gifts: Record<number, string>
    ticked: string[]
  },
  money: (paise: number) => string,
  cart: {
    fmt: (paise: number, picks: { id: string; pricePaise: number }[], gross: number) => string
    fixed: (id: string) => boolean
  } | null,
) => { html: string; pick: Pick | null }

// The same source the island runs, so the first state and every later one draw alike.
const draw = new Function(`${BREAKS_DRAW}\nreturn qbDraw`)() as Draw

/**
 * A market's pricing as the island converts with it (`presentmentMinor` + `formatMoney`, keys in
 * one fixed order, Rust writes the same): a currency the page cannot word stays in rupees.
 */
export type BreaksMarket = {
  currency: string
  rate: number
  adjustmentBp: number
  rounding: MarketPricing['rounding']
  digits: number
  locale: string
  /** The catalog's fixed prices of the product's variants (minor units), when it has any. */
  fixed?: Record<string, number>
}

export function breaksMarket(p: MarketPricing, variantIds: readonly string[] = []): BreaksMarket {
  if (!isCurrency(p.currency)) {
    return { currency: 'INR', rate: 1, adjustmentBp: 0, rounding: 'none', digits: 2, locale: 'en-IN' }
  }
  const meta = CURRENCIES[p.currency]
  const fixed = variantIds.flatMap((id): [string, number][] => {
    const minor = p.fixedMinor?.[id]
    return minor === undefined ? [] : [[id, minor]]
  })
  return {
    currency: p.currency,
    rate: p.rate,
    adjustmentBp: p.adjustmentBp,
    rounding: p.rounding,
    digits: meta.minorUnit,
    locale: meta.defaultLocale,
    ...(fixed.length > 0 ? { fixed: Object.fromEntries(fixed) } : {}),
  }
}

/**
 * The tier cards as the page opens (the default tier on the page's variant), or '' for none. In
 * a market every amount is `formatPresentment`'s, as React's `useFormatPaise` / `useFormatCart`.
 */
export function breaksHtml(
  data: PlainBreaks,
  money: (paise: number) => string,
  moneyFormat: string | null,
  pricing: MarketPricing | null = null,
): string {
  // A catalog's fixed prices: React's cards sum them per line and drop "each" (`useBreakCards`).
  const cart =
    pricing && data.product.variants.some((v) => hasFixedPrice(pricing, v.id))
      ? {
          fmt: (paise: number, picks: { id: string; pricePaise: number }[], gross: number) =>
            formatPresentmentCart(
              paise,
              picks.map((v) => ({
                variantId: v.id,
                quantity: 1,
                unitPricePaise: v.pricePaise,
                linePaise: v.pricePaise,
              })),
              gross,
              pricing,
            ),
          fixed: (id: string) => hasFixedPrice(pricing, id),
        }
      : null
  const out = draw(
    data,
    { variantId: null, quantity: data.deal.defaultQuantity, chosen: {}, gifts: {}, ticked: [] },
    pricing ? (paise) => formatPresentment(paise, pricing) : money,
    cart,
  )
  if (!out.html) return ''
  const json = JSON.stringify({
    ...data,
    f: moneyFormat,
    ...(pricing ? { m: breaksMarket(pricing, data.product.variants.map((v) => v.id)) } : {}),
  }).replace(/</g, '\\u003c')
  return `${out.html}<script type="application/json" data-qb-data>${json}</script>`
}

// ---- `breakStyleVars` ----

const PAGE_VARS: [string, string][] = [
  ['--qb-bg', 'var(--background, var(--color-bg, #ffffff))'],
  ['--qb-ink', 'var(--foreground, var(--color-ink, #16181d))'],
  ['--qb-muted', 'var(--muted-foreground, var(--color-muted, #6b6f78))'],
  ['--qb-line', 'var(--border, var(--color-line, #e7e8eb))'],
  ['--qb-accent', 'var(--primary, var(--color-brand, #16181d))'],
  ['--qb-accent-ink', 'var(--primary-foreground, var(--color-on-brand, #ffffff))'],
  ['--qb-save', 'var(--color-success, #1f7a3d)'],
]

const CORNERS: Record<BreakLook['corners'], string> = {
  theme: 'var(--radius-card, 0.75rem)',
  square: '0rem',
  small: '0.375rem',
  medium: '0.75rem',
  large: '1.25rem',
}

/** Black or white, whichever reads better on a hex colour (WCAG relative luminance). */
function inkOn(hex: string): string {
  const part = (i: number) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const light = 0.2126 * part(1) + 0.7152 * part(3) + 0.0722 * part(5)
  return light > 0.179 ? '#000000' : '#ffffff'
}

export type BreakColours = {
  background: string
  text: string
  muted: string
  line: string
  accent: string
  accentText: string
  savings: string
}

/** `breakStyleVars(look, theme)` as the style attribute React writes (keys in its order). */
export function breakStyle(look: BreakLook, theme: BreakColours | null): string {
  const vars = new Map<string, string>(
    theme
      ? [
          ['--qb-bg', theme.background],
          ['--qb-ink', theme.text],
          ['--qb-muted', theme.muted],
          ['--qb-line', theme.line],
          ['--qb-accent', theme.accent],
          ['--qb-accent-ink', theme.accentText],
          ['--qb-save', theme.savings],
        ]
      : PAGE_VARS,
  )
  if (look.accentColour) {
    vars.set('--qb-accent', look.accentColour)
    vars.set('--qb-accent-ink', inkOn(look.accentColour))
  }
  if (look.savingColour) vars.set('--qb-save', look.savingColour)
  if (look.cardColour) {
    vars.set('--qb-bg', look.cardColour)
    vars.set('--qb-ink', inkOn(look.cardColour))
    vars.set('--qb-muted', `color-mix(in srgb, ${inkOn(look.cardColour)} 72%, ${look.cardColour})`)
  }
  vars.set('--qb-radius', CORNERS[look.corners])
  return [...vars].map(([k, v]) => `${k}:${v}`).join(';')
}

// ---- Styles (the Tailwind classes of `quantity-break-*.tsx` and `break-styles.ts`) ----

export const BREAKS_CSS = [
  '.qb{margin:0!important;display:flex;width:100%;min-width:0;flex-direction:column;gap:.75rem;border:0!important;padding:0!important;text-align:left;-webkit-font-smoothing:antialiased}',
  '.qb-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border-width:0}',
  ".qb-heading{margin:0!important;display:flex;align-items:center;gap:.75rem;font-size:.75rem!important;line-height:1.5!important;font-weight:600;letter-spacing:.08em!important;color:var(--qb-ink)!important;text-transform:uppercase}.qb-heading::before,.qb-heading::after{content:'';height:1px;flex:1;background:var(--qb-line)}",
  '.qb-card{position:relative;border-radius:var(--qb-radius);background:var(--qb-bg);color:var(--qb-ink);transition:box-shadow .15s ease-out,background-color .15s ease-out;box-shadow:inset 0 0 0 .0625rem var(--qb-line)}',
  '.qb-card:hover{box-shadow:inset 0 0 0 .0625rem var(--qb-muted)}',
  '.qb-card.is-picked{background:color-mix(in srgb,var(--qb-accent) 8%,var(--qb-bg));box-shadow:inset 0 0 0 .125rem var(--qb-accent)}',
  '.qb-card.is-off{opacity:.55}.qb-card.is-off .qb-row{cursor:not-allowed}',
  '.qb-card:has(input:focus-visible){outline:2px solid var(--qb-accent);outline-offset:2px}',
  '.qb-card--addon{border:1px dashed var(--qb-muted)}',
  '.qb-row{position:relative;margin:0!important;display:flex;min-height:2.75rem;width:100%;align-items:center;gap:.75rem;padding:.875rem 1rem!important;text-align:left!important;text-transform:none!important;letter-spacing:normal!important;cursor:pointer}',
  '.qb-input{position:absolute!important;margin:0!important;width:1px!important;height:1px!important;opacity:0!important}',
  ".qb-radio{display:grid;width:1.25rem;height:1.25rem;flex-shrink:0;place-items:center;border-radius:9999px;border:.09375rem solid var(--qb-muted)}.qb-radio::after{content:'';width:.625rem;height:.625rem;border-radius:9999px;background:var(--qb-accent);transform:scale(0);transition:transform .15s}",
  '.qb-card.is-picked .qb-radio{border-color:var(--qb-accent)}.qb-card.is-picked .qb-radio::after{transform:scale(1)}',
  '.qb-count{display:none;width:2.75rem;height:2.75rem;flex-shrink:0;place-items:center;border-radius:.5rem;background:color-mix(in srgb,var(--qb-ink) 6%,var(--qb-bg));font-size:.8125rem;font-weight:700;font-variant-numeric:tabular-nums}',
  '@media (min-width:22rem){.qb-count{display:grid}.qb-items{padding-left:3rem!important}.qb-gift,.qb-next{margin-left:3rem!important}}',
  '.qb-main{display:flex;min-width:0;flex:1;flex-direction:column;gap:.125rem}',
  '.qb-head{display:flex;flex-wrap:wrap;align-items:center;column-gap:.5rem;row-gap:.25rem}',
  '.qb-title{font-size:.9375rem;line-height:1.375;font-weight:600}',
  '.qb-pill{border-radius:9999px;background:color-mix(in srgb,var(--qb-save) 14%,var(--qb-bg));padding:.125rem .5rem;font-size:.75rem;line-height:1.375;font-weight:600;white-space:nowrap;color:color-mix(in srgb,var(--qb-save) 80%,var(--qb-ink))}',
  '.qb-sub{font-size:.8125rem;line-height:1.375;color:var(--qb-muted)}',
  '.qb-prices{display:flex;flex-shrink:0;flex-direction:column;align-items:flex-end}',
  '.qb-price{font-size:1rem;line-height:1.375;font-weight:700;white-space:nowrap;font-variant-numeric:tabular-nums}',
  '.qb-was{font-size:.8125rem;line-height:1.375;white-space:nowrap;color:var(--qb-muted);font-variant-numeric:tabular-nums;text-decoration:line-through}',
  '.qb-badge{position:absolute;top:-.625rem;right:.75rem;z-index:1;border-radius:9999px;background:var(--qb-accent);padding:.125rem .625rem;font-size:.6875rem;line-height:1.5;font-weight:600;white-space:nowrap;color:var(--qb-accent-ink)}',
  '.qb-badge--tag{right:auto!important;left:.75rem;text-transform:uppercase}',
  '.qb-items{display:flex;flex-direction:column;gap:.5rem;padding:0 1rem .875rem;container-type:inline-size}.qb-items>p{margin:0!important}',
  '.qb-item{display:flex;align-items:center;gap:.5rem}.qb-num{width:1.25rem;flex-shrink:0;font-variant-numeric:tabular-nums}',
  '@container (max-width:24rem){.qb-item--many{flex-wrap:wrap}.qb-item--many .qb-select:nth-child(2){flex-basis:calc(100% - 1.75rem)}.qb-item--many .qb-select:nth-child(3){margin-left:1.75rem!important}}',
  '.qb-item--many .qb-select:nth-child(2){flex-grow:1.8}',
  '.qb-select{height:2.75rem!important;min-height:0!important;width:auto!important;min-width:0;max-width:100%;flex:1;cursor:pointer;appearance:auto;border-radius:.5rem!important;border:1px solid var(--qb-line)!important;background:var(--qb-bg)!important;padding:0 .5rem!important;font-size:.8125rem!important;color:var(--qb-ink)!important;box-shadow:none!important}',
  '.qb-select:focus-visible{outline:2px solid var(--qb-accent)!important}',
  '@media (min-width:40rem){.qb-select{height:2rem!important}}',
  '.qb-gift{margin:0 1rem .875rem!important;display:flex;flex-direction:column;gap:.5rem;border-radius:.5rem;background:color-mix(in srgb,var(--qb-accent) 10%,var(--qb-bg));padding:.625rem}',
  '.qb-gift-row{display:flex;align-items:center;gap:.75rem}',
  '.qb-gift-icon{display:grid;width:2.25rem;height:2.25rem;flex-shrink:0;place-items:center;border-radius:.375rem;background:var(--qb-accent);color:var(--qb-accent-ink)}.qb-gift-svg{width:1.25rem;height:1.25rem}',
  '.qb-gift-title{font-size:.8125rem;line-height:1.375;font-weight:600}',
  '.qb-free{font-size:.8125rem;line-height:1.375;font-weight:700;color:var(--qb-save);text-transform:uppercase}',
  '.qb-next{margin:0 1rem .875rem!important;border-radius:.5rem;border:1px dashed var(--qb-muted);padding:.5rem .75rem}',
  '.qb-addons{margin:0!important;display:flex;flex-direction:column;gap:.5rem;border:0!important;padding:0!important}',
  '.qb-check{width:1.25rem!important;height:1.25rem!important;flex-shrink:0;cursor:pointer;accent-color:var(--qb-accent)}',
  '.qb-addon-title{font-size:.875rem;line-height:1.375;font-weight:600}.qb-addon-price{font-size:.875rem;line-height:1.375;font-weight:700;font-variant-numeric:tabular-nums}',
  '.qb-short{margin:0!important;font-size:.8125rem!important;font-weight:500;color:color-mix(in srgb,#dc2626 85%,var(--qb-ink))!important}',
  '@media (prefers-reduced-motion:reduce){.qb-card,.qb-radio::after{transition:none}}',
].join('')

// ---- Island ----

/**
 * The cards' script: redraws them with `qbDraw` on every pick and on the box's variant change
 * (`wc:variant`), relabels the buy button ("Add 2 to cart · ₹7,198"), keeps a shown quantity
 * box on the picked count, and hands the main island (`island.ts`) the add and Buy it now for
 * the pick (`box.wcBreak`). Money in the browser: the store's money format, else rupees.
 */
export const BREAKS_ISLAND = `(function () {
  var box = document.querySelector('[data-wc-product-box]');
  var dataEl = box && box.querySelector('[data-qb-data]');
  if (!box || !dataEl) return;
  var data;
  try { data = JSON.parse(dataEl.textContent || '{}'); } catch (e) { return; }
  ${BREAKS_DRAW}
  var inr = null;
  // A market (\`breaksMarket\`): \`formatPresentment\`, rate, adjustment and rounding, then the
  // currency's own words (\`formatMoney\`).
  function minorOf(paise) {
    var m = data.m, minor = paise;
    if (!(m.currency === 'INR' && m.rate === 1 && m.adjustmentBp === 0) && paise !== 0) {
      var scale = Math.pow(10, m.digits);
      var major = (Math.abs(paise) / 100) * m.rate * (1 + m.adjustmentBp / 10000);
      var units;
      if (m.rounding === 'whole') units = Math.round(major) * scale;
      else if (m.rounding === 'x99') units = m.digits === 0 ? Math.ceil(major) : (Math.floor(major + 1e-9) + 1) * scale - scale / 100;
      else units = Math.round(major * scale);
      minor = (paise < 0 ? -1 : 1) * Math.max(units, 0);
    }
    return minor;
  }
  function wordMinor(minor) {
    var m = data.m;
    var value = minor / Math.pow(10, m.digits);
    var digits = Number.isInteger(value) ? 0 : m.digits;
    return new Intl.NumberFormat(m.locale, { style: 'currency', currency: m.currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
  }
  function market(paise) { return wordMinor(minorOf(paise)); }
  // \`formatPresentmentCart\`: fixed unit prices summed per line, the rest shifted by the same.
  var fx = data.m && data.m.fixed;
  var cart = fx ? {
    fixed: function (id) { return fx[id] !== undefined; },
    fmt: function (paise, picks, gross) {
      if (!picks.some(function (v) { return fx[v.id] !== undefined; })) return market(paise);
      var sub = picks.reduce(function (n, v) { return n + (fx[v.id] !== undefined && v.pricePaise > 0 ? fx[v.id] : minorOf(v.pricePaise)); }, 0);
      return wordMinor(Math.max(0, minorOf(paise) + sub - minorOf(gross)));
    }
  } : null;
  function money(paise) {
    if (data.m) return market(paise);
    var f = data.f;
    if (f) {
      var major = paise / 100;
      var group = function (n, sep) { return n.replace(/\\B(?=(\\d{3})+(?!\\d))/g, sep); };
      var parts = function (d, th, pt) {
        var s = Math.abs(major).toFixed(d).split('.');
        return (major < 0 ? '-' : '') + group(s[0], th) + (s[1] ? pt + s[1] : '');
      };
      return f.replace(/{{\\s*(\\w+)\\s*}}/g, function (_, n) {
        if (n === 'amount_no_decimals') return parts(0, ',', '.');
        if (n === 'amount_with_comma_separator') return parts(2, '.', ',');
        if (n === 'amount_no_decimals_with_comma_separator') return parts(0, '.', ',');
        if (n === 'amount_with_apostrophe_separator') return parts(2, "'", '.');
        if (n === 'amount_no_decimals_with_space_separator') return parts(0, ' ', '.');
        if (n === 'amount_with_space_separator') return parts(2, ' ', ',');
        return parts(2, ',', '.');
      });
    }
    var whole = paise % 100 === 0;
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(paise / 100);
  }
  var fromUrl = new URLSearchParams(location.search).get('variant');
  var known = data.product.variants.some(function (v) { return v.id === fromUrl; });
  var state = { variantId: known ? fromUrl : null, quantity: data.deal.defaultQuantity, chosen: {}, gifts: {}, ticked: [] };
  var pick = null;
  var labels = null;
  function buttons() {
    var add = box.querySelector('[data-wc-add]');
    var now = box.querySelector('[data-wc-buy-now]');
    return { add: add, label: add && add.querySelector('.btn__label'), now: now };
  }
  function redraw() {
    var out = qbDraw(data, state, money, cart);
    var el = box.querySelector('[data-quantity-breaks]');
    pick = out.pick;
    if (el) {
      if (out.html) el.outerHTML = out.html; else el.remove();
    } else if (out.html) {
      var slot = box.querySelector('.wc-part[data-wc-part="above"]');
      if (slot) slot.insertAdjacentHTML('afterbegin', out.html);
    }
    var b = buttons();
    if (b.label) {
      if (!labels) labels = b.label.textContent;
      b.label.textContent = pick ? 'Add ' + pick.count + ' to cart \\u00b7 ' + pick.total : labels;
    }
    [b.add, b.now].forEach(function (btn) {
      if (!btn) return;
      btn.disabled = Boolean(pick && pick.problem);
    });
    if (pick && !data.look.hideStepper) {
      var input = box.querySelector('.quantity-input__field');
      if (input) input.value = String(pick.count);
    }
  }
  function post(path, body) {
    return fetch(path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', accept: 'application/json' } })
      .then(function (res) { return res.json(); });
  }
  box.wcBreak = {
    active: function () { return Boolean(pick); },
    add: function (refusal, busy, btn) {
      busy(btn, true);
      post('/theme-actions/break-add', pick.body).then(function (b) {
        if (b && b.error) { refusal(b.error); busy(btn, false); return; }
        location.href = '/cart';
      }, function () { busy(btn, false); });
    },
    /** The EMI sheet's "Buy with EMI": the picked tier, checked out with that way to pay. */
    buyWith: function (pay) { return post('/theme-actions/break-buy-now', Object.assign({}, pick.body, { pay: pay })); },
    buyNow: function (refusal, busy, btn) {
      busy(btn, true);
      post('/theme-actions/break-buy-now', pick.body).then(function (b) {
        if (b && b.href) { location.href = b.href; return; }
        refusal((b && b.error) || '');
        busy(btn, false);
      }, function () { busy(btn, false); });
    }
  };
  box.addEventListener('change', function (e) {
    var t = e.target;
    if (!t || !t.closest || !t.closest('[data-quantity-breaks]')) return;
    if (t.hasAttribute('data-qb-tier')) state.quantity = Number(t.value);
    else if (t.hasAttribute('data-qb-item')) {
      var i = Number(t.getAttribute('data-qb-item'));
      var from = pick && data.product.variants.filter(function (v) { return v.id === pick.picks[i]; })[0];
      var next = from ? qbWithOption(data.product, from, t.getAttribute('data-qb-option'), t.value) : null;
      if (next) state.chosen[i] = next.id;
    } else if (t.hasAttribute('data-qb-gift')) state.gifts[Number(t.getAttribute('data-qb-gift'))] = t.value;
    else if (t.hasAttribute('data-qb-addon')) {
      var at = state.ticked.indexOf(t.value);
      if (at === -1) state.ticked.push(t.value); else state.ticked.splice(at, 1);
    } else return;
    redraw();
  });
  box.addEventListener('wc:variant', function (e) { state.variantId = e.detail; redraw(); });
  redraw();
})();`
