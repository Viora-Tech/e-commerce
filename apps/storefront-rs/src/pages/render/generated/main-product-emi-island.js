(function () {
  var box = document.querySelector('[data-wc-product-box]');
  var dataEl = document.querySelector('[data-emi-data]');
  if (!box || !dataEl) return;
  var emi;
  try { emi = JSON.parse(dataEl.textContent || '{}'); } catch (e) { return; }
  function emEsc(v) {
  return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
}
var EM_LOGOS = { razorpay: '/emi-logos/razorpay-mark.svg', snapmint: '/emi-logos/snapmint-mark.png', cashfree: '/emi-logos/cashfree-mark.png', velocity: '/emi-logos/velocity-mark.svg' };
var EM_GATEWAYS = { razorpay: 'Razorpay', snapmint: 'Snapmint', velocity: 'Velocity', cashfree: 'Cashfree' };
var EM_PROVIDERS = { razorpay: 'Razorpay EMI', snapmint: 'Snapmint', velocity: 'Velocity', cashfree: 'Cashfree EMI' };
var EM_TENURES = [3, 6, 9, 12];
var EM_MARKS = { AMEX: 'AMEX.svg', HDFC: 'HDFC.png', ICIC: 'ICIC.png', SBIN: 'SBIN.png', UTIB: 'UTIB.png', KKBK: 'KKBK.png', INDB: 'INDB.png', BARB: 'BARB.png', FDRL: 'FDRL.png', CITI: 'CITI.svg' };
var EM_WORDS = ['AMEX', 'AUBL', 'BARB', 'CITI', 'CNRB', 'FDRL', 'HDFC', 'ICIC', 'IDFB', 'IDIB', 'INDB', 'IOBA', 'KARB', 'KKBK', 'MAHB', 'PSIB', 'PUNB', 'RATN', 'SBIN', 'SCBL', 'SIBL', 'UBIN', 'UCBA', 'UTIB', 'YESB'];
var EM_FEATURED = ['HDFC', 'ICIC', 'SBIN', 'UTIB'];
var EM_POPULAR = ['HDFC', 'ICIC', 'SBIN', 'UTIB', 'KKBK'];
var EM_BANKS = { HDFC: 'HDFC Bank', ICIC: 'ICICI Bank', UTIB: 'Axis Bank', SBIN: 'SBI', KKBK: 'Kotak Mahindra Bank', INDB: 'IndusInd Bank', RATN: 'RBL Bank', YESB: 'Yes Bank', BARB: 'Bank of Baroda', SCBL: 'Standard Chartered', CITI: 'Citibank', HSBC: 'HSBC', AMEX: 'American Express', IDFB: 'IDFC FIRST Bank', FDRL: 'Federal Bank', AUBL: 'AU Small Finance Bank', BKID: 'Bank of India', PUNB: 'Punjab National Bank', DBSS: 'DBS Bank', JAKA: 'J&K Bank', BAJAJ: 'Bajaj Finserv', ONECARD: 'OneCard', CNRB: 'Canara Bank', IDIB: 'Indian Bank', IOBA: 'Indian Overseas Bank', KARB: 'Karnataka Bank', MAHB: 'Bank of Maharashtra', PSIB: 'Punjab & Sind Bank', SIBL: 'South Indian Bank', UBIN: 'Union Bank of India', UCBA: 'UCO Bank' };
function emBase(code) { return code.replace(/_DC$/i, '').toUpperCase(); }
function emBankLogo(code) {
  var b = emBase(code);
  if (Object.prototype.hasOwnProperty.call(EM_MARKS, b)) return { src: '/emi-logos/marks/' + EM_MARKS[b], wide: false };
  if (EM_WORDS.indexOf(b) >= 0) return { src: '/emi-logos/banks/' + b + '.svg', wide: true };
  return null;
}
function emBankName(code) { var b = emBase(code); return Object.prototype.hasOwnProperty.call(EM_BANKS, b) ? EM_BANKS[b] : code; }
function emTier(code) { var b = emBase(code), i = EM_POPULAR.indexOf(b); return i >= 0 ? i : b === 'AMEX' ? 1000 : 100; }
function emCmpBanks(a, b) { return emTier(a) - emTier(b) || emBankName(a).localeCompare(emBankName(b), 'en'); }
function emMin(list) { return Math.min.apply(null, list.map(function (x) { return x.monthlyPaise; })); }
function emRupee(p) { return Math.round(p / 100) * 100; }
function emSnapPlans(price, terms) {
  if (!isFinite(price) || price <= 0) return [];
  var rupees = price / 100, by = {}, order = [];
  terms.forEach(function (t) {
    if (rupees < t[3] || rupees > t[4]) return;
    var monthly = emRupee((price * t[2]) / 100);
    if (monthly <= 0) return;
    var total = t[1] + t[2] * t[0];
    var noCost = total <= 100 + 0.01;
    var extra = noCost ? null : emRupee((price * (total - 100)) / 100);
    if (order.indexOf(t[0]) < 0) order.push(t[0]);
    by[t[0]] = { months: t[0], monthlyPaise: monthly, downPaymentPaise: t[1] > 0 ? emRupee((price * t[1]) / 100) : null, noCost: noCost, extraPaise: extra && extra > 0 ? extra : null };
  });
  return order.sort(function (a, b) { return a - b; }).map(function (m) { return by[m]; });
}
function emRzMonthly(price, rate, months) {
  if (rate <= 0) return Math.ceil(price / months);
  var r = rate / 1200, grow = Math.pow(1 + r, months);
  return Math.round((price * r * grow) / (grow - 1));
}
function emRzBanks(price, banks) {
  return banks.filter(function (b) { return price >= b[1]; }).map(function (b) {
    var plans = b[2].map(function (q) {
      var monthly = emRzMonthly(price, q[1], q[0]);
      return { months: q[0], monthlyPaise: monthly, downPaymentPaise: null, noCost: q[1] === 0, extraPaise: q[1] === 0 ? null : Math.max(0, monthly * q[0] - price), ratePct: q[1] };
    });
    return { code: b[0], debit: /_DC$/.test(b[0].toUpperCase()), monthlyPaise: emMin(plans), plans: plans };
  });
}
function emNoCost(plan, price) {
  var o = {};
  for (var k in plan) o[k] = plan[k];
  o.monthlyPaise = Math.ceil(price / plan.months);
  o.noCost = true;
  o.extraPaise = null;
  return o;
}
function emShownBanks(banks, price, d) {
  return banks.filter(function (b) { return b.debit ? d.debit : d.credit; }).map(function (b) {
    var plans = b.plans.map(function (q) { return d.noCostMonths.indexOf(q.months) >= 0 ? emNoCost(q, price) : q; });
    return { code: b.code, debit: b.debit, plans: plans, monthlyPaise: emMin(plans) };
  });
}
function emBest(banks) {
  var best = {}, order = [];
  banks.forEach(function (b) { b.plans.forEach(function (q) {
    var kept = best[q.months];
    if (!kept) order.push(q.months);
    if (!kept || q.monthlyPaise < kept.monthlyPaise) best[q.months] = q;
  }); });
  return order.sort(function (a, b) { return a - b; }).map(function (m) { return best[m]; });
}
function emPlan(price, p, d) {
  if (p.min && price < p.min) return null;
  if (p.id === 'velocity') {
    if (p.max !== null && price > p.max) return null;
    var part = Math.ceil(price / p.parts / 100) * 100;
    var v = [{ months: p.parts, monthlyPaise: part, downPaymentPaise: null, noCost: !p.fee, extraPaise: null }];
    return { id: 'velocity', monthlyPaise: part, estimate: false, plans: v, razorpayKeyId: null };
  }
  if (p.id === 'razorpay' && p.banks) {
    var banks = emShownBanks(emRzBanks(price, p.banks), price, d);
    var best = emBest(banks);
    if (best.length === 0) return null;
    return { id: 'razorpay', monthlyPaise: emMin(best), estimate: false, plans: best, razorpayKeyId: p.key, banks: banks };
  }
  var own = p.id === 'snapmint' && p.terms;
  var months = p.id === 'razorpay' ? d.noCostMonths : [];
  var plans = (own ? emSnapPlans(price, p.terms) : (p.id === 'snapmint' ? [3, 6] : EM_TENURES).map(function (m) { return { months: m, monthlyPaise: Math.ceil(price / m), downPaymentPaise: null, noCost: null, extraPaise: null }; }))
    .map(function (q) { return months.indexOf(q.months) >= 0 ? emNoCost(q, price) : q; })
    .map(function (q) { if (p.id !== 'snapmint' || !p.fee || !q.noCost) return q; var o = {}; for (var k in q) o[k] = q[k]; o.noCost = false; return o; });
  if (plans.length === 0) return null;
  return { id: p.id, monthlyPaise: emMin(plans), estimate: !own, plans: plans, razorpayKeyId: p.id === 'razorpay' ? p.key : null };
}
function emOffer(config, price) {
  if (!config || price <= 0 || price < config.min) return null;
  var providers = config.p.map(function (p) { return emPlan(price, p, config.d); }).filter(function (o) { return o !== null; });
  var monthly = providers.filter(function (o) { return o.id !== 'velocity'; });
  var best = null;
  (monthly.length > 0 ? monthly : providers).forEach(function (o) {
    if (!best || o.monthlyPaise < best.monthlyPaise || (o.monthlyPaise === best.monthlyPaise && best.estimate && !o.estimate)) best = o;
  });
  if (!best) return null;
  return { amountPaise: price, monthlyPaise: best.monthlyPaise, cheapest: best.id, providers: providers, display: config.d };
}
function emLead(list) {
  var monthly = emMin(list);
  var plan = null;
  list.forEach(function (p) {
    var all = p.plans.slice();
    (p.banks || []).forEach(function (b) { all = all.concat(b.plans); });
    all.forEach(function (x) { if (!plan && x.monthlyPaise === monthly) plan = x; });
  });
  return { monthlyPaise: monthly, months: plan ? plan.months : null, downPaymentPaise: plan ? plan.downPaymentPaise : null, zeroCost: Boolean(plan && plan.noCost === true) };
}
function emCardsOf(offer) {
  var card = offer.providers.filter(function (p) { return p.id !== 'snapmint' && p.id !== 'velocity'; });
  var snapmint = offer.providers.filter(function (p) { return p.id === 'snapmint'; })[0];
  var velocity = offer.providers.filter(function (p) { return p.id === 'velocity'; })[0];
  var c = null;
  if (card.length > 0) {
    c = emLead(card);
    c.noCost = card.some(function (p) { return p.plans.some(function (x) { return x.noCost === true; }); });
  }
  return { card: c, cardless: snapmint ? emLead([snapmint]) : null, parts: velocity ? emLead([velocity]) : null };
}
function emTiles(offer) {
  var rz = offer.providers.filter(function (p) { return p.id === 'razorpay'; })[0];
  if (!rz || !rz.banks) return { codes: EM_FEATURED.slice(), more: null };
  var codes = [];
  rz.banks.forEach(function (b) { var c = emBase(b.code); if (codes.indexOf(c) < 0) codes.push(c); });
  codes.sort(emCmpBanks);
  var marked = codes.filter(function (c) { var l = emBankLogo(c); return Boolean(l) && l.wide === false; });
  var shown = EM_FEATURED.filter(function (c) { return codes.indexOf(c) >= 0; }).concat(marked.filter(function (c) { return EM_FEATURED.indexOf(c) < 0; })).slice(0, 4);
  var more = codes.length - shown.length;
  return { codes: shown, more: more > 0 ? more : null };
}
function emInitials(name) {
  return name.split(/\s+/).filter(function (w) { return /^[A-Za-z]/.test(w) && !/^(bank|of|the|and|&)$/i.test(w); }).slice(0, 2).map(function (w) { return w[0].toUpperCase(); }).join('');
}
function emLogo(src, name, size, wide) {
  return '<span class="emi-logo emi-logo--' + size + (wide ? ' emi-logo--wide' : '') + '" aria-hidden="true">' + (src ? '<img src="' + emEsc(src) + '" alt="" loading="lazy" decoding="async"/>' : '<span class="emi-logo__name">' + emEsc(emInitials(name)) + '</span>') + '</span>';
}
function emBankMarks(codes) {
  return codes.map(function (c) { var l = emBankLogo(c); return emLogo(l ? l.src : null, emBankName(c), 'xs'); }).join('');
}
function emMark(text, tag) {
  var size = text.length > 2 ? 34 : 42, h = '';
  h += '<svg class="emi-mark" viewBox="0 0 100 80" aria-hidden="true" focusable="false"><defs><linearGradient id="wc-emi-face" x1="0" y1="0" x2="0" y2="1"><stop class="emi-mark__light"></stop><stop class="emi-mark__mid" offset="1"></stop></linearGradient></defs>';
  h += '<ellipse class="emi-mark__base" cx="50" cy="68" rx="44" ry="10"></ellipse><ellipse class="emi-mark__rim" cx="50" cy="63" rx="44" ry="10"></ellipse><ellipse class="emi-mark__top" cx="50" cy="62" rx="36" ry="7"></ellipse>';
  h += '<g class="emi-mark__text" text-anchor="middle" transform="rotate(-6 50 40)">';
  [4, 3, 2, 1].forEach(function (d) { h += '<text class="emi-mark__depth" x="' + (50 + d) + '" y="' + (48 + d) + '" font-size="' + size + '">' + emEsc(text) + '</text>'; });
  h += '<text x="50" y="48" font-size="' + size + '" fill="url(#wc-emi-face)" stroke="#ffffff" stroke-width="0.8">' + emEsc(text) + '</text></g>';
  if (tag) h += '<g class="emi-mark__text" text-anchor="middle" transform="rotate(-6 68 62)"><rect class="emi-mark__tag" x="48" y="53" width="40" height="18" rx="5"></rect><text class="emi-mark__tag-text" x="68" y="66.5" font-size="12.5">' + emEsc(tag) + '</text></g>';
  return h + '</svg>';
}
// The app's Offers card and tab (`emi-deals-view.ts`): the rows for one price.
function emPct(bp) { var pct = bp / 100; return Number.isInteger(pct) ? String(pct) : pct.toFixed(2).replace(/0+$/, ''); }
function emHalfUp(n) { return Math.sign(n) * Math.round(Math.abs(n)) || 0; }
function emUpiPrice(price, d) {
  var off = d.type === 'fixed' ? d.value : d.value < 0 ? emHalfUp((price * d.value) / 10000 / 100) * 100 : emHalfUp((price * d.value) / 10000);
  return Math.max(0, price + off);
}
function emWholeUnit(m) { return Math.sign(m) * Math.round(Math.abs(m) / 100) * 100; }
function emDealSaving(d, price) {
  if (d.method === 'free_shipping' || price <= 0) return null;
  if (d.minSubtotalPaise !== null && price < d.minSubtotalPaise) return null;
  if (d.minQuantity !== null && d.minQuantity > 1) return null;
  var off = d.method === 'percent' ? emWholeUnit((price * d.value) / 10000) : d.value;
  var saving = Math.max(0, Math.min(off, price));
  return saving > 0 ? saving : null;
}
function emDeals(deals, price, R) {
  if (!deals) return [];
  var items = [];
  var u = deals.upi;
  if (u && u.value < 0) {
    var saving = price - emUpiPrice(price, u);
    items.push({ key: 'upi', kind: 'upi', title: u.type === 'percent' ? emPct(-u.value) + '% off with UPI' : R(-u.value) + ' off with UPI', detail: saving > 0 ? 'Pay by UPI at checkout and you pay ' + R(price - saving) + '.' : null, savingPaise: saving > 0 ? saving : null, code: null });
  }
  deals.bankOffers.forEach(function (o, i) { items.push({ key: 'bank:' + i, kind: 'bank', title: o.title, detail: o.detail || null, savingPaise: null, code: null }); });
  deals.discounts.forEach(function (d, i) {
    var what = d.method === 'free_shipping' ? 'Free shipping' : d.method === 'percent' ? emPct(d.value) + '% off' : R(d.value) + ' off';
    var cond = d.minQuantity !== null && d.minQuantity > 1 ? 'When you buy ' + d.minQuantity + ' or more' : d.minSubtotalPaise !== null && d.minSubtotalPaise > 0 ? 'On orders above ' + R(d.minSubtotalPaise) : null;
    items.push({ key: d.code ? 'code:' + d.code : 'auto:' + i, kind: d.code ? 'code' : 'automatic', title: what, detail: [d.code ? 'with code ' + d.code : 'Applied at checkout, no code needed', cond].filter(Boolean).join(' \u00b7 '), savingPaise: emDealSaving(d, price), code: d.code });
  });
  var s = deals.shipping;
  if (s) {
    var ship = function (title, detail) { items.push({ key: 'shipping', kind: 'shipping', title: title, detail: detail, savingPaise: null, code: null }); };
    if (!s.charged) ship('Free shipping on every order', null);
    else if (s.freeAbovePaise !== null) {
      if (price >= s.freeAbovePaise) ship('Free shipping on this item', null);
      else ship('Add ' + R(s.freeAbovePaise - price) + ' more for free shipping', 'Free shipping on orders above ' + R(s.freeAbovePaise));
    }
  }
  return items;
}
var EM_DEAL_GROUPS = { payment: 'Payment offers', discounts: 'Discounts', shipping: 'Shipping' };
function emDealsList(items, I, R) {
  var groupOf = function (k) { return k === 'upi' || k === 'bank' ? 'payment' : k === 'code' || k === 'automatic' ? 'discounts' : 'shipping'; };
  var h = '<p class="emi-sheet__lead">Offers for this product. Discounts apply at checkout.</p>';
  ['payment', 'discounts', 'shipping'].forEach(function (g) {
    var rows = items.filter(function (i) { return groupOf(i.kind) === g; });
    if (rows.length === 0) return;
    h += '<section class="emi-deals" aria-label="' + EM_DEAL_GROUPS[g] + '"><h3 class="emi-deals__title">' + EM_DEAL_GROUPS[g] + '</h3><ul class="emi-deals__list">';
    rows.forEach(function (it) {
      var mark = it.kind === 'upi' ? 'UPI' : it.kind === 'code' ? '#' : it.kind === 'automatic' ? '%' : it.kind === 'bank' ? I.payment16 : I.shipping16;
      h += '<li class="emi-deal emi-deal--' + it.kind + '"><div class="emi-deal__main"><span class="emi-deal__mark" aria-hidden="true">' + mark + '</span><span class="emi-deal__text"><span class="emi-deal__title">' + emEsc(it.title) + '</span>';
      if (it.detail) h += '<span class="emi-deal__detail">' + emEsc(it.detail) + '</span>';
      h += '</span>';
      if (it.savingPaise) h += '<span class="emi-badge emi-badge--good">' + emEsc('Save ' + R(it.savingPaise)) + '</span>';
      h += '</div>';
      if (it.code) h += '<div class="emi-deal__code-row"><span class="emi-deal__code">' + emEsc(it.code) + '</span><button type="button" class="emi-deal__copy" aria-label="' + emEsc('Copy code ' + it.code) + '" data-emi-copy="' + emEsc(it.code) + '"><span aria-live="polite">Copy code</span></button></div>';
      h += '</li>';
    });
    h += '</ul></section>';
  });
  return h;
}
function emCards(config, price, I, R) {
  var offer = emOffer(config, price);
  if (!offer || offer.providers.length === 0) return '';
  var cards = emCardsOf(offer);
  var tiles = emTiles(offer);
  var display = offer.display;
  var razorpay = offer.providers.some(function (p) { return p.id === 'razorpay'; });
  var upi = cards.cardless;
  var parts = upi ? null : cards.parts;
  var lead = upi || parts || cards.card;
  var partsText = parts && parts.months != null ? {
    tab: 'Pay later',
    label: 'Pay in ' + parts.months + ' of ' + R(parts.monthlyPaise) + ' with Velocity. View plans',
    from: 'Pay in ' + parts.months + ' of',
    sub: ['with Velocity', parts.zeroCost ? 'No cost' : null].filter(Boolean).join(' \u00b7 ')
  } : null;
  var kind = upi ? 'EMI on UPI' : cards.card && cards.card.noCost ? 'No Cost EMI' : 'EMI on cards';
  var tab = upi ? 'Recommended' : partsText ? partsText.tab : cards.card && cards.card.zeroCost ? 'No Cost EMI' : 'Easy EMI';
  var label = partsText ? partsText.label : lead ? kind + ', from ' + R(lead.monthlyPaise) + ' a month. View plans' : '';
  var payNow = upi && upi.downPaymentPaise && display.showDownPayment !== false ? 'Pay ' + R(upi.downPaymentPaise) + ' now' : null;
  var h = '<div class="emi-offers emi-offers--cards" data-emi-amount="' + price + '"><div class="emi-widget">';
  if (lead) {
    h += '<button type="button" class="emi-banner' + (upi ? ' emi-banner--upi' : '') + '" aria-haspopup="dialog" aria-label="' + emEsc(label) + '" data-emi-open="' + (upi ? 'cardless' : parts ? 'parts' : 'card') + '">';
    h += '<span class="emi-banner__tab">' + emEsc(tab) + '</span>';
    h += parts && parts.months != null ? emMark(parts.months + 'x') : lead.zeroCost ? emMark('0%', 'EMI') : emMark('EMI');
    h += '<span class="emi-banner__text"><span class="emi-banner__from">' + emEsc(partsText ? partsText.from : 'From') + '</span>';
    h += '<span class="emi-banner__amount"><strong>' + emEsc(R(lead.monthlyPaise)) + (partsText ? '' : '/month') + '</strong> ';
    if (lead.months && !partsText) h += '<span class="emi-banner__months">(' + lead.months + ' months)</span>';
    h += '</span><span class="emi-banner__sub">';
    if (upi) h += emLogo(EM_LOGOS.snapmint, 'Snapmint', 'xs') + '<span>' + emEsc([payNow, 'No credit card'].filter(Boolean).join(' \u00b7 ')) + '</span>';
    else if (partsText) h += emLogo(EM_LOGOS.velocity, 'Velocity', 'xs') + '<span>' + emEsc(partsText.sub) + '</span>';
    else if (razorpay) h += '<span>Credit cards</span><span class="emi-banner__banks">' + emBankMarks(tiles.codes.slice(0, 4)) + '</span>';
    else h += emLogo(EM_LOGOS.cashfree, 'Cashfree', 'xs') + '<span>Credit and debit cards</span>';
    h += '</span></span><span class="emi-banner__cta"><span>' + (upi ? 'Buy on EMI with Snapmint' : partsText ? 'Buy with Velocity' : 'View EMI plans') + '</span>' + I.arrow16 + '</span></button>';
  }
  if ((upi || parts) && cards.card) {
    var m = R(cards.card.monthlyPaise);
    h += '<button type="button" class="emi-card-line" aria-haspopup="dialog" aria-label="' + emEsc('Card EMI from ' + m + ' a month. View plans') + '" data-emi-open="card">';
    h += '<span class="emi-card-line__body"><span class="emi-card-line__text">Card EMI from <strong>' + emEsc(m) + '/month</strong></span>';
    if (cards.card.noCost) h += '<span class="emi-badge emi-badge--good">No cost</span>';
    if (razorpay) h += '<span class="emi-card__logos">' + emBankMarks(tiles.codes) + (tiles.more ? '<span class="emi-card__more">+' + tiles.more + '</span>' : '') + '</span>';
    h += '</span><span class="emi-card-line__key">View plans</span></button>';
  }
  var deals = emDeals(config.deals, price, R);
  if (deals.length > 0) {
    var best = deals.map(function (d) { return d.savingPaise; }).filter(function (v) { return v !== null && v > 0; });
    var count = deals.length === 1 ? '1 offer' : deals.length + ' offers';
    var save = best.length > 0 ? 'save up to ' + R(Math.max.apply(null, best)) : null;
    h += '<button type="button" class="emi-deals-line" aria-haspopup="dialog" aria-label="' + emEsc(save ? count + ', ' + save + '. View offers' : count + '. View offers') + '" data-emi-open="offers"><span class="emi-deals-line__mark" aria-hidden="true">%</span><span class="emi-deals-line__text"><strong>' + count + '</strong>';
    if (save) h += '<span aria-hidden="true"> · </span><span class="emi-deals-line__save">' + emEsc(save) + '</span>';
    h += '</span><span class="emi-banner__go">View offers' + I.arrow14 + '</span></button>';
  }
  if (display && display.offersText) h += '<p class="emi-offers-line"><span class="emi-offers-line__icon" aria-hidden="true">%</span><span>' + emEsc(display.offersText) + '</span></p>';
  if (display.securedBy !== false && razorpay) h += '<p class="emi-secured">Secured by<img src="' + EM_LOGOS.razorpay + '" alt="" class="emi-secured__mark"/><strong>Razorpay</strong><span aria-hidden="true">\u00b7</span><span>Your bank sets the final plan at payment</span></p>';
  var sheetTitle = deals.length > 0 ? 'EMI &amp; offers' : 'EMI options';
  h += '</div><dialog class="emi-sheet" aria-label="' + sheetTitle + '"><div class="emi-sheet__panel"><div class="emi-sheet__head"><div class="emi-sheet__titles"><h2 class="emi-sheet__title">' + sheetTitle + '</h2>';
  h += '<p class="emi-sheet__subtitle">' + emEsc(config.t ? config.t + ' \u00b7 ' + R(price) : R(price)) + '</p></div>';
  h += '<button type="button" class="emi-sheet__close" aria-label="Close" data-emi-close>' + I.close18 + '</button></div></div></dialog></div>';
  return h;
}
var EM_ORDER = ['cardless', 'parts', 'credit', 'debit'];
function emRowsIn(tab, p) {
  if (p.id === 'snapmint') return tab === 'cardless' ? [{ key: p.id, provider: p, bank: null, plans: p.plans, monthlyPaise: p.monthlyPaise }] : [];
  if (p.id === 'velocity') return tab === 'parts' ? [{ key: p.id, provider: p, bank: null, plans: p.plans, monthlyPaise: p.monthlyPaise }] : [];
  if (tab === 'cardless' || tab === 'parts') return [];
  if (p.id === 'razorpay' && p.banks && p.banks.length > 0) {
    return p.banks.filter(function (b) { return b.debit === (tab === 'debit'); })
      .sort(function (a, b) { return emCmpBanks(a.code, b.code); })
      .map(function (b) { return { key: p.id + ':' + b.code, provider: p, bank: b, plans: b.plans, monthlyPaise: b.monthlyPaise }; });
  }
  return tab === 'credit' ? [{ key: p.id, provider: p, bank: null, plans: p.plans, monthlyPaise: p.monthlyPaise }] : [];
}
function emTabs(offer) {
  return EM_ORDER.map(function (id) {
    var rows = [];
    offer.providers.forEach(function (p) { rows = rows.concat(emRowsIn(id, p)); });
    return { id: id, rows: rows };
  }).filter(function (t) { return t.rows.length > 0; });
}
function emTabFor(offer, kind) {
  var tabs = emTabs(offer).map(function (t) { return t.id; });
  var cheapest = offer.cheapest === 'snapmint' ? ['cardless'] : offer.cheapest === 'velocity' ? ['parts'] : ['credit', 'debit'];
  var want = kind === 'cardless' ? ['cardless'] : kind === 'parts' ? ['parts'] : kind === 'card' ? ['credit', 'debit'] : cheapest;
  for (var i = 0; i < want.length; i++) if (tabs.indexOf(want[i]) >= 0) return want[i];
  return tabs[0] || 'credit';
}
function emDefaultMonths(row) {
  if (row.provider.id === 'snapmint' && row.plans.length > 0) {
    return row.plans.reduce(function (a, b) { return b.monthlyPaise < a.monthlyPaise ? b : a; }).months;
  }
  var free = row.plans.filter(function (p) { return p.noCost === true; });
  if (free.length > 0) return Math.max.apply(null, free.map(function (p) { return p.months; }));
  return row.plans[0] ? row.plans[0].months : 0;
}
function emDefaultPick(offer, focus) {
  var all = emTabs(offer);
  var tab = all.filter(function (t) { return t.id === focus; })[0] || all[0];
  var row = tab && tab.rows[0];
  return row ? { key: row.key, months: emDefaultMonths(row) } : null;
}
function emPicked(tabs, pick) {
  var row = null, plan = null;
  tabs.forEach(function (t) { t.rows.forEach(function (r) { if (!row && pick && r.key === pick.key) row = r; }); });
  if (row) row.plans.forEach(function (p) { if (!plan && p.months === pick.months) plan = p; });
  return row && plan ? { row: row, plan: plan } : null;
}
function emWhole(p) { return Math.round(p / 100) * 100; }
function emTotal(plan, price) {
  if (plan.noCost === true) return emWhole(price);
  if (plan.extraPaise) return emWhole(price + plan.extraPaise);
  return emWhole(plan.downPaymentPaise || 0) + emWhole(plan.monthlyPaise) * plan.months;
}
function emInterest(plan, estimate) {
  if (estimate && plan.noCost !== true) return null;
  if (plan.noCost === true) return 0;
  if (plan.ratePct != null) return plan.extraPaise == null ? 0 : plan.extraPaise;
  return plan.extraPaise;
}
function emSubline(row, R) {
  var plan = row.plans[0];
  if (row.provider.id === 'velocity' && plan) {
    var parts = plan.months + ' parts of ' + R(plan.monthlyPaise);
    return plan.noCost === true ? parts + ' · No cost' : parts;
  }
  var from = 'from ' + R(row.monthlyPaise) + '/month';
  var lowest = null;
  row.plans.forEach(function (b) { if (lowest === null || b.monthlyPaise < lowest.monthlyPaise) lowest = b; });
  if (lowest && lowest.noCost === true) return from + ' · No cost';
  var rates = row.plans.map(function (p) { return p.ratePct; }).filter(function (r) { return r != null && r > 0; });
  if (rates.length === 0) return from;
  var low = Math.min.apply(null, rates);
  return from + ' · ' + (low % 1 === 0 ? String(low) : low.toFixed(1)) + '% a year';
}
function emRowName(row) { return row.bank ? emBankName(row.bank.code) : EM_PROVIDERS[row.provider.id]; }
var EM_SECTIONS = { cardless: 'EMI on UPI', credit: 'Credit card EMI', debit: 'Debit card EMI', parts: 'Pay in parts' };
function emRow(row, price, open, group, pick, showDown, I, R) {
  var id = row.provider.id, name = emRowName(row), gw = EM_GATEWAYS[id];
  var logo = row.bank ? emBankLogo(row.bank.code) : { src: EM_LOGOS[id], wide: false };
  var parts = id === 'velocity', estimate = row.provider.estimate;
  var down = null;
  row.plans.forEach(function (p) { if (down === null && p.downPaymentPaise) down = p.downPaymentPaise; });
  var payNow = showDown && !estimate && down ? 'Pay ' + R(down) + ' now, rest monthly' : null;
  var h = '<details class="emi-row" name="' + group + '"' + (open ? ' open=""' : '') + '><summary class="emi-row__head">' + emLogo(logo ? logo.src : null, name, 'md', logo && logo.wide);
  h += '<span class="emi-row__titles"><span class="emi-row__name">' + emEsc(name) + '</span><span class="emi-row__sub">' + emEsc(emSubline(row, R)) + '</span>';
  if (payNow) h += '<span class="emi-row__sub">' + emEsc(payNow) + '</span>';
  h += '</span><span class="emi-gateway"><img src="' + EM_LOGOS[id] + '" alt="" class="emi-gateway__mark"/>via ' + gw + '</span>' + I.chevron16 + '</summary>';
  h += '<div class="emi-table" role="radiogroup" aria-label="' + emEsc(name + ', via ' + gw) + '"><div class="emi-table__head" aria-hidden="true"><span>' + (parts ? 'Plan' : 'Months') + '</span><span>' + (parts ? 'Each part' : 'Monthly') + '</span><span>Interest</span><span>Total</span></div>';
  row.plans.forEach(function (plan) {
    var picked = pick && pick.key === row.key && pick.months === plan.months;
    var interest = emInterest(plan, estimate);
    var total = estimate && plan.noCost !== true ? null : emTotal(plan, price);
    h += '<label class="emi-table__row' + (picked ? ' is-picked' : '') + '"><span class="emi-table__tenure"><input type="radio" name="wc-emi-plan"' + (picked ? ' checked=""' : '') + ' data-emi-pick="' + emEsc(row.key) + '|' + plan.months + '"/>' + (parts ? 'Pay in ' + plan.months : plan.months + ' months') + '</span>';
    h += '<span class="emi-table__monthly">' + emEsc(R(plan.monthlyPaise)) + '<span class="emi-table__per">' + (parts ? '/part' : '/mo') + '</span></span>';
    h += '<span class="emi-table__interest" data-label="Interest">' + (interest === 0 ? '<span class="emi-badge emi-badge--good">No cost</span>' : interest === null ? '–' : '+' + emEsc(R(interest))) + '</span>';
    h += '<span class="emi-table__total">' + (total === null ? '–' : emEsc(R(total))) + '</span></label>';
  });
  if (estimate) h += '<p class="emi-table__note">Worked out from the price. The lender sets the real amount.</p>';
  if (id === 'snapmint' && !estimate) h += '<p class="emi-table__note">Snapmint checks if you can use it in about 30 seconds. No paperwork.</p>';
  if (parts) h += '<p class="emi-table__note">Velocity decides if you can use it, and you finish on its page.</p>';
  return h + '</div></details>';
}
function emJoin(names) { return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]; }
function emSheet(offer, st, I, R) {
  var sections = emTabs(offer);
  var items = st.deals || [];
  if (sections.length === 0 && items.length === 0) return '';
  // The Plans and Offers tabs (`EmiSheet`) when both have something.
  var tabs = (sections.length > 0 ? ['plans'] : []).concat(items.length > 0 ? ['offers'] : []);
  var tabId = sections.length === 0 ? 'offers' : st.tab || 'plans';
  var head = '';
  if (tabs.length > 1) {
    head = '<div class="emi-tabs" role="tablist">';
    tabs.forEach(function (id) { head += '<button type="button" role="tab" aria-selected="' + (id === tabId) + '" aria-controls="wc-emi-panel" class="emi-tabs__tab" data-emi-tab="' + id + '">' + (id === 'plans' ? 'EMI plans' : 'Offers') + (id === 'offers' ? '<span class="emi-tabs__count">' + items.length + '</span>' : '') + '</button>'; });
    head += '</div>';
  }
  var panelRole = tabs.length > 1 ? ' role="tabpanel"' : '';
  if (tabId === 'offers') {
    return head + '<div id="wc-emi-panel" class="emi-sheet__body"' + panelRole + '>' + emDealsList(items, I, R) + '<p class="emi-sheet__note">Offers can change. The final price shows at checkout.</p></div>';
  }
  var display = offer.display || {};
  var showDown = display.showDownPayment !== false;
  var chosen = emPicked(sections, st.pick);
  var buyShown = st.canBuy || st.blocked != null;
  var razorpay = offer.providers.some(function (p) { return p.id === 'razorpay'; });
  var isCard = function (id) { return id === 'credit' || id === 'debit'; };
  var hasCard = sections.some(function (s) { return isCard(s.id); });
  var cardFree = sections.some(function (s) { return isCard(s.id) && s.rows.some(function (r) { return r.plans.some(function (p) { return p.noCost === true; }); }); });
  var names = [];
  offer.providers.forEach(function (p) { if (names.indexOf(EM_GATEWAYS[p.id]) < 0) names.push(EM_GATEWAYS[p.id]); });
  var fine = [
    hasCard ? (cardFree ? 'No Cost EMI: the interest comes off as an instant discount. Your bank may charge GST on the interest and a processing fee.' : 'Your bank may charge GST on the interest and a processing fee.') : null,
    names.length > 1
      ? 'Plans come from your connected gateways: ' + emJoin(names) + '. The chip on each bank shows which one; the same bank can appear once per gateway. Your bank or lender sets the final plan at payment.'
      : 'Plans come from ' + emJoin(names) + '. Your bank or lender sets the final plan at payment.'
  ].filter(Boolean);
  var h = head + '<div id="wc-emi-panel" class="emi-sheet__body"' + panelRole + '>';
  sections.forEach(function (section, i) {
    var intro = section.id === 'cardless' ? 'Pay the first part now by UPI, the rest each month by UPI AutoPay. Approval in about 30 seconds with your PAN.' : section.id === 'parts' ? 'Split the price into equal parts with Velocity. Velocity checks if you can use it.' : section.id === 'debit' ? 'For pre-approved debit cards.' : null;
    h += '<section id="wc-emi-' + section.id + '" class="emi-section" aria-label="' + EM_SECTIONS[section.id] + '"><div class="emi-section__head"><h3 class="emi-section__title">' + EM_SECTIONS[section.id];
    if (section.id === 'cardless') h += '<span class="emi-badge emi-badge--later">No credit card needed</span>';
    h += '</h3>';
    if (intro) h += '<p class="emi-section__intro">' + intro + '</p>';
    h += '</div>';
    var all = st.all && st.all[section.id];
    var rows = all ? section.rows : section.rows.slice(0, 4);
    rows.forEach(function (row, n) { h += emRow(row, offer.amountPaise, i < 2 && n === 0, 'wc-emi-' + section.id + '-rows', st.pick, showDown, I, R); });
    // Razorpay alone without its banks: Razorpay's own widget (`EmiRazorpayWidget`) takes the
    // rows' place once its script draws (the island).
    var only = section.rows.length === 1 ? section.rows[0].provider : null;
    if (only && only.id === 'razorpay' && !only.banks && only.razorpayKeyId) h += '<div class="emi-offers__widget" data-emi-widget="' + emEsc(only.razorpayKeyId) + '"></div>';
    var hidden = section.rows.length - rows.length;
    if (hidden > 0) h += '<button type="button" class="emi-sheet__more" data-emi-more="' + section.id + '">Show ' + hidden + ' more banks</button>';
    h += '</section>';
  });
  if (razorpay && display.laterAtPayment) h += '<section class="emi-section" aria-label="Pay later"><h3 class="emi-section__title">Pay later</h3><p class="emi-later"><span>More EMI on UPI and pay later options show at payment.</span><span class="emi-gateway"><img src="' + EM_LOGOS.razorpay + '" alt="" class="emi-gateway__mark"/>via Razorpay</span></p></section>';
  fine.forEach(function (line) { h += '<p class="emi-sheet__note">' + emEsc(line) + '</p>'; });
  h += '</div><div class="emi-sheet__foot">';
  if (chosen && buyShown) {
    var cid = chosen.row.provider.id, partsPick = cid === 'velocity', name = emRowName(chosen.row);
    var down = showDown ? chosen.plan.downPaymentPaise : null;
    h += '<div class="emi-pick"><span class="emi-pick__name">' + emEsc(partsPick ? name + ' · Pay in ' + chosen.plan.months : name + ' · ' + chosen.plan.months + ' months') + emLogo(EM_LOGOS[cid], EM_GATEWAYS[cid], 'xs') + '</span>';
    h += '<span class="emi-pick__amount">' + emEsc(partsPick ? R(chosen.plan.monthlyPaise) + ' a part' : down ? R(down) + ' now + ' + R(chosen.plan.monthlyPaise) + '/month' : R(chosen.plan.monthlyPaise) + '/month') + '</span></div>';
  }
  if (buyShown) {
    h += '<button type="button" class="emi-pick__buy"' + (st.busy ? ' aria-busy="true"' : '') + (st.blocked ? ' aria-describedby="wc-emi-blocked"' : '') + (st.busy || !st.canBuy || st.blocked ? ' disabled=""' : '') + ' data-emi-buy>' + (st.busy ? 'Opening checkout…' : 'Buy with EMI') + '</button>';
  }
  if (st.blocked) h += '<p id="wc-emi-blocked" class="emi-sheet__blocked">' + emEsc(st.blocked) + '</p>';
  if (st.failed) h += '<p class="emi-sheet__error" role="alert">Could not add this to your cart. Try Add to cart instead.</p>';
  return h + '<p class="emi-sheet__fine">Pick EMI when you pay. Your bank or lender sets the final plan.</p></div>';
}
function emChoice(picked, providers) {
  var of = { snapmint: 'snapmint', velocity: 'velocity', razorpay: 'razorpay_emi', cashfree: 'cashfree_emi' };
  if (picked) return of[picked];
  if (providers.length === 0) return null;
  var lenders = ['snapmint', 'velocity'];
  if (providers.every(function (p) { return lenders.indexOf(p) >= 0; })) {
    var l = lenders.filter(function (x) { return providers.indexOf(x) >= 0; })[0];
    return l ? of[l] : null;
  }
  if (providers.indexOf('razorpay') >= 0) return 'razorpay_emi';
  var first = providers.filter(function (p) { return lenders.indexOf(p) < 0; })[0] || providers[0];
  return first ? of[first] : null;
}
  var I = {"arrow14":"<svg class=\"icon icon--arrow-right\" width=\"14\" height=\"14\" viewBox=\"0 0 16 16\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M3 8h10M9 4l4 4-4 4\" stroke=\"currentColor\" stroke-width=\"1.25\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>","payment16":"<svg class=\"icon icon--payment\" width=\"16\" height=\"16\" viewBox=\"0 0 11.6967 18\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M11.2229 7.98007C11.0473 7.84184 9.49689 6.13449 8.61893 5.33873C8.61519 5.33499 8.61519 5.33499 8.61519 5.33126V1.65504C8.61519 0.743462 7.87173 0 6.96015 0H1.53923C0.691158 0 0 0.694894 0 1.53923V10.1619C0 11.0735 0.743462 11.8169 1.65504 11.8169H3.23163H3.63138C3.69863 11.8169 3.75467 11.7572 3.7472 11.6899L3.66127 10.9577C3.6538 10.8979 3.60523 10.8568 3.54545 10.8568H3.39975H3.31009C3.24658 10.8568 3.19427 10.8045 3.19427 10.741V0.945205C3.19427 0.881694 3.24658 0.82939 3.31009 0.82939H6.97136C7.34122 0.82939 7.64384 1.132 7.64384 1.50187V9.50436V10.2927C7.64384 10.5467 7.46824 10.7634 7.23288 10.8306C7.22914 10.8306 7.22914 10.8306 7.2254 10.8306C6.82565 10.6139 6.35492 9.68742 6.28394 9.54172C6.27646 9.53051 6.27273 9.51557 6.27273 9.50436C6.24658 9.26899 5.98132 6.99004 4.76712 6.99004C4.7335 6.99004 4.69988 6.99004 4.66625 6.99377C4.66625 6.99377 3.69489 7.07596 4.49813 9.84433C4.49813 9.8518 4.50187 9.85554 4.50187 9.86301L4.85679 12.9303C4.85679 12.934 4.85679 12.9377 4.86052 12.9452C4.89041 13.061 5.2939 14.6264 6.33624 15.736C6.35492 15.7584 6.36613 15.7846 6.36613 15.8144V16.0797C6.36613 16.0872 6.36239 16.0909 6.35492 16.0909H6.26152C6.03362 16.0909 5.84682 16.2777 5.84682 16.5056V17.5853C5.84682 17.8132 6.03362 18 6.26152 18H10.6588C10.8867 18 11.0735 17.8132 11.0735 17.5853V16.5131C11.0735 16.2852 10.8867 16.0984 10.6588 16.0984C10.6513 16.0984 10.6476 16.0946 10.6476 16.0872C10.7933 14.7347 11.3163 10.1096 11.5965 9.7472C11.604 9.73599 11.6115 9.72478 11.6152 9.70984C11.6638 9.54172 11.9066 8.51432 11.2229 7.98007ZM1.72976 10.7484C1.72976 10.8082 1.6812 10.8531 1.62516 10.8531C1.25903 10.8531 0.960149 10.5542 0.960149 10.188V1.4944C0.960149 1.12827 1.25903 0.82939 1.62516 0.82939C1.68493 0.82939 1.72976 0.877958 1.72976 0.933997V10.7484Z\" fill=\"currentColor\"/></svg>","shipping16":"<svg class=\"icon icon--shipping\" width=\"16\" height=\"16\" viewBox=\"0 0 15.7438 14.6294\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M8.27775 10.6127C8.02125 10.3697 7.722 10.1829 7.39519 10.0665L6.71006 7.39856L14.8697 5.11594L15.7438 8.52244L8.27775 10.6127ZM5.68012 3.38794L11.1201 1.86638L11.9947 5.274L6.55537 6.79556L5.68012 3.38794ZM5.92425 10.0153C5.77237 10.0581 5.63119 10.1188 5.49394 10.1857L3.09544 0.839812H2.19319C2.10263 1.03725 1.91306 1.17619 1.68919 1.17619H0.563062C0.252 1.17619 0 0.912375 0 0.587812C0 0.26325 0.252 0 0.563062 0H1.68919C1.87819 0 2.03681 0.1035 2.13919 0.251438H3.87169V0.280125L3.89756 0.27225L6.37819 9.93769C6.22688 9.95175 6.07556 9.97369 5.92425 10.0153ZM6.06994 10.5834C7.12125 10.2893 8.20181 10.9406 8.48362 12.0392C8.76544 13.1366 8.14163 14.265 7.08975 14.5592C6.03844 14.8522 4.95787 14.2009 4.67606 13.1034C4.39425 12.006 5.01863 10.8776 6.06994 10.5834ZM5.7735 12.8351C5.89387 13.3054 6.35738 13.5844 6.80794 13.4578C7.2585 13.3312 7.52569 12.8481 7.40531 12.3778C7.28494 11.9076 6.82144 11.6286 6.37088 11.754C5.91975 11.8806 5.65256 12.3643 5.7735 12.8351ZM15.6735 10.5216L9.10125 12.3598C9.08944 12.2029 9.0675 12.0443 9.027 11.8862C8.98706 11.7281 8.92912 11.5796 8.86444 11.4367L15.4024 9.60862L15.6735 10.5216Z\" fill=\"currentColor\"/></svg>","arrow16":"<svg class=\"icon icon--arrow-right\" width=\"16\" height=\"16\" viewBox=\"0 0 16 16\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M3 8h10M9 4l4 4-4 4\" stroke=\"currentColor\" stroke-width=\"1.25\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>","close18":"<svg class=\"icon icon--close\" width=\"18\" height=\"18\" viewBox=\"0 0 13 13\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M12.5 0.5L0.5 12.5\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M0.5 0.5L12.5 12.5\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>","chevron16":"<svg class=\"icon icon--chevron-down\" width=\"16\" height=\"16\" viewBox=\"0 0 24 24\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M7 10L12 15L17 10\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>"};
  var fmt = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 0 });
  function R(p) { return fmt.format(Math.round(p / 100)); }
  var open = null;
  function draw() {
    var panel = open.dialog.querySelector('.emi-sheet__panel');
    var old = panel.querySelectorAll('.emi-tabs, .emi-sheet__body, .emi-sheet__foot');
    for (var i = 0; i < old.length; i++) old[i].remove();
    panel.insertAdjacentHTML('beforeend', emSheet(open.offer, open.st, I, R));
    widget(panel);
  }
  // Razorpay's affordability widget (`EmiRazorpayWidget`): not on a dark page; one at a time;
  // its script loads once (`emi.w`), then it takes the rows' place.
  var loading = null;
  function widget(panel) {
    var el = panel.querySelector('[data-emi-widget]');
    var amount = open.offer.amountPaise;
    if (!el || !emi.w || amount <= 0 || document.getElementById('razorpay-affordability-widget')) return;
    var theme = document.documentElement.getAttribute('data-theme');
    if (theme === 'dark' || (theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches)) return;
    el.id = 'razorpay-affordability-widget';
    if (!loading) loading = window.RazorpayAffordabilitySuite ? Promise.resolve() : new Promise(function (ok, fail) {
      var s = document.createElement('script');
      s.src = emi.w;
      s.async = true;
      s.addEventListener('load', function () { ok(); });
      s.addEventListener('error', function () { loading = null; fail(); });
      document.head.appendChild(s);
    });
    loading.then(function () {
      if (!el.isConnected || !window.RazorpayAffordabilitySuite) return;
      try { new window.RazorpayAffordabilitySuite({ key: el.getAttribute('data-emi-widget'), amount: amount }).render(); } catch (e) { return; }
      var rows = el.parentNode.querySelectorAll('.emi-row');
      for (var i = 0; i < rows.length; i++) rows[i].remove();
      el.classList.add('is-shown');
    }, function () {});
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
    var t = e.target && e.target.closest ? e.target.closest('[data-emi-open], [data-emi-close], [data-emi-buy], [data-emi-more], [data-emi-tab], [data-emi-copy]') : null;
    var dialog;
    if (!t) return;
    if (t.hasAttribute('data-emi-close')) { close(t.closest('dialog')); return; }
    // The sheet's tabs: a switch starts the list at the top.
    if (t.hasAttribute('data-emi-tab') && open) {
      open.st.tab = t.getAttribute('data-emi-tab');
      draw();
      return;
    }
    // "Copy code": "Copied" for a moment; without a clipboard the code is on screen to type.
    if (t.hasAttribute('data-emi-copy')) {
      var label = t.querySelector('span');
      if (navigator.clipboard) navigator.clipboard.writeText(t.getAttribute('data-emi-copy') || '').then(function () {
        if (label) label.textContent = 'Copied';
        setTimeout(function () { if (label) label.textContent = 'Copy code'; }, 1800);
      }).catch(function () {});
      return;
    }
    // "Show N more banks": the section lists every bank (React's `showAll`).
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
      var kind = t.getAttribute('data-emi-open');
      var offers = kind === 'offers';
      open = { dialog: dialog, offer: offer, st: { pick: emDefaultPick(offer, offers ? null : emTabFor(offer, kind)), canBuy: Boolean(box.wcEmi) && !blocked, blocked: blocked, busy: false, failed: false, all: {}, tab: offers ? 'offers' : 'plans', deals: emDeals(emi.deals, Number(root.getAttribute('data-emi-amount')), R) } };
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
})();