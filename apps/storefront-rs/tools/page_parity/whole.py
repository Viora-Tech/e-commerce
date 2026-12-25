"""Whole-document parity: Rust's plain HTML page against Next's, head to `</html>`.

Next only sends a whole plain page when nothing hands it back (no own section, no app embed on,
...). The local Waimers copy has the quantity-breaks embed on and no live theme, so this script
puts the LOCAL database into a plain-able state, runs each case, and puts every row it touched
back exactly as it found it (also on errors and Ctrl-C):

- the imported theme (`--theme`) becomes the live one, its quantity-breaks embed off (or on,
  as on Waimers, with `--breaks-on`: it draws nothing on content pages, so they stay plain, and
  a product page is fetched too to show it still goes to React);
- Preferences › Storefront speed on;
- per case: `store.apps` / `store.preferences` extras, pixel and market rows, and the
  `/pages/home` template suffix (to draw each `page.<suffix>` template plain).

Run with Next on :3100 and Rust on :4620 (`RS_ALLOW_UNSIGNED=1`, no `RS_PAGES_FORCE`):

    python apps/storefront-rs/tools/page_parity/whole.py --out <dir>

Rust gets the headers Next's proxy would add (`x-consent-pending: 1` for a shared copy, the
`x-market-*` set for the market case). Prints one line per case and writes each differing pair
to `<out>/`. Never point it at anything but the local Docker database.
"""

import argparse
import difflib
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request

RUST = "http://127.0.0.1:4620"
NEXT = "http://localhost:3100"
HOST = "localhost:3100"
STORE = "01a291d0-7db4-7741-8351-91fff6736828"
THEME = "01a291d7-b94e-7090-826b-1c0dda70adfd"
PSQL = ["docker", "exec", "-i", "main-postgres-1", "psql", "-U", "postgres", "-d", "commerce", "-At", "-v", "ON_ERROR_STOP=1"]
TAG = "rs-whole-parity"


def sql(q):
    out = subprocess.run(PSQL, input=q, capture_output=True, text=True, encoding="utf-8")
    if out.returncode:
        raise RuntimeError(out.stderr)
    return [l for l in out.stdout.splitlines() if l]


def lit(v):
    return "'" + json.dumps(v).replace("'", "''") + "'::jsonb"


# Rows a page visit may write (404 log, product views, sessions, web vitals): kept whole and put
# back exactly after the run.
VISIT_TABLES = ["broken_link", "product_view", "marketing_session", "web_vital"]
# Product cases (`--products`, Next with STOREFRONT_PLAIN_MORE=1): an in-stock product with a few
# variants, one with twelve, a sold-out one, and one whose only variant has no price yet.
PRODUCTS = ["wlmouse-chunhua-gaming-mouse-pad", "superglide-glass-mousepad-v2", "dysphoria-aria-glasspad", "glsswrks-zofia"]
NO_PRICE = "glsswrks-zofia"


# Quantity breaks deals for the product cases (`--products`): fixed ids under DEAL_ID, removed by
# the restore (the local copy has no discount rows of its own, but only these are touched).
DEAL_ID = "01a2ffff-0000-7000-8000-0000000002"
GIFT_PRODUCT = "talongames-series-gaming-mousepad"
ADDONS = ["talongames-sen-series", "talongames-maboroshi-series-gaming"]


def deal_sql(n, handle, tiers, texts, default, gift=None, addon=None, applies="products"):
    """One deal (`dealDiscountRow` + `quantity_break_deal`) on `handle`, as the admin saves it."""
    ids = f"(select jsonb_build_array(id::text) from product where handle = '{handle}')" if applies == "products" else "'[]'::jsonb"
    return f"""
insert into discount (id, store_id, title, kind, code, method, value, applies_to, applies_to_ids, type, combines_with, status, managed_by, tiers, tier_count_mode)
values ('{DEAL_ID}{n}1', '{STORE}', 'Bundle & save', 'automatic', null, 'percent', 0, '{applies}', {ids}, 'products',
  '{{"order": true, "products": true, "shipping": true}}'::jsonb, 'active', 'quantity-breaks', {lit(sorted(tiers, key=lambda t: t["quantity"]))}, 'per_product');
insert into quantity_break_deal (id, store_id, discount_id, name, tier_texts, default_quantity, gift, addon)
values ('{DEAL_ID}{n}2', '{STORE}', '{DEAL_ID}{n}1', 'Parity deal {n}', {lit(texts)}, {default}, {('null' if gift is None else gift)}, {('null' if addon is None else addon)});
"""


def gift_json(quantity, count=1, show_locked=True, line="", tag=""):
    return f"""jsonb_build_object('enabled', true, 'tiers', jsonb_build_array(jsonb_build_object('quantity', {quantity}, 'productId', (select id::text from product where handle = '{GIFT_PRODUCT}'), 'count', {count})),
  'showLocked', {str(show_locked).lower()}, 'line', '{line}', 'tag', '{tag}')"""


def addon_json(from_quantity="null", title="", line="Goes great with it", tag=""):
    return f"""jsonb_build_object('enabled', true, 'items', jsonb_build_array(
    jsonb_build_object('productId', (select id::text from product where handle = '{ADDONS[0]}'), 'method', 'percent', 'value', 2000),
    jsonb_build_object('productId', (select id::text from product where handle = '{ADDONS[1]}'), 'method', 'price', 'value', 149900)),
  'fromQuantity', {from_quantity}, 'title', '{title}', 'line', '{line}', 'tag', '{tag}')"""


def embed_sql(settings):
    state = json.dumps({"enabled": True, "settings": settings}).replace("'", "''")
    return f"update theme set settings = jsonb_set(settings, '{{appEmbeds,quantity-breaks/Offer}}', '{state}'::jsonb, true) where id = '{THEME}';"


TIERS = [
    {"quantity": 1, "method": "percent", "value": 0},
    {"quantity": 2, "method": "percent", "value": 1000},
    {"quantity": 3, "method": "price", "value": 1000000},
]
TEXTS = [
    {"quantity": 1, "name": "", "label": "", "badge": ""},
    {"quantity": 2, "name": "Pair", "label": "", "badge": "Most popular"},
    {"quantity": 3, "name": "", "label": "Best value: {saved} off", "badge": ""},
]
BREAK_CASES = [
    # (name, handle, sql, react look note)
    ("breaks: tiers + gift + add-ons", "wlmouse-chunhua-gaming-mouse-pad",
     deal_sql(1, "wlmouse-chunhua-gaming-mouse-pad", TIERS, TEXTS, 2, gift_json(3), addon_json("2")) + embed_sql({})),
    ("breaks: amount, colours, 12 variants", "superglide-glass-mousepad-v2",
     deal_sql(2, "superglide-glass-mousepad-v2", [{"quantity": 2, "method": "fixed", "value": 50000}, {"quantity": 4, "method": "percent", "value": 1250}],
              [{"quantity": 4, "name": "Team pack", "label": "", "badge": "Save big"}, {"quantity": 2, "name": "", "label": "", "badge": ""}], 4,
              gift_json(4, 2, False, "On the house", "Bonus"), addon_json(title="Add a sen pad", line="", tag="Extra"))
     + embed_sql({"heading": "", "savings": "amount", "accentColour": "#ff5500", "cardColour": "#fafafa", "corners": "small", "showEach": False, "showBadge": False, "hideStepper": False})),
    ("breaks: all products, picker off, embed off", "wlmouse-chunhua-gaming-mouse-pad",
     deal_sql(3, "wlmouse-chunhua-gaming-mouse-pad", TIERS, TEXTS, 3, applies="all")
     + "update theme set settings = jsonb_set(settings, '{appEmbeds,quantity-breaks/Offer}', '{\"enabled\":false}'::jsonb, true) where id = '" + THEME + "';"),
    ("breaks: all products, picker off", "wlmouse-chunhua-gaming-mouse-pad",
     deal_sql(3, "wlmouse-chunhua-gaming-mouse-pad", TIERS, TEXTS, 3, applies="all") + embed_sql({"showPicker": False, "corners": "large"})),
]


# EMI & offers cases: the app installed with test settings and made-up provider fields on the
# LOCAL store only. Snapmint's plans and Razorpay's banks come from a local fake (FAKE_EMI below):
# start Next and Rust with SNAPMINT_SCRIPT_BASE / RAZORPAY_API_BASE pointing at it (see
# `fake_emi_env`); without them those cases would call the real providers, so they are skipped.
def emi_sql(settings, embed=None):
    app = json.dumps(settings).replace("'", "''")
    state = json.dumps({"enabled": True, "settings": embed or {}}).replace("'", "''")
    return f"""
update store set apps = jsonb_set(jsonb_set(apps, '{{installed}}', (apps->'installed') || '["emi-pay-later"]'::jsonb), '{{settings,emi-pay-later}}', '{app}'::jsonb, true) where id = '{STORE}';
update theme set settings = jsonb_set(settings, '{{appEmbeds,emi-pay-later/Offers}}', '{state}'::jsonb, true) where id = '{THEME}';
"""


EMI_CASHFREE = {"enabled": ["cod", "cashfree"], "methods": [{"id": "emi", "on": True}], "providers": {"cashfree": {"appId": "test-app-id"}}}
EMI_BOTH = {
    "enabled": ["cod", "cashfree", "velocity"],
    "methods": [{"id": "emi", "on": True}],
    "providers": {"cashfree": {"appId": "test-app-id"}, "velocity": {"merchantId": "test-merchant", "mode": "live", "emiType": "pay_in_4", "minOrderRupees": "1,000"}},
    "adjustments": {"velocity": {"type": "percent", "value": 2}},
}
EMI_LINE = {"providers": ["velocity", "cashfree"], "minPricePaise": 50000, "offersText": "Extra bank offers at checkout", "placements": {"offersLine": True}}
# The fake's answers: Snapmint's merchant script per merchant id, Razorpay's Methods per key id.
FAKE_EMI_PORT = 4697
SNAP_TERMS = [
    {"tenure": 3, "dpPercent": 25, "emiPercent": 25, "minAmount": 1500, "maxAmount": 200000},
    {"tenure": 6, "dpPercent": "0", "emiPercent": 17.5, "minAmount": 1000, "maxAmount": 200000},
    {"tenure": 9, "dpPercent": 10, "emiPercent": 10.25, "minAmount": 5000, "maxAmount": 150000},
]
FAKE_SNAPMINT = {"wcplans1": SNAP_TERMS, "wcplans2": SNAP_TERMS[:1]}
RZP_PLANS = {
    "HDFC": {"plans": {"3": 15, "6": 15, "12": 15.5}, "min_amount": 300000},
    "ICIC": {"plans": {"3": 13.5, "6": 0}},
    "HDFC_DC": {"plans": [{"duration": 3, "interest": 14}, {"duration": 6, "interest": 14}], "min_amount": 500000},
    "YESB": {"plans": {"3": 16, "6": 16, "9": 16}},
    "INDB": {"plans": {"6": 15}},
    "BARB": {"plans": {"3": 14}},
    "KKBK": {"plans": {"3": 15.99}, "min_amount": 250000},
    "AMEX": {"plans": {"3": 12, "6": 12}},
    "ZETA": {"plans": {"3": 18}},
}
FAKE_RAZORPAY = {"rzp_test_WCFAKE01": {"emi_plans": RZP_PLANS}, "rzp_test_WCFAKE02": {"emi_plans": {"SBIN": {"plans": {"3": 14, "6": 14}}}}}


def fake_emi_env():
    return {
        "SNAPMINT_SCRIPT_BASE": f"http://127.0.0.1:{FAKE_EMI_PORT}/snapmint/",
        "RAZORPAY_API_BASE": f"http://127.0.0.1:{FAKE_EMI_PORT}/razorpay/",
        "RAZORPAY_WIDGET_SRC": f"http://127.0.0.1:{FAKE_EMI_PORT}/razorpay/affordability.js",
    }


# A stand-in for Razorpay's affordability script (never the real one): draws a marked box.
FAKE_AFFORDABILITY = """window.RazorpayAffordabilitySuite = function (c) {
  this.render = function () {
    var el = document.getElementById('razorpay-affordability-widget');
    el.innerHTML = '<p data-fake-affordability>Fake Razorpay widget for ' + c.key + ' at ' + c.amount + '</p>';
  };
};"""


def start_fake_emi():
    """The local fake Snapmint and Razorpay answer on FAKE_EMI_PORT for this run."""
    import threading
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    from urllib.parse import parse_qs, urlparse

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_GET(self):
            u = urlparse(self.path)
            body, kind = None, "text/plain"
            if u.path.startswith("/snapmint/") and u.path[10:] in FAKE_SNAPMINT:
                plans = json.dumps(FAKE_SNAPMINT[u.path[10:]]).replace("\\", "\\\\").replace('"', '\\"')
                body, kind = f"window.SnapmintMerchant = {{ id: 1, plans: JSON.parse('{plans}') }};", "application/javascript"
            elif u.path == "/razorpay/affordability.js":
                body, kind = FAKE_AFFORDABILITY, "application/javascript"
            elif u.path == "/razorpay/methods":
                key = (parse_qs(u.query).get("key_id") or [""])[0]
                if key in FAKE_RAZORPAY:
                    body, kind = json.dumps(FAKE_RAZORPAY[key]), "application/json"
            if body is None:
                self.send_response(404)
                self.end_headers()
                return
            data = body.encode()
            self.send_response(200)
            self.send_header("content-type", kind)
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    try:
        srv = ThreadingHTTPServer(("127.0.0.1", FAKE_EMI_PORT), H)
    except OSError:
        return None
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


EMI_SNAP = {
    "enabled": ["cod", "snapmint"],
    "providers": {"snapmint": {"merchantId": " wcplans1 "}},
}
EMI_RZP = {
    "enabled": ["cod", "razorpay"],
    "methods": [{"id": "emi", "on": True}],
    "providers": {"razorpay": {"keyId": "rzp_test_WCFAKE01"}},
}
EMI_ALL = {
    "enabled": ["cod", "razorpay", "snapmint", "velocity", "cashfree"],
    "methods": [{"id": "emi", "on": True}],
    "providers": {
        "razorpay": {"keyId": "rzp_test_WCFAKE01"},
        "snapmint": {"merchantId": "wcplans1"},
        "cashfree": {"appId": "test-app-id"},
        "velocity": {"merchantId": "test-merchant", "mode": "live", "emiType": "pay_in_3"},
    },
    "adjustments": {"snapmint": {"type": "percent", "value": 2}},
}
EMI_NET_CASES = [
    ("emi: snapmint plans", "superglide-glass-mousepad-v2", EMI_SNAP, emi_sql({"providers": ["snapmint"], "minPricePaise": 50000, "snapmint": {"minOrderPaise": 50000}})),
    ("emi: snapmint estimate (no plans)", "superglide-glass-mousepad-v2", {**EMI_SNAP, "providers": {"snapmint": {"merchantId": "wcnoplans"}}}, emi_sql({"providers": ["snapmint"], "minPricePaise": 50000, "snapmint": {"minOrderPaise": 50000, "showDownPayment": False}})),
    ("emi: razorpay banks", "superglide-glass-mousepad-v2", EMI_RZP, emi_sql({"providers": ["razorpay"], "minPricePaise": 50000, "razorpay": {"minOrderPaise": 50000, "noCostMonths": [6, 3], "debit": False}})),
    ("emi: razorpay no banks (widget)", "superglide-glass-mousepad-v2", {**EMI_RZP, "providers": {"razorpay": {"keyId": "rzp_test_WCNOBANKS"}}}, emi_sql({"providers": ["razorpay"]})),
    ("emi: all four, fee, offers line", "wlmouse-chunhua-gaming-mouse-pad", EMI_ALL, emi_sql({"providers": ["cashfree", "velocity", "snapmint", "razorpay"], "minPricePaise": 50000, "snapmint": {"minOrderPaise": 50000}, "razorpay": {"minOrderPaise": 50000, "payLater": True}, "offersText": "Bank offers at checkout", "placements": {"offersLine": True}})),
    ("emi: snapmint + breaks", "wlmouse-chunhua-gaming-mouse-pad", EMI_SNAP, emi_sql({"providers": ["snapmint"], "minPricePaise": 50000, "snapmint": {"minOrderPaise": 50000}}) + BREAK_CASES[0][2]),
]
# The app's Offers card and tab (`productEmiDeals`): UPI price and bank offers, picked codes and
# automatic discounts (tagged rows under DEAL_ID, removed by the restore), free shipping from the
# local zones.
EMI_UPI = {**EMI_BOTH, "enabled": EMI_BOTH["enabled"] + ["manual"], "adjustments": {**EMI_BOTH["adjustments"], "manual": {"type": "percent", "value": -3}}}
OFFER_CODES = [f"{DEAL_ID}a1", f"{DEAL_ID}a2", f"{DEAL_ID}a3"]


def offers_sql(handle):
    """Discounts for the Offers tab on `handle`: three codes (one ended), automatic ones."""
    prod = f"(select id from product where handle = '{handle}')"
    coll = f"(select jsonb_build_array(collection_id::text) from collection_product where product_id = {prod} order by collection_id limit 1)"
    return f"""
insert into discount (id, store_id, title, kind, code, method, value, min_subtotal_paise, min_quantity, applies_to, applies_to_ids, type, status, ends_at, product_values, managed_by, customer_eligibility, usage_limit, used_count)
values
  ('{DEAL_ID}a1', '{STORE}', 'Ten off', 'code', 'SAVE10', 'percent', 1000, 500000, null, 'all', '[]', 'order', 'active', null, null, null, 'all', null, 0),
  ('{DEAL_ID}a2', '{STORE}', 'Flat', 'code', 'FLAT500', 'fixed', 50000, null, 2, 'all', '[]', 'products', 'active', null, null, null, 'all', null, 0),
  ('{DEAL_ID}a3', '{STORE}', 'Ended', 'code', 'OLD20', 'percent', 2000, null, null, 'all', '[]', 'order', 'active', '2026-01-01T00:00:00Z', null, null, 'all', null, 0),
  ('{DEAL_ID}a4', '{STORE}', 'Collection', 'automatic', null, 'percent', 1250, null, null, 'collections', {coll}, 'products', 'active', null, null, null, 'all', null, 0),
  ('{DEAL_ID}a5', '{STORE}', 'Own price', 'automatic', null, 'fixed', 10000, null, null, 'products', jsonb_build_array({prod}::text), 'products', 'active', null, jsonb_build_object({prod}::text, 25000), null, 'all', null, 0),
  ('{DEAL_ID}a6', '{STORE}', 'Ship', 'automatic', null, 'free_shipping', 0, 0, null, 'all', '[]', 'shipping', 'active', null, null, null, 'all', null, 0),
  ('{DEAL_ID}a7', '{STORE}', 'VIP', 'automatic', null, 'percent', 3000, null, null, 'all', '[]', 'order', 'active', null, null, null, 'segments', null, 0),
  ('{DEAL_ID}a8', '{STORE}', 'Used up', 'automatic', null, 'percent', 3000, null, null, 'all', '[]', 'order', 'active', null, null, null, 'all', 5, 5),
  ('{DEAL_ID}a9', '{STORE}', 'App tier', 'automatic', null, 'percent', 3000, null, null, 'all', '[]', 'order', 'active', null, null, 'cart-drawer', 'all', null, 0);
"""


OFFERS_ALL = {"payment": True, "bankOffers": [{"title": " 10% off with HDFC cards ", "detail": "Up to ₹1,500"}, {"title": "", "detail": "dropped"}, {"title": "Axis <b>& more"}], "discounts": True, "codeIds": OFFER_CODES + [OFFER_CODES[0]], "freeShipping": True}
EMI_OFFER_CASES = [
    ("emi offers: UPI + bank offers", "superglide-glass-mousepad-v2", EMI_UPI, emi_sql({**EMI_LINE, "offers": {"payment": True, "bankOffers": OFFERS_ALL["bankOffers"]}})),
    ("emi offers: codes + automatic", "superglide-glass-mousepad-v2", EMI_BOTH, emi_sql({**EMI_LINE, "offers": {"discounts": True, "codeIds": OFFER_CODES}}) + offers_sql("superglide-glass-mousepad-v2")),
    ("emi offers: free shipping (zones)", "wlmouse-chunhua-gaming-mouse-pad", EMI_BOTH, emi_sql({**EMI_LINE, "offers": {"freeShipping": True}})),
    ("emi offers: everything, UPI in offers", "superglide-glass-mousepad-v2", EMI_UPI, emi_sql({**EMI_LINE, "offers": OFFERS_ALL}) + offers_sql("superglide-glass-mousepad-v2")),
    ("emi offers: switches on, nothing to show", "wlmouse-chunhua-gaming-mouse-pad", EMI_BOTH, emi_sql({**EMI_LINE, "offers": {"payment": True, "discounts": True}})),
    ("emi offers: delivery app with no options", "wlmouse-chunhua-gaming-mouse-pad", EMI_BOTH,
     emi_sql({**EMI_LINE, "offers": {"freeShipping": True}}) + f"update store set apps = jsonb_set(apps, '{{installed}}', (apps->'installed') || '[\"delivery-options\"]'::jsonb) where id = '{STORE}';\n"),
]


EMI_CASES = [
    # (name, handle, payments, sql)
    ("emi: cashfree card EMI", "wlmouse-chunhua-gaming-mouse-pad", EMI_CASHFREE, emi_sql({"providers": ["cashfree"]})),
    ("emi: velocity + cashfree, fee, offers line", "superglide-glass-mousepad-v2", EMI_BOTH, emi_sql(EMI_LINE)),
    ("emi: embed not under the price", "wlmouse-chunhua-gaming-mouse-pad", EMI_BOTH, emi_sql(EMI_LINE, {"underPrice": False})),
    ("emi + breaks", "wlmouse-chunhua-gaming-mouse-pad", EMI_BOTH, emi_sql(EMI_LINE) + BREAK_CASES[0][2]),
]


# Reviews app cases: test reviews on one product (tagged, removed by the restore), the app installed.
def product_reviews_sql(handle, settings=None, published=True):
    app = json.dumps(settings or {}).replace("'", "''")
    status = "published" if published else "pending"
    return f"""
update store set apps = jsonb_set(jsonb_set(apps, '{{installed}}', (apps->'installed') || '["reviews"]'::jsonb), '{{settings,reviews}}', '{app}'::jsonb, true) where id = '{STORE}';
insert into review (id, store_id, product_id, rating, title, body, reviewer_name, status, verified_buyer, helpful_count, source, external_id, created_at)
select gen_random_uuid(), '{STORE}', p.id, v.rating, v.title, v.body, v.name, case when v.status = 'published' then '{status}' else v.status end, v.verified, v.helpful, 'judgeme', '{TAG}-p' || v.n, v.at::timestamptz
from (select id from product where handle = '{handle}') p,
  (values (1, 5, 'Love it', 'Smooth & "fast" <b>glide</b>.', 'Asha R.', 'published', true, 3, '2026-09-05T10:00:00Z'),
          (2, 4, '', 'Good pad, edges fray a bit', 'Ravi', 'published', false, 9, '2026-01-31T23:59:59Z'),
          (3, 2, 'Meh', 'Not for me </script>', 'Kim Lee', 'published', false, 0, '2026-03-01T00:00:00Z'),
          (4, 5, 'Pending', 'x', 'Zed', 'pending', false, 50, '2026-03-02T00:00:00Z'),
          (5, 3, 'Okay', 'Fine', 'Mo', 'published', true, 1, '2026-04-01T00:00:00Z'),
          (6, 5, 'Best', 'Best glass pad', 'Neha', 'published', true, 2, '2026-05-01T00:00:00Z'),
          (7, 1, 'Broke', 'Cracked on day 2', 'Dev', 'published', false, 4, '2026-06-01T00:00:00Z'))
  as v(n, rating, title, body, name, status, verified, helpful, at);
"""


# A product template holding only the buy box (the imported product template's Judge.me tab
# leaves an app-block slot, which hands the page back): a tagged suffix, removed by the restore.
BARE = "rs-parity"
BARE_ID = "01a2ffff-0000-7000-8000-000000000301"


def bare_template_sql(handle):
    return f"""
insert into theme_template (id, store_id, theme_id, template, suffix, sections)
select '{BARE_ID}', store_id, theme_id, 'product', '{BARE}',
  jsonb_set(sections, '{{content}}', (select jsonb_agg(x) from jsonb_array_elements(sections->'content') x where x->>'type' = 'MainProduct'))
from theme_template where theme_id = '{THEME}' and template = 'product' and suffix = '';
update product set template_suffix = '{BARE}' where handle = '{handle}';
"""


# Product videos: a tagged media row (a video with its smaller copy) placed first or last in a
# product's gallery, removed by the restore.
VIDEO_ID = "01a2ffff-0000-7000-8000-0000000004"


def video_sql(handle, first, n=1, compact=True):
    pos = "-1" if first else "(select coalesce(max(position), 0) + 1 from product_media where product_id = p.id)"
    small = f"'https://cdn.example.test/v/clip-{n}-small.mp4'" if compact else "null"
    return f"""
insert into media (id, store_id, url, alt, content_type, status, name, compact_url)
values ('{VIDEO_ID}{n}1', '{STORE}', 'https://cdn.example.test/v/clip-{n}.mp4', {('null' if n == 1 else "'Clip " + str(n) + "'")}, 'video/mp4', 'ready', 'clip-{n}.mp4', {small});
insert into product_media (id, store_id, product_id, media_id, position)
select '{VIDEO_ID}{n}2', '{STORE}', p.id, '{VIDEO_ID}{n}1', {pos} from product p where p.handle = '{handle}';
"""


VIDEO_CASES = [
    ("video: last in the gallery", "wlmouse-chunhua-gaming-mouse-pad", None, video_sql("wlmouse-chunhua-gaming-mouse-pad", False)),
    ("video: first, 12 variants", "superglide-glass-mousepad-v2", None, video_sql("superglide-glass-mousepad-v2", True, compact=False)),
    ("video: two videos, alt text", "dysphoria-aria-glasspad", None,
     video_sql("dysphoria-aria-glasspad", True, 1) + video_sql("dysphoria-aria-glasspad", False, 2)),
]


# Launch dates ahead: days out, so the countdown ("3d 0h") holds between the two fetches. The local
# copy has no launch dates of its own; the restore clears them on these products.
LAUNCH_HANDLES = ["wlmouse-chunhua-gaming-mouse-pad", "superglide-glass-mousepad-v2", "dysphoria-aria-glasspad"]


def launch_sql(handle, ahead="3 days 30 minutes"):
    return f"update product set launch_at = now() + interval '{ahead}' where handle = '{handle}';\n"


LAUNCH_CASES = [
    ("launch: 3 days ahead", "wlmouse-chunhua-gaming-mouse-pad", None, launch_sql("wlmouse-chunhua-gaming-mouse-pad")),
    ("launch: 12 variants + UPI", "superglide-glass-mousepad-v2", {"enabled": ["cod", "manual"], "adjustments": {"manual": {"type": "percent", "value": -3}}},
     launch_sql("superglide-glass-mousepad-v2", "40 days 2 hours")),
    ("launch + breaks + emi", "wlmouse-chunhua-gaming-mouse-pad", EMI_BOTH,
     emi_sql(EMI_LINE) + BREAK_CASES[0][2] + launch_sql("wlmouse-chunhua-gaming-mouse-pad")),
]


# Pre-orders outside a campaign: the product's own terms, a variant's override and the store's
# note and deposit policy. The local copy has none: the restore puts these columns, the overrides
# and `store.preorder` back to what the snapshot holds (all defaults today). A fixed ship date
# keeps the structured data's `availabilityStarts` the same on both sides.
PREORDER_HANDLES = ["dysphoria-aria-glasspad", "superglide-glass-mousepad-v2", "es-saturn-pro-gaming-mousepad"]
CAMPAIGN_ID = "01a2ffff-0000-7000-8000-000000000501"
PREORDER_RESET = f"""
update product set preorder_enabled = false, preorder_ship_date = null, preorder_ships_in_days = null, preorder_limit = null,
  preorder_button_label = 'Pre-order', preorder_payment_mode = 'full', preorder_deposit_paise = null, preorder_deposit_percent = null,
  preorder_note = null, preorder_campaign_id = null where handle in ({",".join("'" + h + "'" for h in PREORDER_HANDLES)});
update variant set preorder_override = null where product_id in (select id from product where handle in ({",".join("'" + h + "'" for h in PREORDER_HANDLES)}));
delete from preorder_campaign where id = '{CAMPAIGN_ID}';
"""


def preorder_sql(handle, **cols):
    sets = ", ".join(f"preorder_{k} = {v}" for k, v in {"enabled": "true", **cols}.items())
    return f"update product set {sets} where handle = '{handle}';\n"


def sold_out_override(handle, override, nth=1):
    # The nth sold-out variant (by position) gets `override`.
    return f"""update variant set preorder_override = {lit(override)} where id = (
  select v.id from variant v join product p on p.id = v.product_id
  left join (select variant_id, sum(on_hand) oh, sum(reserved) r from inventory_level where fulfils_online group by variant_id) ss on ss.variant_id = v.id
  where p.handle = '{handle}' and v.archived_at is null and not v.hidden_on_store and v.track_inventory and coalesce(ss.oh, 0) - coalesce(ss.r, 0) <= 0
  order by v.position offset {nth - 1} limit 1);
"""


def store_preorder_sql(settings):
    return f"update store set preorder = {lit(settings)} where id = '{STORE}';\n"


PREORDER_CASES = [
    ("pre-order: sold out, date + month note", "dysphoria-aria-glasspad", None,
     preorder_sql("dysphoria-aria-glasspad", ship_date="'2027-02-14 10:00:00+00'", note="'Arrives around the end of {ship_month}. Pre-orders cannot be cancelled.'")),
    ("pre-order: 12 variants, deposit kept", "superglide-glass-mousepad-v2", {"enabled": ["cod", "manual"], "adjustments": {"manual": {"type": "percent", "value": -3}}},
     preorder_sql("superglide-glass-mousepad-v2", ship_date="'2027-03-01 18:45:00+00'", payment_mode="'percentage'", deposit_percent="25", limit="5")
     + store_preorder_sql({"unpaidAction": "cancel_keep", "payWithinDays": 7, "note": "Ships by {ship_date}."})),
    ("pre-order: 20 days, fixed, one not allowed", "es-saturn-pro-gaming-mousepad", None,
     preorder_sql("es-saturn-pro-gaming-mousepad", ships_in_days="20", payment_mode="'fixed'", deposit_paise="50000", button_label="'Reserve yours'")
     + sold_out_override("es-saturn-pro-gaming-mousepad", {"enabled": False}) + sold_out_override("es-saturn-pro-gaming-mousepad", {"limit": 2}, 2)),
    ("pre-order: own label, no note", "dysphoria-aria-glasspad", None,
     preorder_sql("dysphoria-aria-glasspad", button_label="'Pre-order now'")
     + sold_out_override("dysphoria-aria-glasspad", {"buttonLabel": "Reserve <1>", "paymentMode": "fixed", "depositPaise": 30000, "shipDate": "2027-01-20"})),
    ("pre-order + emi", "dysphoria-aria-glasspad", EMI_BOTH,
     emi_sql(EMI_LINE) + preorder_sql("dysphoria-aria-glasspad", note="'Pre-orders ship in order.'")),
    ("pre-order + launch ahead", "dysphoria-aria-glasspad", None,
     preorder_sql("dysphoria-aria-glasspad", ship_date="'2027-02-14 10:00:00+00'", note="'Soon.'") + launch_sql("dysphoria-aria-glasspad")),
    ("pre-order: bare campaign", "dysphoria-aria-glasspad", None,
     f"insert into preorder_campaign (id, store_id, name) values ('{CAMPAIGN_ID}', '{STORE}', 'rs parity');\n"
     + preorder_sql("dysphoria-aria-glasspad", campaign_id=f"'{CAMPAIGN_ID}'")),
    # A campaign's badge, price after its discount, colours, button, note and deposit; the
    # product keeps its own shipping.
    ("pre-order: campaign with design, discount and deposit", "superglide-glass-mousepad-v2", None,
     f"""insert into preorder_campaign (id, store_id, name, ships_in_days, "limit", payment_mode, deposit_percent, discount_type, discount_value, content, design)
values ('{CAMPAIGN_ID}', '{STORE}', 'rs parity', 30, 4, 'percentage', 20, 'percentage', 15,
 {lit({"buttonText": " Reserve <early> ", "badgeText": "Early bird", "productNote": "Batch ships by {ship_month}."})},
 {lit({"buttonBackground": "#112233", "buttonText": " #ffffff ", "badgeBackground": "not-a-colour", "badgeText": "#abc"})});
"""
     + preorder_sql("superglide-glass-mousepad-v2", campaign_id=f"'{CAMPAIGN_ID}'", ship_date="'2027-03-01 18:45:00+00'", own="array['shipping']")),
    ("pre-order: campaign fixed off, product keeps button and payment", "es-saturn-pro-gaming-mousepad", None,
     f"""insert into preorder_campaign (id, store_id, name, ship_date, payment_mode, deposit_paise, discount_type, discount_value, content, design)
values ('{CAMPAIGN_ID}', '{STORE}', 'rs parity', '2027-02-10 00:00:00+00', 'fixed', 40000, 'fixed', 30000,
 {lit({"buttonText": "Campaign button", "badgeText": "  "})}, {lit({"badgeBackground": "#000"})});
"""
     + preorder_sql("es-saturn-pro-gaming-mousepad", campaign_id=f"'{CAMPAIGN_ID}'", button_label="'Own button'", payment_mode="'full'", own="array['button','payment','note']", note="'Own note.'")),
]


REVIEW_CASES = [
    # (name, handle, payments, sql)
    ("reviews: stars + 5 reviews", "superglide-glass-mousepad-v2", None, product_reviews_sql("superglide-glass-mousepad-v2")),
    ("reviews: newest first", "wlmouse-chunhua-gaming-mouse-pad", None, product_reviews_sql("wlmouse-chunhua-gaming-mouse-pad", {"storefront": {"sort": "newest"}})),
    ("reviews: stars + graph, bare template", "superglide-glass-mousepad-v2", None,
     product_reviews_sql("superglide-glass-mousepad-v2") + bare_template_sql("superglide-glass-mousepad-v2")),
    ("reviews: newest, bare template", "wlmouse-chunhua-gaming-mouse-pad", None,
     product_reviews_sql("wlmouse-chunhua-gaming-mouse-pad", {"storefront": {"sort": "newest"}}) + bare_template_sql("wlmouse-chunhua-gaming-mouse-pad")),
    ("reviews: none published", "wlmouse-chunhua-gaming-mouse-pad", None, product_reviews_sql("wlmouse-chunhua-gaming-mouse-pad", published=False)),
    ("all three: breaks + emi + reviews", "wlmouse-chunhua-gaming-mouse-pad", EMI_BOTH,
     emi_sql(EMI_LINE) + BREAK_CASES[0][2] + product_reviews_sql("wlmouse-chunhua-gaming-mouse-pad")),
    ("all three, bare template", "wlmouse-chunhua-gaming-mouse-pad", EMI_BOTH,
     emi_sql(EMI_LINE) + BREAK_CASES[0][2] + product_reviews_sql("wlmouse-chunhua-gaming-mouse-pad") + bare_template_sql("wlmouse-chunhua-gaming-mouse-pad")),
]

# The widget in Waimers' own product template (its Judge.me tab leaves the reviews slot): more
# reviews than one page, a store reply and photos (tagged media rows, removed by the restore).
def review_extras_sql(handle):
    v = VIDEO_ID
    return f"""
insert into review (id, store_id, product_id, rating, title, body, reviewer_name, status, verified_buyer, helpful_count, source, external_id, created_at, reply)
select gen_random_uuid(), '{STORE}', p.id, v.rating, v.title, v.body, v.name, 'published', v.verified, v.helpful, 'judgeme', '{TAG}-x' || v.n, v.at::timestamptz, v.reply
from (select id from product where handle = '{handle}') p,
  (values (1, 4, 'Second pad', E'Bought two.\nBoth great.', ' émile D. ', true, 7, '2026-12-20T08:00:00Z', E'Thank you!\nTeam'),
          (2, 5, 'Photos', 'See the pics', 'Pooja S.', true, 6, '2026-12-01T08:00:00Z', null),
          (3, 3, '', 'Average', 'Tom', false, 5, '2025-11-01T08:00:00Z', null))
  as v(n, rating, title, body, name, verified, helpful, at, reply);
insert into media (id, store_id, url, alt, content_type, status, name, width, height, variants)
values ('{v}9a', '{STORE}', 'https://cdn.example.test/r/a.jpg', null, 'image/jpeg', 'ready', 'a.jpg', 1600, 1200,
        '{{"320": {{"avif": "https://cdn.example.test/r/a-320.avif", "webp": "https://cdn.example.test/r/a-320.webp"}}, "640": {{"avif": "https://cdn.example.test/r/a-640.avif", "webp": "https://cdn.example.test/r/a-640.webp"}}}}'::jsonb),
       ('{v}9b', '{STORE}', 'https://cdn.example.test/r/b.jpg', null, 'image/jpeg', 'ready', 'b.jpg', null, null, null),
       ('{v}9c', '{STORE}', 'https://cdn.example.test/r/c.jpg', null, 'image/jpeg', 'processing', 'c.jpg', null, null, null);
insert into review_media (id, store_id, review_id, media_id, position)
select gen_random_uuid(), '{STORE}', r.id, m.id, m.pos
from review r, (values ('{v}9a'::uuid, 1), ('{v}9b'::uuid, 0), ('{v}9c'::uuid, 2)) as m(id, pos)
where r.external_id = '{TAG}-x2';
"""


REVIEW_CASES += [
    ("reviews widget: nine reviews, reply, photos", "superglide-glass-mousepad-v2", None,
     product_reviews_sql("superglide-glass-mousepad-v2", {"whoCanReview": "anyone"}) + review_extras_sql("superglide-glass-mousepad-v2")),
    ("reviews widget: buyers only, signed out", "superglide-glass-mousepad-v2", None,
     product_reviews_sql("superglide-glass-mousepad-v2", {"whoCanReview": "verified", "storefront": {"sort": "highest"}}) + review_extras_sql("superglide-glass-mousepad-v2")),
    ("reviews widget: photos off, lowest first", "superglide-glass-mousepad-v2", None,
     product_reviews_sql("superglide-glass-mousepad-v2", {"whoCanReview": "anyone", "storefront": {"sort": "lowest", "showPhotos": False}}) + review_extras_sql("superglide-glass-mousepad-v2")),
    ("reviews widget + breaks", "wlmouse-chunhua-gaming-mouse-pad", None,
     product_reviews_sql("wlmouse-chunhua-gaming-mouse-pad") + BREAK_CASES[0][2]),
]


def visit_rows():
    return {t: sql(f"select coalesce(json_agg(t order by id), '[]') from {t} t")[0] for t in VISIT_TABLES}


def restore_visits(before):
    for t, rows in before.items():
        if sql(f"select coalesce(json_agg(t order by id), '[]') from {t} t")[0] == rows:
            continue
        keep = json.loads(rows)
        ids = ",".join("'" + str(r["id"]) + "'" for r in keep)
        # `not in (null)` matches nothing, so an empty table before means delete every row.
        gone = f"delete from {t} where id::text not in ({ids});" if ids else f"delete from {t};"
        q = rows.replace("'", "''")
        sql(
            f"""
{gone}
delete from {t} x using json_populate_recordset(null::{t}, '{q}'::json) s where x.id = s.id and row_to_json(x)::jsonb <> row_to_json(s)::jsonb;
insert into {t} select * from json_populate_recordset(null::{t}, '{q}'::json) s where not exists (select 1 from {t} x where x.id = s.id);
"""
        )


def snapshot():
    store = json.loads(sql(f"select row_to_json(t) from (select apps, preferences, payments, preorder from store where id='{STORE}') t")[0])
    theme = json.loads(sql(f"select row_to_json(t) from (select role, settings, updated_at, published_at from theme where id='{THEME}') t")[0])
    page = sql("select coalesce(template_suffix, '<null>') from page where handle='home'")[0]
    mains = sql(f"select id from theme where store_id='{STORE}' and role='main'")
    counts = sql(f"select (select count(*) from pixel_connection), (select count(*) from market), (select count(*) from market_region), (select count(*) from review), (select count(*) from review_media), (select count(*) from page), (select count(*) from discount), (select count(*) from quantity_break_deal), (select count(*) from catalog), (select count(*) from catalog_product), (select count(*) from catalog_price)")[0]
    prices = sql(f"select coalesce(json_agg(json_build_object('id', v.id, 'p', v.price_paise) order by v.id), '[]') from variant v join product p on p.id = v.product_id where p.handle = '{NO_PRICE}'")[0]
    handles = ",".join("'" + h + "'" for h in PREORDER_HANDLES)
    preorder = sql(
        f"""select coalesce(json_agg(t order by t.handle), '[]') from (select p.handle, p.preorder_enabled, p.preorder_ship_date, p.preorder_ships_in_days,
  p.preorder_limit, p.preorder_button_label, p.preorder_payment_mode, p.preorder_deposit_paise, p.preorder_deposit_percent, p.preorder_note,
  p.preorder_campaign_id, p.launch_at, (select json_agg(v.preorder_override order by v.id) from variant v where v.product_id = p.id) overrides,
  (select count(*) from preorder_campaign) campaigns from product p where p.handle in ({handles})) t"""
    )[0]
    return {"store": store, "theme": theme, "page": page, "mains": mains, "counts": counts, "prices": prices, "preorder": preorder, "visits": visit_rows()}


def restore(s):
    t = s["theme"]
    sql(
        f"""
delete from pixel_connection where created_by = '{TAG}';
{MARKET_RESET}
delete from market_region where market_id in (select id from market where handle like '{TAG}%');
delete from market where handle like '{TAG}%';
delete from review where external_id like '{TAG}%';
delete from theme_template where id = '{BARE_ID}';
update product set template_suffix = null where template_suffix = '{BARE}';
delete from product_media where id::text like '{VIDEO_ID}%';
delete from media where id::text like '{VIDEO_ID}%';
update product set launch_at = null where handle in ({",".join("'" + h + "'" for h in LAUNCH_HANDLES)});
{PREORDER_RESET}
update store set preorder = {('null' if s['store']['preorder'] is None else lit(s['store']['preorder']))} where id = '{STORE}';
delete from page where id::text like '{POLICY_ID}%';
delete from discount where id::text like '{DEAL_ID}%';
update store set apps = {lit(s['store']['apps'])}, preferences = {lit(s['store']['preferences'])}, payments = {('null' if s['store']['payments'] is None else lit(s['store']['payments']))} where id = '{STORE}';
update theme set role = 'unpublished' where store_id = '{STORE}' and role = 'main' and id <> all('{{{",".join(s['mains'])}}}'::uuid[]);
update theme set role = '{t['role']}', settings = {lit(t['settings'])}, updated_at = '{t['updated_at']}',
  published_at = {('null' if t['published_at'] is None else "'" + t['published_at'] + "'")} where id = '{THEME}';
update page set template_suffix = {('null' if s['page'] == '<null>' else "'" + s['page'] + "'")} where handle = 'home';
"""
    )
    for v in json.loads(s["prices"]):
        sql(f"update variant set price_paise = {('null' if v['p'] is None else v['p'])} where id = '{v['id']}'")
    restore_visits(s["visits"])


def fetch(base, path, headers):
    req = urllib.request.Request(base + path, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            return r.status, dict(r.headers), r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read().decode("utf-8", "replace")


# `EDGE_BYPASS_COOKIES` / `NEUTRAL_COOKIES` (apps/storefront/src/lib/edge-cache.ts): a shared copy
# (no personal cookie) is drawn with `x-consent-pending: 1`.
BYPASS = {"wc_cart", "wc_cart_preview", "wc_customer", "wc_staff_as", "wc_market", "wc_access", "wc_theme_preview", "wc_rerender", "wc_plain", "wc_hono", "wc_portal_theme", "wc_ab", "theme", "recently_viewed"}
NEUTRAL = {"wc_consent", "wc_vid", "wc_ses", "wc_attr", "wc_mk", "wc_lk", "wc_ad_click", "wc_px_atc", "wc_px_purchases", "wc_ref", "wc_lref", "wc_chat", "wc_checkout", "wc_ckd", "wc_buy_now", "wc_ov", "wc_login_b", "wc_oauth", "wc_link", "wc_pk", "wc_tc", "wc_1tap", "wc_cart_refused", "wc_ra", "wc_rp"}


def personal(cookie):
    names = [c.split("=", 1)[0].strip() for c in cookie.split(";") if c.strip()]
    return any(n in BYPASS or (n not in NEUTRAL and n.startswith("wc_")) for n in names)


def norm(s):
    s = re.sub(r'nonce="[^"]*"', 'nonce="N"', s)
    s = re.sub(r"\b1[0-9]{12}\b", "TS", s)
    # "Ships in N days" is counted from each request's own clock: the seconds differ, by design.
    s = re.sub(r'("availabilityStarts":"\d{4}-\d\d-\d\dT\d\d:\d\d):\d\d\.\d{3}Z"', r'\1:SS"', s)
    return s


def hunks(a, b, limit=6):
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    out = []
    for op, i1, i2, j1, j2 in sm.get_opcodes():
        if op != "equal":
            out.append({"op": op, "rust": a[max(0, i1 - 80) : i2 + 80][:400], "next": b[max(0, j1 - 80) : j2 + 80][:400]})
    return out[:limit], len(out)


TRACKING = {"ga4": "G-ABC1234567", "gtm": "GTM-ABC123", "metaPixel": "123456789012345", "googleAds": "AW-123456789"}
WIDGET = {
    "background": "#112233",
    "textColour": "#ffeedd",
    "activatorIcon": "bubble",
    "activatorLabel": "Ask us <now>",
    "horizontal": "left",
    "vertical": "higher",
    "inheritFont": False,
    "activatorFontSize": 13,
    "borderRadius": 10,
}
CHATWOOT = {"baseUrl": "chat.example.com/app/accounts/3/dashboard", "websiteToken": "abcDEF123456", "consent": "marketing"}
UMAMI = {"url": "https://stats.example.com/umami/", "websiteId": "AAAAAAAA-1111-2222-3333-444444444444", "waitForConsent": False}
PIXELS = f"""
insert into pixel_connection (id, store_id, pixel_id, events, purchase_trigger, status, created_by, created_at)
values (gen_random_uuid(), '{STORE}', '111111111111111', array['PageView','AddToCart'], 'placed', 'active', '{TAG}', now() - interval '2 minutes'),
       (gen_random_uuid(), '{STORE}', '222222222222222', array['PageView'], 'paid', 'active', '{TAG}', now() - interval '1 minute'),
       (gen_random_uuid(), '{STORE}', '333333333333333', array['Purchase'], 'placed', 'paused', '{TAG}', now());
"""
MARKETS = f"""
insert into market (id, store_id, name, handle, is_primary, enabled, currency, locale, subfolder)
values ('01a2ffff-0000-7000-8000-000000000001', '{STORE}', 'India', '{TAG}-in', true, true, 'INR', 'en', null),
       ('01a2ffff-0000-7000-8000-000000000002', '{STORE}', 'UAE', '{TAG}-ae', false, true, 'AED', 'en', 'ae');
insert into market_region (id, store_id, market_id, country_code)
values (gen_random_uuid(), '{STORE}', '01a2ffff-0000-7000-8000-000000000001', 'IN'), (gen_random_uuid(), '{STORE}', '01a2ffff-0000-7000-8000-000000000002', 'AE');
"""

# The Reviews app's floating tab (drawn by the plain page itself, `reviews-tab.ts`): published
# reviews of a live product and a store review, one pending and one 2-star (left out at
# `minRating` 4), and the tab switched on in the theme.
def reviews_sql(settings):
    tab = json.dumps({"enabled": True, "settings": settings}).replace("'", "''")
    return f"""
insert into review (id, store_id, product_id, rating, title, body, reviewer_name, status, verified_buyer, source, external_id, featured, created_at)
select gen_random_uuid(), '{STORE}', p.id, v.rating, v.title, v.body, v.name, v.status, v.verified, 'judgeme', '{TAG}-' || v.n, v.featured, v.at::timestamptz
from (select id from product where status = 'active' order by handle limit 1) p,
  (values (1, 5, 'Love it', 'Smooth & "fast" <b>glide</b>.', 'asha  rao kumar', 'published', true, false, '2026-09-05T10:00:00Z'),
          (2, 4, '', '{'Long text. ' * 30}', 'Ravi', 'published', false, true, '2026-01-31T23:59:59Z'),
          (3, 2, 'Meh', 'Not for me', 'Kim Lee', 'published', false, false, '2026-03-01T00:00:00Z'),
          (4, 5, 'Pending', 'x', 'Zed', 'pending', false, false, '2026-03-02T00:00:00Z'))
  as v(n, rating, title, body, name, status, verified, featured, at);
insert into review (id, store_id, product_id, rating, title, body, reviewer_name, status, source, external_id, created_at)
values (gen_random_uuid(), '{STORE}', null, 5, 'Great shop', 'Fast delivery', 'Mo', 'published', 'judgeme', '{TAG}-store', '2026-11-11T11:11:11Z');
update theme set settings = jsonb_set(settings, '{{appEmbeds,reviews/FloatingTab}}', '{tab}'::jsonb, true) where id = '{THEME}';
"""


# Store policies (`/policies/<type>`, drawn plain only with STOREFRONT_PLAIN_MORE=1 on Next):
# rich text, a plain-text body with SEO fields, and a hidden one (a 404 both hand back). Fixed ids
# under POLICY_ID so the restore removes exactly these.
POLICY_ID = "01a2ffff-0000-7000-8000-0000000001"
RICH = {"root": {"type": "root", "children": [
    {"type": "heading", "tag": "h2", "children": [{"type": "text", "text": "Returns & refunds", "format": 0}]},
    {"type": "paragraph", "children": [{"type": "text", "text": "Within ", "format": 0}, {"type": "text", "text": "7 days", "format": 1}, {"type": "text", "text": " of <delivery>.", "format": 0}]},
    {"type": "list", "listType": "bullet", "tag": "ul", "children": [{"type": "listitem", "children": [{"type": "text", "text": "Unused", "format": 0}]}]},
    {"type": "paragraph", "children": [{"type": "link", "url": "https://example.com/a?b=1&c=2", "children": [{"type": "text", "text": "Ask us", "format": 0}]}]},
]}}
POLICIES = f"""
insert into page (id, store_id, handle, title, data, body, seo_title, seo_description, published_at, updated_at)
values ('{POLICY_ID}01', '{STORE}', 'refund-policy', 'Refund <policy>', '{{}}'::jsonb, {lit(RICH)}, null, null, now(), '2026-09-05T20:00:00Z'),
       ('{POLICY_ID}02', '{STORE}', 'privacy-policy', 'Privacy', '{{}}'::jsonb, {lit("We keep your data safe.\r\nNever sold.  Ever & always.")}, 'Our privacy', 'How we use data', now(), '2026-01-01T00:00:00Z'),
       ('{POLICY_ID}03', '{STORE}', 'terms-of-service', 'Terms', '{{}}'::jsonb, {lit("x")}, null, null, null, now());
"""
POLICY_PATHS = ["/policies/refund-policy", "/policies/privacy-policy", "/policies/terms-of-service", "/policies/shipping-policy"]


# What `marketHeaders` (apps/storefront/src/lib/markets.ts) sends for `/` in the India market of
# MARKETS above, on localhost.
MARKET_HEADERS = {
    "x-market-currency": "INR",
    "x-market-locale": "en",
    "x-market-prefix": "",
    "x-market-countries": "IN,AE",
    "x-market-own-countries": "IN",
    "x-market-country-currencies": "IN:INR,AE:AED",
    "x-market-languages": "en=/",
    "x-market-id": "01a2ffff-0000-7000-8000-000000000001",
    "x-market-country": "IN",
}


# Market prices in the buy box: the store's primary market made the UAE (AED, a manual rate,
# x99 rounding) or rupees with an adjustment, with and without a catalog that fixes one variant's
# price or leaves the product out. One country and one language: Next draws no Liquid market,
# but prices in the market's currency. Fixed ids under MARKET_CASE_ID / CATALOG_ID.
MARKET_CASE_ID = "01a2ffff-0000-7000-8000-000000000601"
CATALOG_ID = "01a2ffff-0000-7000-8000-000000000602"
MARKET_RESET = f"""
update market set catalog_id = null where id = '{MARKET_CASE_ID}';
delete from catalog_price where catalog_id = '{CATALOG_ID}';
delete from catalog_product where catalog_id = '{CATALOG_ID}';
delete from catalog where id = '{CATALOG_ID}';
delete from market_region where market_id = '{MARKET_CASE_ID}';
delete from market where id = '{MARKET_CASE_ID}';
"""


def market_sql(currency="AED", rate="0.0431", rounding="x99", bp=0, catalog=None, country="AE"):
    """catalog: (scope, catalog bp, include compare-at, chosen handles, {handle: (amount, compare)})."""
    out = f"""
insert into market (id, store_id, name, handle, is_primary, enabled, currency, locale, subfolder, manual_rate, rounding, price_adjustment_bp)
values ('{MARKET_CASE_ID}', '{STORE}', 'UAE', '{TAG}-case', true, true, '{currency}', 'en', null, {rate}, '{rounding}', {bp});
insert into market_region (id, store_id, market_id, country_code) values (gen_random_uuid(), '{STORE}', '{MARKET_CASE_ID}', '{country}');
"""
    if catalog:
        scope, cbp, include, chosen, prices = catalog
        out += f"""
insert into catalog (id, store_id, name, status, scope, price_adjustment_bp, include_compare_at, created_at, updated_at)
values ('{CATALOG_ID}', '{STORE}', 'UAE list', 'active', '{scope}', {cbp}, {str(include).lower()}, now(), now());
update market set catalog_id = '{CATALOG_ID}' where id = '{MARKET_CASE_ID}';
"""
        for h in chosen:
            out += f"insert into catalog_product (id, store_id, catalog_id, product_id, created_at) select gen_random_uuid(), '{STORE}', '{CATALOG_ID}', id, now() from product where handle = '{h}';\n"
        for h, (amount, compare) in prices.items():
            out += f"""insert into catalog_price (id, store_id, catalog_id, variant_id, currency, amount_minor, compare_at_minor, created_at)
select gen_random_uuid(), '{STORE}', '{CATALOG_ID}', v.id, '{currency}', {amount}, {compare}, now()
from variant v join product p on p.id = v.product_id where p.handle = '{h}' order by v.position, v.id limit 1;
"""
    return out


def market_headers(currency, country="AE"):
    """What `marketHeaders` sends for the market of `market_sql` (one country, one language)."""
    return {
        "x-market-currency": currency,
        "x-market-locale": "en",
        "x-market-prefix": "",
        "x-market-countries": country,
        "x-market-own-countries": country,
        "x-market-country-currencies": f"{country}:{currency}",
        "x-market-languages": "en=/",
        "x-market-id": MARKET_CASE_ID,
        "x-market-country": country,
    }


UPI = {"enabled": ["cod", "manual"], "adjustments": {"manual": {"type": "percent", "value": -3}}}
# (name, handle, payments, sql, rust headers)
MARKET_CASES = [
    ("market: AED x99, 12 variants, UPI hidden", "superglide-glass-mousepad-v2", UPI, market_sql(), market_headers("AED")),
    ("market: AED, catalog fixed price + compare-at", "superglide-glass-mousepad-v2", None,
     market_sql(catalog=("all", 500, True, [], {"superglide-glass-mousepad-v2": (19900, 24900)})), market_headers("AED")),
    ("market: AED, catalog hides compare-at", "dysphoria-aria-glasspad", None,
     market_sql(catalog=("all", 0, False, [], {})), market_headers("AED")),
    ("market: AED, not in the chosen catalog", "dysphoria-aria-glasspad", None,
     market_sql(catalog=("chosen", 0, True, ["superglide-glass-mousepad-v2"], {})), market_headers("AED")),
    ("market: rupees +10%", "es-saturn-pro-gaming-mousepad", UPI, market_sql(currency="INR", rate="null", rounding="none", bp=1000), market_headers("INR")),
    ("market: AED pre-order deposit", "es-saturn-pro-gaming-mousepad", None,
     market_sql() + preorder_sql("es-saturn-pro-gaming-mousepad", ships_in_days="20", payment_mode="'fixed'", deposit_paise="50000"), market_headers("AED")),
    # EMI hides abroad; at home in an adjusted rupee market its tiles stay at the rupee price.
    # Quantity breaks cards convert, except with a catalog's fixed price (Next's for now).
    ("market: AED, EMI on (hidden abroad)", EMI_CASES[1][1], EMI_CASES[1][2], market_sql() + EMI_CASES[1][3], market_headers("AED")),
    ("market: India +10%, EMI in rupees", EMI_CASES[1][1], EMI_CASES[1][2],
     market_sql(currency="INR", rate="null", rounding="none", bp=1000, country="IN") + EMI_CASES[1][3], market_headers("INR", "IN")),
    ("market: India, not in the chosen catalog, EMI", EMI_CASES[1][1], EMI_CASES[1][2],
     market_sql(currency="INR", rate="null", rounding="none", country="IN", catalog=("chosen", 0, True, ["dysphoria-aria-glasspad"], {})) + EMI_CASES[1][3],
     market_headers("INR", "IN")),
    ("market: AED, breaks convert", BREAK_CASES[0][1], None, market_sql() + BREAK_CASES[0][2], market_headers("AED")),
    ("market: JPY whole, breaks convert (amount savings)", BREAK_CASES[1][1], None,
     market_sql(currency="JPY", rate="1.79", rounding="whole") + BREAK_CASES[1][2], market_headers("JPY")),
    ("market: India +10%, breaks convert", BREAK_CASES[0][1], None,
     market_sql(currency="INR", rate="null", rounding="none", bp=1000, country="IN") + BREAK_CASES[0][2], market_headers("INR", "IN")),
    ("market: AED, breaks with a fixed price", BREAK_CASES[0][1], None,
     market_sql(catalog=("all", 0, True, [], {BREAK_CASES[0][1]: (19900, 24900)})) + BREAK_CASES[0][2], market_headers("AED")),
    ("market: JPY whole, breaks with a fixed price", BREAK_CASES[0][1], None,
     market_sql(currency="JPY", rate="1.79", rounding="whole", catalog=("all", 0, True, [], {BREAK_CASES[0][1]: (6500, 8000)})) + BREAK_CASES[0][2], market_headers("JPY")),
]
EMI_NET_CASES += [
    ("emi: snapmint + pre-order deposit", "es-saturn-pro-gaming-mousepad", EMI_SNAP,
     emi_sql({"providers": ["snapmint"], "minPricePaise": 50000, "snapmint": {"minOrderPaise": 50000}})
     + preorder_sql("es-saturn-pro-gaming-mousepad", ships_in_days="20", payment_mode="'fixed'", deposit_paise="50000")),
    ("emi: snapmint abroad (hidden)", "superglide-glass-mousepad-v2", EMI_SNAP,
     emi_sql({"providers": ["snapmint"], "minPricePaise": 50000}) + market_sql()),
]


def case_list(suffixes):
    """(name, apps installed extra, apps settings, prefs extra, sql, cookie, rust headers, suffix)"""
    out = [("base", [], {}, {}, "", "", {}, None)]
    out += [(f"template page.{s}", [], {}, {}, "", "", {}, s) for s in suffixes]
    out += [
        ("tracking ids", [], {}, {"tracking": TRACKING}, "", "", {}, None),
        ("inbox default", ["inbox"], {}, {}, "", "", {}, None),
        ("inbox widget", ["inbox"], {"inbox": {"widget": WIDGET}}, {}, "", "", {}, None),
        ("inbox off", ["inbox"], {"inbox": {"widget": {"enabled": False}}}, {}, "", "", {}, None),
        ("inbox + chatwoot", ["inbox", "chatwoot"], {"chatwoot": CHATWOOT}, {}, "", "", {}, None),
        ("chatwoot", ["chatwoot"], {"chatwoot": CHATWOOT}, {}, "", "", {}, None),
        ("chatwoot identify (guest)", ["chatwoot"], {"chatwoot": {**CHATWOOT, "hmacToken": "x", "consent": "necessary"}}, {}, "", "", {}, None),
        ("chatwoot cloud", ["chatwoot"], {"chatwoot": {"baseUrl": "https://www.chatwoot.com/x", "websiteToken": "tok_12345678"}}, {}, "", "", {}, None),
        ("umami", ["umami"], {"umami": UMAMI}, {}, "", "", {}, None),
        ("umami cloud", ["umami"], {"umami": {"url": "cloud.umami.is", "websiteId": "aaaaaaaa-1111-2222-3333-444444444444"}}, {}, "", "", {}, None),
        ("pixels", ["pixels"], {}, {"tracking": TRACKING}, PIXELS, "", {}, None),
        ("pixels, none", ["pixels"], {}, {"tracking": TRACKING}, "", "", {}, None),
        ("growthbook, no marker", ["growthbook"], {}, {}, "", "", {}, None),
        (
            "everything + consent cookie",
            ["inbox", "pixels", "umami", "chatwoot"],
            {"umami": UMAMI, "inbox": {"widget": WIDGET}},
            {"tracking": TRACKING, "customerPrivacy": {"bannerVersion": 2}},
            PIXELS,
            "wc_consent=a1m0.v1.t1700000000",
            {},
            None,
        ),
        (
            "everything + consent + theme cookie",
            ["inbox", "pixels", "umami", "chatwoot"],
            {"umami": UMAMI, "chatwoot": CHATWOOT},
            {"tracking": TRACKING},
            PIXELS,
            "wc_consent=a1m0.v1.t1700000000; theme=light",
            {},
            None,
        ),
        ("markets: pop-up", [], {}, {}, MARKETS, "", MARKET_HEADERS, None),
        ("markets: pop-up off", [], {}, {"markets": {"suggestMarket": False}}, MARKETS, "", MARKET_HEADERS, None),
        ("growthbook + marker, no consent", ["growthbook"], {}, {}, "", "wc_ab=1; wc_vid=aaaaaaaa-1111-2222-3333-444444444444", {}, None),
        ("reviews tab default", ["reviews"], {}, {}, reviews_sql({}), "", {}, None),
        ("reviews tab left, any rating, no product", ["reviews"], {}, {}, reviews_sql({"position": "left", "minRating": 1, "showProduct": False, "label": "Our <reviews>", "heading": "Fans"}), "", {}, None),
        ("reviews tab, no reviews shown", ["reviews"], {}, {}, reviews_sql({"minRating": 5}).replace("'published', true, false", "'hidden', true, false").replace("'Great shop', 'Fast delivery', 'Mo', 'published'", "'Great shop', 'Fast delivery', 'Mo', 'hidden'"), "", {}, None),
        ("growthbook set up + marker + consent", ["growthbook"], {"growthbook": {"apiHost": "cdn.growthbook.io", "clientKey": "sdk-abcd1234"}}, {}, "", "wc_ab=1; wc_vid=aaaaaaaa-1111-2222-3333-444444444444; wc_consent=a1m1.v1.t1700000000", {}, None),
    ]
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--path", default="/pages/home")
    ap.add_argument("--only", help="run cases whose name contains this")
    ap.add_argument("--keep", action="store_true", help="write every pair, equal ones too")
    ap.add_argument("--breaks-on", action="store_true", help="leave the quantity-breaks embed on (Waimers)")
    ap.add_argument("--products", action="store_true", help="product page cases only (Next with STOREFRONT_PLAIN_MORE=1)")
    ap.add_argument("--emi-net", action="store_true", help="add Snapmint/Razorpay cases: starts the fake; Next and Rust must run with fake_emi_env()")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    before = snapshot()
    print("before", json.dumps({k: v for k, v in before.items() if k != "theme"}), "theme", before["theme"]["role"], flush=True)
    suffixes = sql(f"select suffix from theme_template where theme_id='{THEME}' and template='page' and coalesce(suffix,'') <> '' order by suffix")
    results = []
    try:
        base_apps = before["store"]["apps"] or {}
        breaks = "true" if a.breaks_on else "false"
        if a.breaks_on and "quantity-breaks" not in (base_apps.get("installed") or []):
            raise RuntimeError("--breaks-on needs the quantity-breaks app installed")
        base_prefs = before["store"]["preferences"] or {}
        sql(
            f"""
update theme set role = 'unpublished' where store_id = '{STORE}' and role = 'main';
update theme set role = 'main', settings = jsonb_set(settings, '{{appEmbeds,quantity-breaks/Offer}}', '{{"enabled":{breaks}}}'::jsonb, true) where id = '{THEME}';
"""
        )
        for name, extra, settings, prefs, extra_sql, cookie, rh, suffix in ([] if a.products else case_list(suffixes)):
            if a.only and a.only not in name:
                continue
            apps = {
                **base_apps,
                "installed": list(dict.fromkeys((base_apps.get("installed") or []) + extra)),
                "settings": {**(base_apps.get("settings") or {}), **settings},
            }
            p = {**base_prefs, "delivery": {**(base_prefs.get("delivery") or {}), "plainHtml": True}, **prefs}
            sql(
                f"""
delete from pixel_connection where created_by = '{TAG}';
{MARKET_RESET}
delete from market_region where market_id in (select id from market where handle like '{TAG}%');
delete from market where handle like '{TAG}%';
delete from review where external_id like '{TAG}%';
update store set apps = {lit(apps)}, preferences = {lit(p)} where id = '{STORE}';
update page set template_suffix = {('null' if suffix is None else "'" + suffix + "'")} where handle = 'home';
{extra_sql}
"""
            )
            nh = {"Cookie": cookie} if cookie else {}
            ns, nhd, nb = fetch(NEXT, a.path, nh)
            plain = nhd.get("x-storefront-render") == "plain"
            r_headers = {"Host": HOST, **nh, **rh}
            if not personal(cookie):
                r_headers["x-consent-pending"] = "1"
            rs, rhd, rb = fetch(RUST, a.path, r_headers)
            row = {"case": name, "next": ns, "next_plain": plain, "next_skip": nhd.get("x-plain-skip-reason", ""), "rust": rs, "rust_skip": rhd.get("x-plain-skip-reason", "")}
            if plain and rs == 200:
                x, y = norm(rb), norm(nb)
                row["equal"] = x == y
                if x != y:
                    row["hunks"], row["hunk_count"] = hunks(x, y)
                if x != y or a.keep:
                    safe = re.sub(r"[^\w.-]", "_", name)
                    for side, body in (("rust", rb), ("next", nb)):
                        with open(os.path.join(a.out, f"{safe}.{side}.html"), "w", encoding="utf-8") as f:
                            f.write(body)
            results.append(row)
            print(f"{name:34} next {ns} {'plain' if plain else 'react:' + row['next_skip']:18} rust {rs} {row['rust_skip']:18} {'EQUAL' if row.get('equal') else ('DIFF ' + str(row.get('hunk_count'))) if 'equal' in row else '-'}", flush=True)
        if a.products:
            p = {**base_prefs, "delivery": {**(base_prefs.get("delivery") or {}), "plainHtml": True}}
            upi = {"enabled": ["cod", "manual"], "adjustments": {"manual": {"type": "percent", "value": -3}}}
            panels = f"""insert into page (id, store_id, handle, title, data, body, published_at, updated_at)
values ('{POLICY_ID}11', '{STORE}', 'refund-policy', 'Refunds', '{{}}'::jsonb, {lit("x")}, now(), now()),
       ('{POLICY_ID}12', '{STORE}', 'shipping-policy', 'Shipping', '{{}}'::jsonb, {lit("y")}, now(), now());"""
            setups = [(f"product {h}", h, None, "") for h in PRODUCTS] + [
                ("product UPI price + policy panels", PRODUCTS[0], upi, panels),
                ("product 12 variants + UPI", PRODUCTS[1], upi, ""),
            ] + [(name, handle, None, q) for name, handle, q in BREAK_CASES] + EMI_CASES + EMI_OFFER_CASES + REVIEW_CASES + VIDEO_CASES + LAUNCH_CASES + PREORDER_CASES + [c[:4] for c in MARKET_CASES] + (EMI_NET_CASES if a.emi_net else [])
            fake = start_fake_emi() if a.emi_net else None
            if a.emi_net and fake is None:
                print("fake EMI port busy: is another run going?", flush=True)
            rust_headers = {c[0]: c[4] for c in MARKET_CASES}
            rust_headers["emi: snapmint abroad (hidden)"] = market_headers("AED")
            for name, handle, payments, extra_sql in setups:
                if a.only and a.only not in name:
                    continue
                sql(
                    f"""update store set apps = {lit(base_apps)}, preferences = {lit(p)}, payments = {('null' if payments is None else lit(payments))} where id = '{STORE}';
delete from page where id::text like '{POLICY_ID}%';
delete from discount where id::text like '{DEAL_ID}%';
delete from review where external_id like '{TAG}%';
delete from theme_template where id = '{BARE_ID}';
update product set template_suffix = null where template_suffix = '{BARE}';
delete from product_media where id::text like '{VIDEO_ID}%';
delete from media where id::text like '{VIDEO_ID}%';
update product set launch_at = null where handle in ({",".join("'" + h + "'" for h in LAUNCH_HANDLES)});
{PREORDER_RESET}
{MARKET_RESET}
update store set preorder = {('null' if before['store']['preorder'] is None else lit(before['store']['preorder']))} where id = '{STORE}';
update theme set settings = {lit(before['theme']['settings'])} where id = '{THEME}';
update variant set price_paise = null where product_id = (select id from product where handle = '{NO_PRICE}');
{extra_sql}"""
                )
                path = f"/products/{handle}"
                ns, nhd, nb = fetch(NEXT, path, {})
                rs, rhd, rb = fetch(RUST, path, {"Host": HOST, "x-consent-pending": "1", **rust_headers.get(name, {})})
                plain = nhd.get("x-storefront-render") == "plain"
                if a.keep and plain and rs != 200:
                    with open(os.path.join(a.out, re.sub(r"[^\w.-]", "_", name) + ".next.html"), "w", encoding="utf-8") as f:
                        f.write(nb)
                row = {"case": name, "next": ns, "next_plain": plain, "next_skip": nhd.get("x-plain-skip-reason", ""), "rust": rs, "rust_skip": rhd.get("x-plain-skip-reason", "")}
                if plain and rs == 200:
                    x, y = norm(rb), norm(nb)
                    row["equal"] = x == y
                    if x != y:
                        row["hunks"], row["hunk_count"] = hunks(x, y)
                    if x != y or a.keep:
                        safe = re.sub(r"[^\w.-]", "_", name)
                        for side, body in (("rust", rb), ("next", nb)):
                            with open(os.path.join(a.out, f"{safe}.{side}.html"), "w", encoding="utf-8") as f:
                                f.write(body)
                results.append(row)
                print(f"{name:34} next {ns} {'plain' if plain else 'react:' + row['next_skip']:18} rust {rs} {row['rust_skip']:18} {'EQUAL' if row.get('equal') else ('DIFF ' + str(row.get('hunk_count'))) if 'equal' in row else '-'}", flush=True)
        if not a.products and (not a.only or "polic" in a.only):
            p = {**base_prefs, "delivery": {**(base_prefs.get("delivery") or {}), "plainHtml": True}}
            sql(f"update store set apps = {lit(base_apps)}, preferences = {lit(p)} where id = '{STORE}'; update page set template_suffix = null where handle = 'home'; delete from page where id::text like '{POLICY_ID}%'; {POLICIES}")
            for path in POLICY_PATHS:
                ns, nhd, nb = fetch(NEXT, path, {})
                rs, rhd, rb = fetch(RUST, path, {"Host": HOST, "x-consent-pending": "1"})
                plain = nhd.get("x-storefront-render") == "plain"
                row = {"case": f"policy {path}", "next": ns, "next_plain": plain, "next_skip": nhd.get("x-plain-skip-reason", ""), "rust": rs, "rust_skip": rhd.get("x-plain-skip-reason", "")}
                if plain and rs == 200:
                    x, y = norm(rb), norm(nb)
                    row["equal"] = x == y
                    if x != y:
                        row["hunks"], row["hunk_count"] = hunks(x, y)
                    if x != y or a.keep:
                        safe = re.sub(r"[^\w.-]", "_", path)
                        for side, body in (("rust", rb), ("next", nb)):
                            with open(os.path.join(a.out, f"{safe}.{side}.html"), "w", encoding="utf-8") as f:
                                f.write(body)
                results.append(row)
                print(f"{'policy ' + path:34} next {ns} {'plain' if plain else 'react:' + row['next_skip']:18} rust {rs} {row['rust_skip']:18} {'EQUAL' if row.get('equal') else ('DIFF ' + str(row.get('hunk_count'))) if 'equal' in row else '-'}", flush=True)
        if a.breaks_on and not a.products:
            # Waimers-like product pages: Quantity breaks on, then EMI offers on, then the Reviews
            # app with its tab and reviews. Where the buy box lacks a part (`main-product:<why>`)
            # both hand back; where Next draws it plain, Rust must draw the same bytes.
            handle = sql("select handle from product where status = 'active' order by handle limit 1")[0]
            path = f"/products/{handle}"
            p = {**base_prefs, "delivery": {**(base_prefs.get("delivery") or {}), "plainHtml": True}}
            setups = [
                ("breaks on", [], ""),
                ("breaks + EMI on", ["emi-pay-later"], f"""update theme set settings = jsonb_set(settings, '{{appEmbeds,emi-pay-later/Offers}}', '{{"enabled":true}}'::jsonb, true) where id = '{THEME}';"""),
                ("breaks + EMI + reviews on", ["emi-pay-later", "reviews"], reviews_sql({}) + f"""update theme set settings = jsonb_set(settings, '{{appEmbeds,emi-pay-later/Offers}}', '{{"enabled":true}}'::jsonb, true) where id = '{THEME}';"""),
            ]
            for name, extra, extra_sql in setups:
                apps = {**base_apps, "installed": list(dict.fromkeys((base_apps.get("installed") or []) + extra))}
                sql(f"delete from review where external_id like '{TAG}%'; update store set apps = {lit(apps)}, preferences = {lit(p)} where id = '{STORE}'; {extra_sql}")
                ns, nhd, nb = fetch(NEXT, path, {})
                rs, rhd, rb = fetch(RUST, path, {"Host": HOST, "x-consent-pending": "1"})
                plain = nhd.get("x-storefront-render") == "plain"
                row = {"case": f"product ({name})", "next": ns, "next_plain": plain, "next_skip": nhd.get("x-plain-skip-reason", ""), "rust": rs, "rust_skip": rhd.get("x-plain-skip-reason", ""), "rust_handed_back": rs == 404 and bool(rhd.get("x-plain-skip-reason"))}
                # Next draws the product plain only with STOREFRONT_PLAIN_MORE=1 and no box app
                # it lacks; then the two must be equal, else Rust must hand back too.
                if plain and rs == 200:
                    row["equal"] = norm(rb) == norm(nb)
                verdict = ("EQUAL" if row["equal"] else "DIFF") if "equal" in row else ("handed back" if row["rust_handed_back"] else "RUST DREW IT")
                results.append(row)
                print(f"{'product (' + name + ')':34} next {ns} {'plain' if plain else 'react:' + row['next_skip']:18} rust {rs} {row['rust_skip']:18} {verdict}", flush=True)
    finally:
        restore(before)
        after = snapshot()
        same = json.dumps(after, sort_keys=True) == json.dumps(before, sort_keys=True)
        print("restored", "exactly" if same else "DIFFERENT", flush=True)
        if not same:
            print("before", json.dumps(before)[:2000])
            print("after ", json.dumps(after)[:2000])
    with open(os.path.join(a.out, "whole.json"), "w", encoding="utf-8") as f:
        json.dump(results, f, indent=1)
    eq = sum(1 for r in results if r.get("equal"))
    print(f"\nwhole documents equal {eq}/{sum(1 for r in results if 'equal' in r)} (cases {len(results)})")


if __name__ == "__main__":
    sys.exit(main())
