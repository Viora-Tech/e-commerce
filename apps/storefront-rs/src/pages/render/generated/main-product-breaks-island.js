(function () {
  var box = document.querySelector('[data-wc-product-box]');
  var dataEl = box && box.querySelector('[data-qb-data]');
  if (!box || !dataEl) return;
  var data;
  try { data = JSON.parse(dataEl.textContent || '{}'); } catch (e) { return; }
  function qbEsc(v) {
  return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
}
function qbWhole(minor) { return Math.sign(minor) * Math.round(Math.abs(minor) / 100) * 100; }
function qbTierAmount(lines, tier) {
  var gross = 0, items = 0, i;
  for (i = 0; i < lines.length; i++) { gross += lines[i].quantity * lines[i].unitPricePaise; items += lines[i].quantity; }
  if (tier.method === 'percent') return Math.max(0, Math.min(gross, qbWhole((gross * tier.value) / 10000)));
  if (tier.method === 'fixed') {
    var off = 0;
    for (i = 0; i < lines.length; i++) off += Math.min(tier.value, lines[i].unitPricePaise) * lines[i].quantity;
    return off;
  }
  var total = items === tier.quantity ? tier.value : qbWhole((tier.value * items) / Math.max(1, tier.quantity));
  return Math.max(0, gross - total);
}
function qbTierPrice(tier, picks) {
  var lines = picks.map(function (v) { return { quantity: 1, unitPricePaise: v.pricePaise }; });
  var gross = lines.reduce(function (n, l) { return n + l.unitPricePaise; }, 0);
  var saved = Math.min(gross, qbTierAmount(lines, tier));
  var total = gross - saved;
  var same = picks.every(function (v) { return v.pricePaise === (picks[0] && picks[0].pricePaise); });
  return {
    gross: gross, saved: saved, total: total,
    each: same ? Math.round(total / Math.max(1, picks.length)) : null,
    percent: tier.method === 'percent' ? tier.value / 100 : Math.round((saved / Math.max(1, gross)) * 100)
  };
}
function qbItemPicks(product, count, page, chosen) {
  var picks = [];
  var taken = function (id) { return picks.filter(function (p) { return p.id === id; }).length; };
  var reserved = Object.keys(chosen).filter(function (i) { return Number(i) < count; }).map(function (i) { return [i, chosen[i]]; });
  var free = function (v) {
    return v.purchasable && (v.cap === null || taken(v.id) + reserved.filter(function (r) { return Number(r[0]) >= picks.length && r[1] === v.id; }).length < v.cap);
  };
  for (var i = 0; i < count; i++) {
    var own = product.variants.filter(function (v) { return v.id === chosen[i]; })[0];
    picks.push(own || (free(page) ? page : (product.variants.filter(free)[0] || page)));
  }
  return picks;
}
function qbStockLeft(product, any, page) {
  var from = any ? product.variants.filter(function (v) { return v.purchasable; }) : [page];
  if (from.some(function (v) { return v.cap === null; })) return null;
  return from.reduce(function (n, v) { return n + (v.cap || 0); }, 0);
}
function qbOverStock(picks) {
  return picks.filter(function (v) { return v.cap !== null && picks.filter(function (p) { return p.id === v.id; }).length > v.cap; })[0] || null;
}
function qbWithOption(product, from, optionId, valueId) {
  var opt = product.options.filter(function (o) { return o.id === optionId; })[0];
  var own = opt ? opt.values.map(function (v) { return v.id; }) : [];
  var keep = from.optionValueIds.filter(function (id) { return own.indexOf(id) === -1; });
  var score = function (v) { return keep.filter(function (id) { return v.optionValueIds.indexOf(id) !== -1; }).length; };
  var best = product.variants.filter(function (v) { return v.purchasable && v.optionValueIds.indexOf(valueId) !== -1; });
  best.sort(function (a, b) { return score(b) - score(a); });
  return best[0] || null;
}
function qbLowerFirst(s) { return s.charAt(0).toLowerCase() + s.slice(1); }
function qbUpperFirst(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
function qbTierLine(label, each, saved) {
  var words = label ? label.split('{saved}').join(saved || '').trim() : saved && 'you save ' + saved;
  if (!saved) return words || each;
  if (!words) return each;
  return each ? each + ' \u00b7 ' + qbLowerFirst(words) : qbUpperFirst(words);
}
var QB_GIFT_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" class="qb-gift-svg" fill="none" stroke="currentColor"><path stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" d="M20 12v9H4v-9M2 7h20v5H2zM12 21V7M12 7H7.5a2.5 2.5 0 1 1 0-5C11 2 12 7 12 7Zm0 0h4.5a2.5 2.5 0 1 0 0-5C13 2 12 7 12 7Z"></path></svg>';
function qbWas(text) { return '<s class="qb-was"><span class="qb-sr">Usual price </span>' + qbEsc(text) + '</s>'; }
// `cart` (a market whose catalog fixes some prices, else null): `fmt(paise, picks, gross)` is
// `formatPresentmentCart` over the picks, `fixed(id)` whether a variant has its own price.
function qbDraw(data, state, money, cart) {
  var deal = data.deal, product = data.product, look = data.look, x = deal.extras || null;
  var pageId = state.variantId || product.firstVariantId;
  var onPage = pageId ? product.variants.filter(function (v) { return v.id === pageId; })[0] : product.variants.filter(function (v) { return v.purchasable; })[0];
  var page = onPage && onPage.purchasable ? onPage : null;
  if (!page) return { html: '', pick: null };
  var pickable = look.showPicker && product.options.length > 0 && product.variants.length > 1;
  var chosen = pickable ? state.chosen : {};
  var left = qbStockLeft(product, pickable, page);
  var amounts = function (tier) {
    var picks = qbItemPicks(product, tier.quantity, page, chosen);
    var p = qbTierPrice(tier, picks);
    var show = function (paise) { return cart ? cart.fmt(paise, picks, p.gross) : money(paise); };
    // A market's own fixed price has no rupee price per item to show.
    var fixed = Boolean(cart) && picks.some(function (v) { return cart.fixed(v.id); });
    return { picks: picks, p: p, show: show, fixed: fixed, saved: look.savings === 'amount' ? money(p.saved) : p.percent + '%' };
  };
  var views = deal.tiers.map(function (tier) {
    var a = amounts(tier), p = a.p, saves = p.saved > 0;
    var each = look.showEach && p.each !== null && !a.fixed ? money(p.each) + ' each' : null;
    return {
      quantity: tier.quantity,
      title: tier.name || (tier.quantity === 1 ? 'Single' : 'Pack of ' + tier.quantity),
      pill: saves ? 'Save ' + a.saved : null,
      line: qbTierLine(tier.label, each, saves ? money(p.saved) : null),
      price: a.show(p.total),
      was: saves ? a.show(p.gross) : null,
      badge: look.showBadge && tier.badge ? tier.badge : null,
      unavailable: left !== null && left < tier.quantity ? 'Only ' + left + ' left' : null
    };
  });
  var open = views.filter(function (v) { return !v.unavailable; });
  var below = open.filter(function (v) { return v.quantity < state.quantity; }).sort(function (a, b) { return b.quantity - a.quantity; });
  var shown = open.filter(function (v) { return v.quantity === state.quantity; })[0] || below[0] || open[0];
  if (!shown) return { html: '', pick: null };
  var tier = deal.tiers.filter(function (t) { return t.quantity === shown.quantity; })[0];
  var now = amounts(tier);
  var short = qbOverStock(now.picks);
  // Gifts and add-ons (useBreakExtras).
  var gifts = x ? x.gifts : [];
  var giftOf = function (q) { return gifts.filter(function (g) { return g.quantity === q; })[0] || null; };
  var giftView = function (q) {
    var g = giftOf(q);
    if (!g || (q !== shown.quantity && !(x && x.showLocked))) return null;
    var worth = money(g.worthPaise);
    var picked = state.gifts[g.quantity] || (g.variants[0] ? g.variants[0].id : null);
    return {
      quantity: g.quantity,
      title: g.count > 1 ? g.count + ' \u00d7 ' + g.title : g.title,
      line: (x && x.giftLine) || 'Unlocks at ' + g.quantity + ' \u00b7 worth ' + worth,
      worth: worth, given: g.quantity === shown.quantity, out: g.variants.length === 0,
      variants: g.variants, picked: picked
    };
  };
  var nextGift = x && x.showLocked ? gifts.filter(function (g) { return g.quantity > shown.quantity && g.variants.length > 0; }).sort(function (a, b) { return a.quantity - b.quantity; })[0] || null : null;
  var nextLine = nextGift && !giftOf(shown.quantity) ? 'Add ' + (nextGift.quantity - shown.quantity) + ' more and get ' + nextGift.title + ' free' : null;
  var addonsOpen = x && x.addons.length > 0 && shown.quantity >= (x.addonFrom === null ? 1 : x.addonFrom);
  var addons = addonsOpen ? x.addons.map(function (a) {
    return { variantId: a.variantId, title: a.title, price: money(a.dealPricePaise), was: a.dealPricePaise < a.pricePaise ? money(a.pricePaise) : null, ticked: state.ticked.indexOf(a.variantId) !== -1, deal: a.dealPricePaise };
  }) : [];
  var ticked = addons.filter(function (a) { return a.ticked; });
  var shownGift = giftOf(shown.quantity);
  var giftVariantId = shownGift ? state.gifts[shownGift.quantity] || (shownGift.variants[0] ? shownGift.variants[0].id : null) : null;
  // The cards.
  var h = '<fieldset class="qb" style="' + qbEsc(data.style) + '" data-quantity-breaks="' + qbEsc(deal.id) + '"' + (look.hideStepper ? ' data-hide-stepper="true"' : '') + '>';
  h += '<legend class="qb-sr">' + qbEsc(look.heading || deal.title) + '</legend>';
  if (look.heading) h += '<p aria-hidden="true" class="qb-heading">' + qbEsc(look.heading) + '</p>';
  views.forEach(function (v) {
    var picked = v.quantity === shown.quantity, off = v.unavailable !== null;
    var gift = giftView(v.quantity);
    var tag = gift && !gift.out ? (x && x.giftTag) || 'Free gift' : null;
    h += '<div class="qb-card' + (picked ? ' is-picked' : '') + (off ? ' is-off' : '') + '"' + (picked ? ' data-picked="true"' : '') + '>';
    if (v.badge) h += '<span class="qb-badge">' + qbEsc(v.badge) + '</span>';
    if (tag) h += '<span class="qb-badge qb-badge--tag">' + qbEsc(tag) + '</span>';
    h += '<label class="qb-row"><input type="radio" class="qb-input" name="qb-' + qbEsc(deal.id) + '" value="' + v.quantity + '"' + (picked ? ' checked=""' : '') + (off ? ' disabled=""' : '') + ' data-qb-tier/>';
    h += '<span class="qb-radio" aria-hidden="true"></span><span class="qb-count" aria-hidden="true">\u00d7' + v.quantity + '</span>';
    h += '<span class="qb-main"><span class="qb-head"><span class="qb-title">' + qbEsc(v.title) + '</span>' + (v.pill ? '<span class="qb-pill">' + qbEsc(v.pill) + '</span>' : '') + '</span>';
    if (off || v.line) h += '<span class="qb-sub">' + qbEsc(v.unavailable === null ? v.line : v.unavailable) + '</span>';
    h += '</span><span class="qb-prices"><span class="qb-price">' + qbEsc(v.price) + '</span>' + (v.was ? qbWas(v.was) : '') + '</span></label>';
    if (picked && pickable && v.quantity > 1) {
      var names = product.options.map(function (o) { return o.name.toLowerCase(); }).join(', ').replace(/, ([^,]*)$/, ' and $1');
      var many = product.options.length > 2;
      var sells = function (id) { return product.variants.some(function (pv) { return pv.purchasable && pv.optionValueIds.indexOf(id) !== -1; }); };
      h += '<div class="qb-items"><p class="qb-sub">' + qbEsc('Pick ' + names + ' for each item') + '</p>';
      now.picks.forEach(function (pick, i) {
        h += '<div class="qb-item' + (many ? ' qb-item--many' : '') + '"><span class="qb-sub qb-num" aria-hidden="true">#' + (i + 1) + '</span>';
        product.options.forEach(function (o) {
          h += '<select class="qb-select" aria-label="' + qbEsc(o.name + ' for item ' + (i + 1)) + '" data-qb-item="' + i + '" data-qb-option="' + qbEsc(o.id) + '">';
          o.values.forEach(function (val) {
            var ok = sells(val.id);
            h += '<option value="' + qbEsc(val.id) + '"' + (pick.optionValueIds.indexOf(val.id) !== -1 ? ' selected=""' : '') + (ok ? '' : ' disabled=""') + '>' + qbEsc(ok ? val.value : val.value + ' (sold out)') + '</option>';
          });
          h += '</select>';
        });
        h += '</div>';
      });
      h += '</div>';
    }
    if (gift) {
      h += '<div class="qb-gift"><div class="qb-gift-row"><span class="qb-gift-icon">' + QB_GIFT_SVG + '</span>';
      h += '<span class="qb-main"><span class="qb-gift-title">' + qbEsc(gift.title) + '</span><span class="qb-sub">' + qbEsc(gift.out ? 'Gift out of stock' : gift.line) + '</span></span>';
      if (!gift.out) h += '<span class="qb-prices"><span class="qb-free">Free</span>' + qbWas(gift.worth) + '</span>';
      h += '</div>';
      if (gift.given && gift.variants.length > 1) {
        h += '<select class="qb-select" aria-label="' + qbEsc('Colour or size of the free ' + gift.title) + '" data-qb-gift="' + gift.quantity + '">';
        gift.variants.forEach(function (gv) {
          h += '<option value="' + qbEsc(gv.id) + '"' + (gv.id === gift.picked ? ' selected=""' : '') + '>' + qbEsc(gv.title) + '</option>';
        });
        h += '</select>';
      }
      h += '</div>';
    }
    if (picked && nextLine) h += '<p class="qb-next qb-sub">' + qbEsc(nextLine) + '</p>';
    h += '</div>';
  });
  if (addons.length > 0) {
    var addonTag = x.addonTag || 'Add-on deal';
    h += '<fieldset class="qb-addons"><legend class="qb-sr">Add-ons</legend>';
    addons.forEach(function (a) {
      h += '<div class="qb-card qb-card--addon' + (a.ticked ? ' is-picked' : '') + '"' + (a.ticked ? ' data-picked="true"' : '') + '>';
      h += '<span class="qb-badge qb-badge--tag">' + qbEsc(addonTag) + '</span>';
      h += '<label class="qb-row"><input type="checkbox" class="qb-check" value="' + qbEsc(a.variantId) + '"' + (a.ticked ? ' checked=""' : '') + ' data-qb-addon/>';
      h += '<span class="qb-main"><span class="qb-addon-title">' + qbEsc(addons.length === 1 && x.addonTitle ? x.addonTitle : 'Add ' + a.title) + '</span>' + (x.addonLine ? '<span class="qb-sub">' + qbEsc(x.addonLine) + '</span>' : '') + '</span>';
      h += '<span class="qb-prices"><span class="qb-addon-price">' + qbEsc(a.price) + '</span>' + (a.was ? qbWas(a.was) : '') + '</span></label></div>';
    });
    h += '</fieldset>';
  }
  var problem = short ? 'Only ' + (short.cap || 0) + ' left in ' + short.title + '. Pick another one.' : null;
  if (problem) h += '<p role="alert" class="qb-short">' + qbEsc(problem) + '</p>';
  h += '</fieldset>';
  // What the buy buttons add and say (setBreakSelection).
  var counts = {}, order = [];
  now.picks.forEach(function (v) { if (!counts[v.id]) { counts[v.id] = 0; order.push(v.id); } counts[v.id]++; });
  var addonPaise = ticked.reduce(function (n, a) { return n + a.deal; }, 0);
  return {
    html: h,
    pick: {
      count: shown.quantity,
      total: ticked.length > 0 ? money(now.p.total + addonPaise) : shown.price,
      problem: problem,
      picks: now.picks.map(function (v) { return v.id; }),
      body: {
        dealId: deal.id,
        productId: product.id,
        lines: order.map(function (id) { return { variantId: id, quantity: counts[id] }; }),
        extras: x ? { giftVariantId: giftVariantId, addonVariantIds: ticked.map(function (a) { return a.variantId; }) } : null
      }
    }
  };
}
  var inr = null;
  // A market (`breaksMarket`): `formatPresentment`, rate, adjustment and rounding, then the
  // currency's own words (`formatMoney`).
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
  // `formatPresentmentCart`: fixed unit prices summed per line, the rest shifted by the same.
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
      var group = function (n, sep) { return n.replace(/\B(?=(\d{3})+(?!\d))/g, sep); };
      var parts = function (d, th, pt) {
        var s = Math.abs(major).toFixed(d).split('.');
        return (major < 0 ? '-' : '') + group(s[0], th) + (s[1] ? pt + s[1] : '');
      };
      return f.replace(/{{\s*(\w+)\s*}}/g, function (_, n) {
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
      b.label.textContent = pick ? 'Add ' + pick.count + ' to cart \u00b7 ' + pick.total : labels;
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
})();