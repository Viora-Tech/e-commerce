"""Blocks theme product and collection pages in subfolder markets (`/ae/products/x`): Rust's
whole page against Next's React page, compared like `own_pages.py --blocks --whole`.

Puts the LOCAL database in a test state and puts every touched row back exactly:
- the Blocks theme (`own_pages.BLOCKS_THEME`) live;
- three subfolder markets beside the store's India market (fixed ids, `whole.TAG` handles):
  `/ae` AED at a manual rate with x99 rounding; `/en-us` USD with an "all products" catalog that
  fixes one variant's price and hides compare-at prices; `/np` rupees +10%; and `/sg` SGD with a
  "chosen products" catalog that sells two products only.

Run with Next on :3100 (React pages: no `STOREFRONT_RS_URL`) and Rust on :4620
(`RS_ALLOW_UNSIGNED=1`, no `RS_PAGES_FORCE`):

    python apps/storefront-rs/tools/page_parity/market_pages.py --out <dir> [--only <words>]

Rust gets the path with the prefix (it picks the market itself, unsigned) and the `x-market-*`
headers Next's proxy would set (`marketHeaders` in apps/storefront/src/lib/markets.ts), plus
`x-rs-page: 1` as the proxy sends for `STOREFRONT_RS_PAGES`. Never point it at anything but the
local Docker database.

`--deals`: product pages with live-like Quantity breaks deals (the EMI app on with cards off and
the Quantity breaks embed on, as on Waimers) instead.
"""

import argparse
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import own_pages  # noqa: E402
import whole  # noqa: E402

BASE = "01a2ffff-0000-7000-8000-0000000007"
MARKETS = [
    # (id suffix, subfolder, currency, manual rate, rounding, adjustment bp, countries)
    ("01", "ae", "AED", "0.0431", "x99", 0, ["AE"]),
    ("02", "en-us", "USD", "0.0118", "whole", 0, ["US"]),
    ("03", "np", "INR", "null", "none", 1000, ["NP"]),
    ("04", "sg", "SGD", "0.0157", "none", 0, ["SG"]),
]
CAT_US = BASE + "11"
CAT_SG = BASE + "12"
FIXED = "es2-esports-mousepad-3mm"
CHOSEN = ["superglide-glass-mousepad-v2", "es2-esports-mousepad-3mm"]


def setup_sql():
    out = []
    for n, sub, cur, rate, rounding, bp, countries in MARKETS:
        out.append(
            f"insert into market (id, store_id, name, handle, is_primary, enabled, currency, locale, subfolder, manual_rate, rounding, price_adjustment_bp) "
            f"values ('{BASE}{n}', '{whole.STORE}', 'MK {sub}', '{whole.TAG}-mk-{sub}', false, true, '{cur}', 'en', '{sub}', {rate}, '{rounding}', {bp});"
        )
        for c in countries:
            out.append(f"insert into market_region (id, store_id, market_id, country_code) values (gen_random_uuid(), '{whole.STORE}', '{BASE}{n}', '{c}');")
    out.append(
        f"""
insert into catalog (id, store_id, name, status, scope, price_adjustment_bp, include_compare_at, created_at, updated_at)
values ('{CAT_US}', '{whole.STORE}', 'MK US list', 'active', 'all', 0, false, now(), now()),
       ('{CAT_SG}', '{whole.STORE}', 'MK SG list', 'active', 'chosen', 0, true, now(), now());
update market set catalog_id = '{CAT_US}' where id = '{BASE}02';
update market set catalog_id = '{CAT_SG}' where id = '{BASE}04';
insert into catalog_price (id, store_id, catalog_id, variant_id, currency, amount_minor, compare_at_minor, created_at)
select gen_random_uuid(), '{whole.STORE}', '{CAT_US}', v.id, 'USD', 1999, 2499, now()
from variant v join product p on p.id = v.product_id where p.handle = '{FIXED}' order by v.position, v.id limit 1;
"""
    )
    for h in CHOSEN:
        out.append(f"insert into catalog_product (id, store_id, catalog_id, product_id, created_at) select gen_random_uuid(), '{whole.STORE}', '{CAT_SG}', id, now() from product where handle = '{h}';")
    return "\n".join(out)


TEARDOWN = f"""
update market set catalog_id = null where id::text like '{BASE}%';
delete from catalog_price where catalog_id in ('{CAT_US}', '{CAT_SG}');
delete from catalog_product where catalog_id in ('{CAT_US}', '{CAT_SG}');
delete from catalog where id in ('{CAT_US}', '{CAT_SG}');
delete from market_region where market_id::text like '{BASE}%';
delete from market where id::text like '{BASE}%';
"""


def market_headers(prefix):
    """`marketHeaders` for the subfolder market at `prefix`, from `store_markets` as the proxy reads it."""
    rows = whole.sql(f"select row_to_json(m) from store_markets('{whole.STORE}') m")
    markets = [json.loads(r) for r in rows if r]
    live = [m for m in markets if m["enabled"] or m["is_primary"]]
    pick = next(m for m in live if m["subfolder"] == prefix.strip("/"))
    countries, seen = [], {}
    for m in live:
        cur = whole.sql(f"select currency from market where id = '{m['id']}'")[0]
        for c in m["countries"] or []:
            if c not in countries:
                countries.append(c)
            seen.setdefault(c, cur)
    cur = whole.sql(f"select currency from market where id = '{pick['id']}'")[0]
    langs = [pick["locale"], *(pick["locales"] or [])]
    lang_pairs = [f"{code}=/{pick['subfolder']}" if code == pick["locale"] else f"{code}=/{code}-{pick['subfolder'].split('-')[-1]}" for code in langs]
    return {
        "x-market-currency": cur,
        "x-market-locale": pick["locale"],
        "x-market-prefix": prefix,
        "x-market-countries": ",".join(countries),
        "x-market-own-countries": ",".join(pick["countries"] or []),
        "x-market-country-currencies": ",".join(f"{c}:{v}" for c, v in seen.items()),
        "x-market-languages": ",".join(lang_pairs),
        "x-market-id": pick["id"],
        "x-market-country": (pick["countries"] or [""])[0],
    }


def cases():
    big = own_pages.blocks_cases()[0][1]
    coll = [c[1] for c in own_pages.blocks_cases() if c[4]]
    prods = [c[1] for c in own_pages.product_cases() if c[4] and not c[5]]
    out = []
    for prefix in ["/ae", "/en-us", "/np", "/sg"]:
        for p in coll[:3] + [f"{big}?page=2", f"{big}?sort_by=price-ascending", f"{big}?filter.v.price.gte=1000&filter.v.price.lte=5000"]:
            path = p if p.startswith("/") else p
            out.append((f"{prefix} collection {path}", prefix + path))
        for p in prods:
            out.append((f"{prefix} product {p}", prefix + p))
    return out


def deal_cases():
    """`--deals`: live-like Quantity breaks deals with the EMI app on (cards off) and the
    Quantity breaks embed on, as on Waimers, in the converted and the fixed-price markets."""
    out = []
    for prefix in ["/ae", "/en-us", "/np"]:
        for name, path, _c, _o, _m, setup in own_pages.deal_cases()[:2]:
            out.append((f"{prefix} {name}", prefix + path, setup))
        # No deal on the product: the embeds alone change nothing in the market.
        out.append((f"{prefix} product: no deal, embeds on", f"{prefix}/products/superglide-glass-mousepad-v2", ""))
    # The deal on the product whose first variant has a fixed price in `/en-us`.
    out.append(("/en-us product: deal on a fixed-price product", f"/en-us/products/{FIXED}", whole.deal_sql(1, FIXED, whole.TIERS, whole.TEXTS, 2)))
    return out


EMBEDS = f"""
update store set apps = jsonb_set(coalesce(apps, '{{}}'::jsonb), '{{installed}}', (select to_jsonb(array(select distinct x from jsonb_array_elements_text(coalesce(apps->'installed', '[]'::jsonb) || '["emi-pay-later","quantity-breaks"]'::jsonb) x)))) where id = '{whole.STORE}';
update theme set settings = jsonb_set(jsonb_set(settings, '{{appEmbeds,emi-pay-later/Offers}}', '{{"enabled":true,"settings":{{"onCards":false,"underPrice":true}}}}'::jsonb, true), '{{appEmbeds,quantity-breaks/Offer}}', '{{"enabled":true,"settings":{{}}}}'::jsonb, true) where id = '{own_pages.BLOCKS_THEME}';
"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--only")
    ap.add_argument("--deals", action="store_true", help="Quantity breaks deal cases with the Waimers embeds on, instead of the plain pages")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    before = whole.snapshot()
    blocks_before = whole.sql(f"select row_to_json(t) from (select role, settings, updated_at, published_at from theme where id = '{own_pages.BLOCKS_THEME}') t")[0]
    results = []
    try:
        whole.sql(
            f"""
update theme set role = 'unpublished' where store_id = '{whole.STORE}' and role = 'main';
update theme set role = 'main' where id = '{own_pages.BLOCKS_THEME}';
{setup_sql()}
{EMBEDS if a.deals else ""}
"""
        )
        heads = {p: market_headers(p) for p in ["/ae", "/en-us", "/np", "/sg"]}
        listed = deal_cases() if a.deals else [(n, p, "") for n, p in cases()]
        for name, path, setup in listed:
            if a.only and a.only not in name:
                continue
            whole.sql(own_pages.PRODUCT_TEARDOWN if a.deals else "select 1")
            if setup:
                whole.sql(setup)
            prefix = "/" + path.split("/")[1]
            ns, nhd, nb = whole.fetch(whole.NEXT, path, {})
            rh = {"Host": whole.HOST, "x-consent-pending": "1", "x-rs-page": "1", **heads[prefix]}
            rs, rhd, rb = whole.fetch(whole.RUST, path, rh)
            skip = rhd.get("x-plain-skip-reason", "")
            row = {"case": name, "path": path, "next": ns, "rust": rs, "rust_skip": skip}
            safe = re.sub(r"[^\w.-]", "_", name)
            if rs == 200 and ns == 200:
                verdict, notes, head_same = own_pages.compare_whole(rb, nb)
                row.update(verdict=verdict, notes=notes, head_same=head_same)
            elif rs == 404 and skip:
                row["verdict"] = f"handed back ({skip})"
            else:
                row["verdict"] = f"STATUS next {ns} rust {rs}"
            for side, body in (("rust", rb), ("next", nb)):
                with open(os.path.join(a.out, f"{safe}.{side}.html"), "w", encoding="utf-8") as f:
                    f.write(body)
            results.append(row)
            print(f"{name:70} next {ns} rust {rs} {row['verdict']} {'' if row.get('head_same', True) else 'HEAD-DIFF'}", flush=True)
            for note in row.get("notes", []):
                print("   ", note[:900])
    finally:
        whole.sql(own_pages.PRODUCT_TEARDOWN)
        whole.sql(TEARDOWN)
        if blocks_before:
            b = json.loads(blocks_before)
            whole.sql(
                f"update theme set role = '{b['role']}', settings = {whole.lit(b['settings'])}, updated_at = '{b['updated_at']}', published_at = {('null' if b['published_at'] is None else repr(b['published_at']))} where id = '{own_pages.BLOCKS_THEME}';"
            )
        whole.restore(before)
        after = whole.snapshot()
        same = json.dumps(after, sort_keys=True) == json.dumps(before, sort_keys=True)
        print("restored", "exactly" if same else "DIFFERENT", flush=True)
    with open(os.path.join(a.out, "market_pages.json"), "w", encoding="utf-8") as f:
        json.dump(results, f, indent=1)
    drawn = [r for r in results if r["verdict"] in ("EQUAL", "DIFF")]
    print(f"\nequal {sum(1 for r in drawn if r['verdict'] == 'EQUAL')}/{len(drawn)} drawn; handed back {sum(1 for r in results if r['verdict'].startswith('handed'))}; other {sum(1 for r in results if r['verdict'].startswith('STATUS'))}")


if __name__ == "__main__":
    sys.exit(main())
