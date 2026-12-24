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
function emPlan(price, p) {
  if (p.min && price < p.min) return null;
  if (p.id === 'velocity') {
    if (p.max !== null && price > p.max) return null;
    var part = Math.ceil(price / p.parts / 100) * 100;
    var v = [{ months: p.parts, monthlyPaise: part, downPaymentPaise: null, noCost: !p.fee, extraPaise: null }];
    return { id: 'velocity', monthlyPaise: part, estimate: false, plans: v, razorpayKeyId: null };
  }
  var plans = EM_TENURES.map(function (m) { return { months: m, monthlyPaise: Math.ceil(price / m), downPaymentPaise: null, noCost: null, extraPaise: null }; });
  var low = Math.min.apply(null, plans.map(function (x) { return x.monthlyPaise; }));
  return { id: p.id, monthlyPaise: low, estimate: true, plans: plans, razorpayKeyId: null };
}
function emOffer(config, price) {
  if (!config || price <= 0 || price < config.min) return null;
  var providers = config.p.map(function (p) { return emPlan(price, p); }).filter(function (o) { return o !== null; });
  var monthly = providers.filter(function (o) { return o.id !== 'velocity'; });
  var best = null;
  (monthly.length > 0 ? monthly : providers).forEach(function (o) {
    if (!best || o.monthlyPaise < best.monthlyPaise || (o.monthlyPaise === best.monthlyPaise && best.estimate && !o.estimate)) best = o;
  });
  if (!best) return null;
  return { amountPaise: price, monthlyPaise: best.monthlyPaise, cheapest: best.id, providers: providers, display: config.d };
}
function emLead(list) {
  var monthly = Math.min.apply(null, list.map(function (p) { return p.monthlyPaise; }));
  var plan = null;
  list.forEach(function (p) { p.plans.forEach(function (x) { if (!plan && x.monthlyPaise === monthly) plan = x; }); });
  return { monthlyPaise: monthly, months: plan ? plan.months : null, downPaymentPaise: plan ? plan.downPaymentPaise : null, zeroCost: Boolean(plan && plan.noCost === true) };
}
function emCardsOf(offer) {
  var card = offer.providers.filter(function (p) { return p.id !== 'snapmint' && p.id !== 'velocity'; });
  var velocity = offer.providers.filter(function (p) { return p.id === 'velocity'; })[0];
  var c = null;
  if (card.length > 0) {
    c = emLead(card);
    c.noCost = card.some(function (p) { return p.plans.some(function (x) { return x.noCost === true; }); });
  }
  return { card: c, parts: velocity ? emLead([velocity]) : null };
}
function emLogo(src, name, size) {
  return '<span class="emi-logo emi-logo--' + size + '" aria-hidden="true"><img src="' + emEsc(src) + '" alt="" loading="lazy" decoding="async"/></span>';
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
function emCards(config, price, I, R) {
  var offer = emOffer(config, price);
  if (!offer || offer.providers.length === 0) return '';
  var cards = emCardsOf(offer);
  var display = offer.display;
  var parts = cards.parts;
  var lead = parts || cards.card;
  var partsText = parts && parts.months != null ? {
    tab: 'Pay later',
    label: 'Pay in ' + parts.months + ' of ' + R(parts.monthlyPaise) + ' with Velocity. View plans',
    from: 'Pay in ' + parts.months + ' of',
    sub: ['with Velocity', parts.zeroCost ? 'No cost' : null].filter(Boolean).join(' · ')
  } : null;
  var kind = cards.card && cards.card.noCost ? 'No Cost EMI' : 'EMI on cards';
  var tab = partsText ? partsText.tab : cards.card && cards.card.zeroCost ? 'No Cost EMI' : 'Easy EMI';
  var label = partsText ? partsText.label : lead ? kind + ', from ' + R(lead.monthlyPaise) + ' a month. View plans' : '';
  var h = '<div class="emi-offers emi-offers--cards" data-emi-amount="' + price + '"><div class="emi-widget">';
  if (lead) {
    h += '<button type="button" class="emi-banner" aria-haspopup="dialog" aria-label="' + emEsc(label) + '" data-emi-open="' + (parts ? 'parts' : 'card') + '">';
    h += '<span class="emi-banner__tab">' + emEsc(tab) + '</span>';
    h += parts && parts.months != null ? emMark(parts.months + 'x') : lead.zeroCost ? emMark('0%', 'EMI') : emMark('EMI');
    h += '<span class="emi-banner__text"><span class="emi-banner__from">' + emEsc(partsText ? partsText.from : 'From') + '</span>';
    h += '<span class="emi-banner__amount"><strong>' + emEsc(R(lead.monthlyPaise)) + (partsText ? '' : '/month') + '</strong> ';
    if (lead.months && !partsText) h += '<span class="emi-banner__months">(' + lead.months + ' months)</span>';
    h += '</span><span class="emi-banner__sub">';
    h += partsText
      ? emLogo(EM_LOGOS.velocity, 'Velocity', 'xs') + '<span>' + emEsc(partsText.sub) + '</span>'
      : emLogo(EM_LOGOS.cashfree, 'Cashfree', 'xs') + '<span>Credit and debit cards</span>';
    h += '</span></span><span class="emi-banner__cta"><span>' + (partsText ? 'Buy with Velocity' : 'View EMI plans') + '</span>' + I.arrow16 + '</span></button>';
  }
  if (parts && cards.card) {
    var m = R(cards.card.monthlyPaise);
    h += '<button type="button" class="emi-card-line" aria-haspopup="dialog" aria-label="' + emEsc('Card EMI from ' + m + ' a month. View plans') + '" data-emi-open="card">';
    h += '<span class="emi-card-line__body"><span class="emi-card-line__text">Card EMI from <strong>' + emEsc(m) + '/month</strong></span>';
    if (cards.card.noCost) h += '<span class="emi-badge emi-badge--good">No cost</span>';
    h += '</span><span class="emi-card-line__key">View plans</span></button>';
  }
  if (display && display.offersText) h += '<p class="emi-offers-line"><span class="emi-offers-line__icon" aria-hidden="true">%</span><span>' + emEsc(display.offersText) + '</span></p>';
  h += '</div><dialog class="emi-sheet" aria-label="EMI options"><div class="emi-sheet__panel"><div class="emi-sheet__head"><div class="emi-sheet__titles"><h2 class="emi-sheet__title">EMI options</h2>';
  h += '<p class="emi-sheet__subtitle">' + emEsc(config.t ? config.t + ' · ' + R(price) : R(price)) + '</p></div>';
  h += '<button type="button" class="emi-sheet__close" aria-label="Close" data-emi-close>' + I.close18 + '</button></div></div></dialog></div>';
  return h;
}
var EM_ORDER = ['cardless', 'parts', 'credit', 'debit'];
function emTabs(offer) {
  return EM_ORDER.map(function (id) {
    var rows = [];
    offer.providers.forEach(function (p) {
      var ok = p.id === 'velocity' ? id === 'parts' : p.id === 'snapmint' ? id === 'cardless' : id === 'credit';
      if (ok) rows.push({ key: p.id, provider: p, plans: p.plans, monthlyPaise: p.monthlyPaise });
    });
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
  return lowest && lowest.noCost === true ? from + ' · No cost' : from;
}
var EM_SECTIONS = { cardless: 'EMI on UPI', credit: 'Credit card EMI', debit: 'Debit card EMI', parts: 'Pay in parts' };
function emRow(row, price, open, group, pick, I, R) {
  var id = row.provider.id, name = EM_PROVIDERS[id], gw = EM_GATEWAYS[id];
  var parts = id === 'velocity', estimate = row.provider.estimate;
  var h = '<details class="emi-row" name="' + group + '"' + (open ? ' open=""' : '') + '><summary class="emi-row__head">' + emLogo(EM_LOGOS[id], name, 'md');
  h += '<span class="emi-row__titles"><span class="emi-row__name">' + emEsc(name) + '</span><span class="emi-row__sub">' + emEsc(emSubline(row, R)) + '</span></span>';
  h += '<span class="emi-gateway"><img src="' + EM_LOGOS[id] + '" alt="" class="emi-gateway__mark"/>via ' + gw + '</span>' + I.chevron16 + '</summary>';
  h += '<div class="emi-table" role="radiogroup" aria-label="' + emEsc(name + ', via ' + gw) + '"><div class="emi-table__head" aria-hidden="true"><span>' + (parts ? 'Plan' : 'Months') + '</span><span>' + (parts ? 'Each part' : 'Monthly') + '</span><span>Interest</span><span>Total</span></div>';
  row.plans.forEach(function (plan) {
    var picked = pick && pick.key === row.key && pick.months === plan.months;
    var interest = emInterest(plan, estimate);
    var total = estimate && plan.noCost !== true ? null : emTotal(plan, price);
    h += '<label class="emi-table__row' + (picked ? ' is-picked' : '') + '"><span class="emi-table__tenure"><input type="radio" name="wc-emi-plan"' + (picked ? ' checked=""' : '') + ' data-emi-pick="' + row.key + '|' + plan.months + '"/>' + (parts ? 'Pay in ' + plan.months : plan.months + ' months') + '</span>';
    h += '<span class="emi-table__monthly">' + emEsc(R(plan.monthlyPaise)) + '<span class="emi-table__per">' + (parts ? '/part' : '/mo') + '</span></span>';
    h += '<span class="emi-table__interest" data-label="Interest">' + (interest === 0 ? '<span class="emi-badge emi-badge--good">No cost</span>' : interest === null ? '–' : '+' + emEsc(R(interest))) + '</span>';
    h += '<span class="emi-table__total">' + (total === null ? '–' : emEsc(R(total))) + '</span></label>';
  });
  if (estimate) h += '<p class="emi-table__note">Worked out from the price. The lender sets the real amount.</p>';
  if (parts) h += '<p class="emi-table__note">Velocity decides if you can use it, and you finish on its page.</p>';
  return h + '</div></details>';
}
function emJoin(names) { return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]; }
function emSheet(offer, st, I, R) {
  var sections = emTabs(offer);
  if (sections.length === 0) return '';
  var chosen = emPicked(sections, st.pick);
  var buyShown = st.canBuy || st.blocked != null;
  var hasCard = sections.some(function (s) { return s.id === 'credit' || s.id === 'debit'; });
  var cardFree = sections.some(function (s) { return (s.id === 'credit' || s.id === 'debit') && s.rows.some(function (r) { return r.plans.some(function (p) { return p.noCost === true; }); }); });
  var names = [];
  offer.providers.forEach(function (p) { if (names.indexOf(EM_GATEWAYS[p.id]) < 0) names.push(EM_GATEWAYS[p.id]); });
  var fine = [
    hasCard ? (cardFree ? 'No Cost EMI: the interest comes off as an instant discount. Your bank may charge GST on the interest and a processing fee.' : 'Your bank may charge GST on the interest and a processing fee.') : null,
    names.length > 1
      ? 'Plans come from your connected gateways: ' + emJoin(names) + '. The chip on each bank shows which one; the same bank can appear once per gateway. Your bank or lender sets the final plan at payment.'
      : 'Plans come from ' + emJoin(names) + '. Your bank or lender sets the final plan at payment.'
  ].filter(Boolean);
  var h = '<div id="wc-emi-panel" class="emi-sheet__body">';
  sections.forEach(function (section, i) {
    var intro = section.id === 'cardless' ? 'Pay the first part now by UPI, the rest each month by UPI AutoPay. Approval in about 30 seconds with your PAN.' : section.id === 'parts' ? 'Split the price into equal parts with Velocity. Velocity checks if you can use it.' : section.id === 'debit' ? 'For pre-approved debit cards.' : null;
    h += '<section id="wc-emi-' + section.id + '" class="emi-section" aria-label="' + EM_SECTIONS[section.id] + '"><div class="emi-section__head"><h3 class="emi-section__title">' + EM_SECTIONS[section.id] + '</h3>';
    if (intro) h += '<p class="emi-section__intro">' + intro + '</p>';
    h += '</div>';
    section.rows.slice(0, 4).forEach(function (row, n) { h += emRow(row, offer.amountPaise, i < 2 && n === 0, 'wc-emi-' + section.id + '-rows', st.pick, I, R); });
    h += '</section>';
  });
  fine.forEach(function (line) { h += '<p class="emi-sheet__note">' + emEsc(line) + '</p>'; });
  h += '</div><div class="emi-sheet__foot">';
  if (chosen && buyShown) {
    var cid = chosen.row.provider.id, partsPick = cid === 'velocity', name = EM_PROVIDERS[cid];
    h += '<div class="emi-pick"><span class="emi-pick__name">' + emEsc(partsPick ? name + ' · Pay in ' + chosen.plan.months : name + ' · ' + chosen.plan.months + ' months') + emLogo(EM_LOGOS[cid], EM_GATEWAYS[cid], 'xs') + '</span>';
    h += '<span class="emi-pick__amount">' + emEsc(partsPick ? R(chosen.plan.monthlyPaise) + ' a part' : R(chosen.plan.monthlyPaise) + '/month') + '</span></div>';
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
  var I = {"arrow16":"<svg class=\"icon icon--arrow-right\" width=\"16\" height=\"16\" viewBox=\"0 0 16 16\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M3 8h10M9 4l4 4-4 4\" stroke=\"currentColor\" stroke-width=\"1.25\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>","close18":"<svg class=\"icon icon--close\" width=\"18\" height=\"18\" viewBox=\"0 0 13 13\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M12.5 0.5L0.5 12.5\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M0.5 0.5L12.5 12.5\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>","chevron16":"<svg class=\"icon icon--chevron-down\" width=\"16\" height=\"16\" viewBox=\"0 0 24 24\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M7 10L12 15L17 10\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>"};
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
    var t = e.target && e.target.closest ? e.target.closest('[data-emi-open], [data-emi-close], [data-emi-buy]') : null;
    var dialog;
    if (!t) return;
    if (t.hasAttribute('data-emi-close')) { close(t.closest('dialog')); return; }
    if (t.hasAttribute('data-emi-open')) {
      var root = t.closest('.emi-offers');
      dialog = root && root.querySelector('dialog.emi-sheet');
      var offer = root && emOffer(emi, Number(root.getAttribute('data-emi-amount')));
      if (!dialog || !offer) return;
      var blocked = box.wcEmi ? box.wcEmi.blocked() : null;
      open = { dialog: dialog, offer: offer, st: { pick: emDefaultPick(offer, emTabFor(offer, t.getAttribute('data-emi-open'))), canBuy: Boolean(box.wcEmi) && !blocked, blocked: blocked, busy: false, failed: false } };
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