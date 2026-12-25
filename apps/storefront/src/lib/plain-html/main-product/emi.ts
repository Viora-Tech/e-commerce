import { iconSvg } from '@commerce/blocks/plain-product'
import { formatMoney } from '@commerce/money'
import type { EmiOffersConfig } from '@commerce/plugin-emi/offer-for'
import { EMI_DRAW } from './emi-draw'
import { EMI_STYLES } from './emi-styles.generated'

/**
 * SOURCE OF TRUTH KEYWORDS: plain EMI offers, EMI cards in the plain buy box
 * WHAT:  The EMI & offers app under the plain buy box's price: the data the cards and sheet are
 *        drawn from (`PlainEmi`, from the app's config), each variant's cards (`emiCardsHtml`,
 *        the `underPrice` slot), their stylesheet (`EMI_CSS`, `component-emi.css` as the React
 *        page has it) and the island (`EMI_ISLAND`: opens the sheet on the banner or the card
 *        line, picks a plan, "Buy with EMI" checks out the picked variant or Quantity breaks tier
 *        with that way to pay through `box.wcEmi`).
 * WHY:   The EMI card is on every Waimers product; the box could not be drawn plain with it.
 * WHERE: `load.ts` builds the data (`plainEmiOf`), `render.ts` fills the slot and adds the
 *        island; Rust: `src/pages/render/main_product/emi.rs` writes the same cards.
 */

/** A provider the plain box draws: Velocity's parts and limits, or Cashfree (all null). */
export type PlainEmiCardProvider = {
  id: 'cashfree' | 'velocity'
  parts: number | null
  min: number | null
  max: number | null
  fee: boolean
}

/**
 * Snapmint: its least order (`min`), a checkout fee (`fee`: no plan is No Cost) and the
 * merchant's plans read from Snapmint (`terms`: months, down payment %, instalment %, least and
 * most rupees); null when they could not be read (the page then estimates, as React's does).
 */
export type PlainEmiSnapmint = {
  id: 'snapmint'
  min: number
  fee: boolean
  terms: [number, number, number, number, number][] | null
}

/**
 * Razorpay card EMI: its least order, the public key id and the merchant's banks read from
 * Razorpay's Methods API (code, least amount in paise, [months, yearly rate %] each).
 */
export type PlainEmiRazorpay = {
  id: 'razorpay'
  min: number
  key: string | null
  banks: [string, number, [number, number][]][]
}

export type PlainEmiProvider = PlainEmiCardProvider | PlainEmiSnapmint | PlainEmiRazorpay

export type PlainEmi = {
  /** The product's name, for the sheet's header. */
  t: string
  /** The app's lowest price for an offer. */
  min: number
  p: PlainEmiProvider[]
  d: {
    offersText: string | null
    securedBy: boolean
    showDownPayment: boolean
    laterAtPayment: boolean
    /** Razorpay tenures shown as No Cost EMI, and the card kinds shoppers can use. */
    noCostMonths: number[]
    credit: boolean
    debit: boolean
  }
}

/**
 * The config as the plain box's data, keys in one fixed order (Rust writes the same JSON), or
 * why the plain box cannot draw it: Razorpay without its banks shows Razorpay's own widget, and
 * Velocity on Sandbox keys shows to the store's staff only. Snapmint's plans and Razorpay's
 * banks come in `config` already (`withEmiPlans`, the same cached reads React's page makes).
 */
export function plainEmiOf(config: EmiOffersConfig, title: string): PlainEmi | string {
  const p: PlainEmiProvider[] = []
  for (const x of config.providers) {
    if (x.id === 'razorpay') {
      if (!x.banks) return 'main-product:emi-razorpay-widget'
      p.push({
        id: 'razorpay',
        min: x.minPaise ?? 0,
        key: x.razorpayKeyId,
        banks: x.banks.map((b) => [
          b.code,
          b.minAmountPaise,
          b.plans.map((q): [number, number] => [q.months, q.ratePct]),
        ]),
      })
    } else if (x.id === 'snapmint') {
      p.push({
        id: 'snapmint',
        min: x.minPaise ?? 0,
        fee: x.fee === true,
        terms: x.terms
          ? x.terms.map((t): [number, number, number, number, number] => [
              t.months,
              t.downPaymentPercent,
              t.instalmentPercent,
              t.minRupees,
              t.maxRupees,
            ])
          : null,
      })
    } else if (x.id === 'velocity') {
      if (x.staffOnly) return 'main-product:emi-staff'
      p.push({
        id: 'velocity',
        parts: x.parts,
        min: x.minPaise ?? null,
        max: x.maxPaise ?? null,
        fee: x.fee === true,
      })
    } else p.push({ id: 'cashfree', parts: null, min: null, max: null, fee: false })
  }
  const d = config.display
  return {
    t: title,
    min: config.minPricePaise,
    p,
    d: {
      offersText: d?.offersText ?? null,
      securedBy: d?.securedBy ?? true,
      showDownPayment: d?.showDownPayment ?? true,
      laterAtPayment: d?.laterAtPayment ?? false,
      noCostMonths: d?.noCostMonths ?? [],
      credit: d?.cardKinds.credit ?? true,
      debit: d?.cardKinds.debit ?? true,
    },
  }
}

/** The three icons the widget draws, as the React `<Icon>` writes them. */
const ICONS = {
  arrow16: iconSvg('arrow-right', 16),
  close18: iconSvg('close', 18),
  chevron16: iconSvg('chevron-down', 16),
}

/** `formatRupees`: whole rupees in Indian grouping. */
const rupees = (paise: number) => formatMoney(paise, 'INR', { whole: true })

type CardsDraw = (
  config: PlainEmi,
  price: number,
  icons: typeof ICONS,
  money: (paise: number) => string,
) => string

// The same source the island runs.
const cards = new Function(`${EMI_DRAW}\nreturn emCards`)() as CardsDraw

/** A variant's EMI widget under its price ('' below the minimum price or with no plan). */
export function emiCardsHtml(emi: PlainEmi, pricePaise: number): string {
  return cards(emi, pricePaise, ICONS, rupees)
}

/** The island's data, after the box. */
export function emiDataScript(emi: PlainEmi): string {
  return `<script type="application/json" data-emi-data>${JSON.stringify(emi).replace(/</g, '\\u003c')}</script>`
}

export const EMI_CSS = EMI_STYLES

/**
 * The sheet: opened by the banner or card line (`data-emi-open`) on the price shown; closed by
 * the close button, Escape or the dim backdrop, sliding out (`data-closing`) like React's.
 */
export const EMI_ISLAND = `(function () {
  var box = document.querySelector('[data-wc-product-box]');
  var dataEl = document.querySelector('[data-emi-data]');
  if (!box || !dataEl) return;
  var emi;
  try { emi = JSON.parse(dataEl.textContent || '{}'); } catch (e) { return; }
  ${EMI_DRAW}
  var I = ${JSON.stringify(ICONS)};
  var fmt = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 0 });
  function R(p) { return fmt.format(Math.round(p / 100)); }
  var open = null;
  function draw() {
    var panel = open.dialog.querySelector('.emi-sheet__panel');
    var old = panel.querySelectorAll('.emi-sheet__body, .emi-sheet__foot');
    for (var i = 0; i < old.length; i++) old[i].remove();
    panel.insertAdjacentHTML('beforeend', emSheet(open.offer, open.st, I, R));
  }
  function close(dialog) {
    if (!dialog.open || dialog.dataset.closing !== undefined) return;
    dialog.dataset.closing = '';
    var done = false;
    var finish = function () {
      if (done) return;
      done = true;
      delete dialog.dataset.closing;
      dialog.close();
    };
    dialog.addEventListener('animationend', function (e) { if (e.target === dialog) finish(); }, { once: true });
    setTimeout(finish, 260);
  }
  box.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-emi-open], [data-emi-close], [data-emi-buy], [data-emi-more]') : null;
    var dialog;
    if (!t) return;
    if (t.hasAttribute('data-emi-close')) { close(t.closest('dialog')); return; }
    // "Show N more banks": the section lists every bank (React's \`showAll\`).
    if (t.hasAttribute('data-emi-more') && open) {
      open.st.all[t.getAttribute('data-emi-more')] = true;
      var keep = [];
      open.dialog.querySelectorAll('details.emi-row').forEach(function (d) { keep.push(d.open); });
      draw();
      open.dialog.querySelectorAll('details.emi-row').forEach(function (d, i) { if (i < keep.length) d.open = Boolean(keep[i]); });
      return;
    }
    if (t.hasAttribute('data-emi-open')) {
      var root = t.closest('.emi-offers');
      dialog = root && root.querySelector('dialog.emi-sheet');
      var offer = root && emOffer(emi, Number(root.getAttribute('data-emi-amount')));
      if (!dialog || !offer) return;
      var blocked = box.wcEmi ? box.wcEmi.blocked() : null;
      open = { dialog: dialog, offer: offer, st: { pick: emDefaultPick(offer, emTabFor(offer, t.getAttribute('data-emi-open'))), canBuy: Boolean(box.wcEmi) && !blocked, blocked: blocked, busy: false, failed: false, all: {} } };
      draw();
      dialog.showModal();
      var focus = emTabFor(offer, t.getAttribute('data-emi-open'));
      if (t.getAttribute('data-emi-open') === 'card') {
        var at = dialog.querySelector('#wc-emi-' + focus);
        if (at) at.scrollIntoView({ block: 'start' });
      }
      return;
    }
    if (t.hasAttribute('data-emi-buy') && open && open.st.canBuy && !open.st.busy) {
      var chosen = emPicked(emTabs(open.offer), open.st.pick);
      var choice = emChoice(chosen && chosen.row.provider.id, open.offer.providers.map(function (p) { return p.id; }));
      if (!choice) return;
      open.st.busy = true;
      open.st.failed = false;
      draw();
      var href = '/checkout/start?pay=' + choice;
      box.wcEmi.buy(choice).then(function (b) {
        if (b && b.error) throw new Error(b.error);
        if (b && b.href) href = b.href;
        location.assign(href);
      }).catch(function () {
        open.st.busy = false;
        open.st.failed = true;
        draw();
      });
    }
  });
  // The dim backdrop (the dialog itself, outside its panel): slide out, before the box's own
  // dialog handler would close it at once.
  box.addEventListener('click', function (e) {
    if (e.target && e.target.tagName === 'DIALOG' && e.target.classList.contains('emi-sheet')) {
      e.stopPropagation();
      close(e.target);
    }
  }, true);
  box.addEventListener('change', function (e) {
    var t = e.target;
    if (!open || !t || !t.hasAttribute || !t.hasAttribute('data-emi-pick')) return;
    var v = t.getAttribute('data-emi-pick').split('|');
    open.st.pick = { key: v[0], months: Number(v[1]) };
    var keepOpen = [];
    open.dialog.querySelectorAll('details.emi-row').forEach(function (d) { keepOpen.push(d.open); });
    var top = open.dialog.querySelector('.emi-sheet__body').scrollTop;
    draw();
    open.dialog.querySelectorAll('details.emi-row').forEach(function (d, i) { d.open = Boolean(keepOpen[i]); });
    open.dialog.querySelector('.emi-sheet__body').scrollTop = top;
  });
  box.addEventListener('cancel', function (e) {
    if (e.target && e.target.classList && e.target.classList.contains('emi-sheet')) { e.preventDefault(); close(e.target); }
  }, true);
})();`
