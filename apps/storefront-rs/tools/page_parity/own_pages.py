"""Our own React pages that Rust draws without a Next plain version: `/search`, `/cart`, and the
wishlist (which Rust hands back), checked against Next's React page.

Next has no plain HTML for these pages, so there is no byte-equal document to compare. What is
compared is the main section: the React page's server HTML for `MainSearch` / `MainCart`
against Rust's, both parsed into the same canonical form (tags, attributes sorted, text with
entities read, React's `<!-- -->` text markers, scripts and the plain page's island hooks
dropped). A collection page and `/collections` go through the same comparison first, as a
check of the method (their Rust sections are byte-equal with Next's plain writer already).
The heads' title, robots and canonical are printed side by side.

Run with Next on :3100 (React pages: no `STOREFRONT_PLAIN_MORE`) and Rust on :4620
(`RS_ALLOW_UNSIGNED=1`, no `RS_PAGES_FORCE`):

    python apps/storefront-rs/tools/page_parity/own_pages.py --out <dir>

`--blocks`: the collection pages on our native Blocks theme (`BLOCKS_THEME`, "Waimers native v2")
instead, made the live theme for the run: Rust's `blocks/` writer against React's
`BlocksMainCollection` section. The header and footer still have blocks Rust hands back, so
Rust must run in parity mode (`RS_PAGES_FORCE=1 RS_ALLOW_UNSIGNED=1`): the reasons go in
`x-rs-ignored` (printed) and the main section is compared.

Puts the LOCAL database in the state `whole.py` uses (the imported theme live, Storefront speed
on) and puts every touched row back exactly. Never point it at anything but the local Docker
database.
"""

import argparse
import json
import os
import re
import sys
from html.parser import HTMLParser

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import whole  # noqa: E402

# Island hooks the plain page adds for its small scripts (`COLLECTION_ISLAND`); React wires the
# same parts with event handlers instead.
HOOKS = {"data-filter-form", "data-sort-menu", "data-action", "data-keep", "data-drawer-close", "data-sort"}
DROP = {"script", "template", "style", "link"}
VOID = {"input", "img", "br", "hr", "meta", "link", "source", "path", "circle", "rect", "line", "polyline", "polygon"}


class Canon(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out = []
        self.skip = 0
        self.text = ""

    def flush(self):
        if self.text:
            self.out.append(("text", self.text))
            self.text = ""

    def handle_starttag(self, tag, attrs):
        if tag in DROP:
            if tag not in ("link",):
                self.skip += 1
            return
        if self.skip:
            return
        self.flush()
        kept = sorted((k, v or "") for k, v in attrs if k not in HOOKS)
        self.out.append(("open", tag, tuple(kept)))
        if tag in VOID:
            self.out.append(("close", tag))

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID and tag not in DROP and not self.skip:
            self.out.append(("close", tag))

    def handle_endtag(self, tag):
        if tag in DROP:
            if tag != "link":
                self.skip = max(0, self.skip - 1)
            return
        if self.skip or tag in VOID:
            return
        self.flush()
        self.out.append(("close", tag))

    def handle_data(self, data):
        if not self.skip:
            self.text += data

    def handle_comment(self, data):
        pass


def canon(html):
    p = Canon()
    p.feed(html)
    p.close()
    p.flush()
    return p.out


def section(doc, opener):
    """The first `<section ...>` whose opening tag is `opener`, to its matching `</section>`."""
    i = doc.find(opener)
    if i < 0:
        return None
    depth = 0
    for m in re.finditer(r"<section\b|</section>", doc[i:]):
        depth += 1 if m.group(0) == "<section" else -1
        if depth == 0:
            return doc[i : i + m.end()]
    return None


def graph(doc):
    """The search page's `SearchResultsPage` JSON-LD, wherever it sits."""
    return re.findall(r'<script type="application/ld\+json"[^>]*>(\{"@context":"https://schema.org","@type":"SearchResultsPage".*?)</script>', doc)


def head_bits(doc):
    title = re.search(r"<title>(.*?)</title>", doc, re.S)
    robots = re.search(r'<meta name="robots" content="([^"]*)"', doc)
    canonical = re.search(r'<link rel="canonical" href="([^"]*)"', doc)
    return {"title": title and title.group(1), "robots": robots and robots.group(1), "canonical": canonical and canonical.group(1)}


def show(tokens):
    out = []
    for t in tokens:
        if t[0] == "open":
            out.append("<" + t[1] + "".join(f' {k}="{v}"' for k, v in t[2]) + ">")
        elif t[0] == "close":
            out.append(f"</{t[1]}>")
        else:
            out.append(t[1])
    return out


def first_diff(a, b):
    for i, (x, y) in enumerate(zip(a, b)):
        if x != y:
            return i
    return min(len(a), len(b)) if len(a) != len(b) else None


SEARCH = '<section class="page-width py-10 md:py-12">'
CART = '<section class="section-cart page-width">'
COLLECTION = '<section class="section-collection page-width">'


BLOCKS_THEME = "01a27cd5-b3a9-7669-9bd1-c0b631c22f43"
BLOCKS_OPENER = 'data-slot="blocks-main-collection"'


def blocks_section(doc):
    """The Blocks collection section: the `<section` holding `data-slot="blocks-main-collection"`."""
    i = doc.find(BLOCKS_OPENER)
    if i < 0:
        return None
    start = doc.rfind("<section", 0, i)
    return section(doc, doc[start:i])


def blocks_cases():
    handles = whole.sql(
        f"""select c.handle from collection c where c.store_id='{whole.STORE}' and c.status='active'
            order by (select count(*) from collection_product cp where cp.collection_id = c.id) desc, c.handle limit 4"""
    )
    big = handles[0]
    out = [(f"blocks: {h}", f"/collections/{h}", "", BLOCKS_OPENER, True) for h in handles]
    out += [
        ("blocks: all", "/collections/all", "", BLOCKS_OPENER, True),
        ("blocks: page 2", f"/collections/{big}?page=2", "", BLOCKS_OPENER, True),
        ("blocks: page 3", f"/collections/{big}?page=3", "", BLOCKS_OPENER, True),
        ("blocks: sort price up", f"/collections/{big}?sort_by=price-ascending", "", BLOCKS_OPENER, True),
        ("blocks: in stock", f"/collections/{big}?filter.v.availability=1", "", BLOCKS_OPENER, True),
        ("blocks: price range", f"/collections/{big}?filter.v.price.gte=1000&filter.v.price.lte=5000", "", BLOCKS_OPENER, True),
        ("blocks: filters leave nothing", f"/collections/{big}?filter.p.vendor=NoSuchBrand", "", BLOCKS_OPENER, True),
        ("blocks: filter + sort + page", f"/collections/{big}?filter.v.availability=1&sort_by=title-descending&page=2", "", BLOCKS_OPENER, True),
        ("blocks: past the last page", f"/collections/{big}?page=99", "", None, False),
        ("blocks: ?view=", f"/collections/{big}?view=x", "", None, False),
    ]
    return out


def cases():
    handle = whole.sql(f"select handle from collection where store_id='{whole.STORE}' and status='active' order by handle limit 1")[0]
    open_cart = whole.sql("select c.id from cart c where c.status = 'open' and exists (select 1 from cart_line l where l.cart_id = c.id) order by c.id limit 1")
    out = [
        # (name, path, cookie, section opener, Rust must draw it)
        ("method check: collection", f"/collections/{handle}", "", COLLECTION, True),
        ("method check: /collections", "/collections", "", COLLECTION, True),
        ("search: no words", "/search", "", SEARCH, True),
        ("search: no words, blank q", "/search?q=%20%20", "", SEARCH, True),
        ("search: nothing found", "/search?q=zzqxvw", "", SEARCH, True),
        ("search: nothing, escaping", "/search?q=a%22%3Cb%3E%26%27x", "", SEARCH, True),
        ("search: filters leave nothing", "/search?q=mouse&filter.p.vendor=NoSuchBrand", "", SEARCH, True),
        ("search: filters + sort kept", "/search?q=mouse&filter.p.vendor=NoSuchBrand&filter.v.availability=1&sort_by=price-ascending", "", SEARCH, True),
        ("search: past the last page", "/search?q=mouse&page=99", "", SEARCH, True),
        ("search: past last, bad sort", "/search?q=mouse&page=99&sort_by=title-ascending", "", SEARCH, True),
        ("search: price filter, nothing", "/search?q=mouse&filter.v.price.gte=999999", "", SEARCH, True),
        ("search: results (our cards)", "/search?q=mouse", "", SEARCH, False),
        ("search: nothing (no keyboards here)", "/search?q=keybord", "", SEARCH, True),
        ("search: typo corrected (our cards)", "/search?q=mosue", "", SEARCH, False),
        ("search: ?view=", "/search?view=x", "", SEARCH, False),
        ("cart: no cookie", "/cart", "", CART, True),
        ("cart: unknown cart", "/cart", "wc_cart=01a2ffff-0000-7000-8000-00000000c0de", CART, True),
        ("wishlist", "/pages/wishlist", "", None, False),
    ]
    if open_cart:
        out.append(("cart: open cart with lines", "/cart", f"wc_cart={open_cart[0]}", CART, False))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--only")
    ap.add_argument("--breaks-off", action="store_true", help="switch the quantity-breaks embed off (default: as the local copy has it)")
    ap.add_argument("--blocks", action="store_true", help="collection pages on the Blocks theme (Rust in parity mode)")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    before = whole.snapshot()
    # A seeded primary market sends Rust's pages back (`market`) without Next's market headers
    # (see pages-progress.md): switched off for the run, put back exactly after.
    markets = whole.sql(f"select json_agg(json_build_object('id', id, 'p', is_primary, 'e', enabled) order by id) from market where store_id = '{whole.STORE}'")[0]
    markets = json.loads(markets) if markets else []
    blocks_before = whole.sql(f"select row_to_json(t) from (select role, updated_at, published_at from theme where id = '{BLOCKS_THEME}') t")[0]
    results = []
    try:
        whole.sql(f"update market set is_primary = false, enabled = false where store_id = '{whole.STORE}';")
        prefs = before["store"]["preferences"] or {}
        p = {**prefs, "delivery": {**(prefs.get("delivery") or {}), "plainHtml": True}}
        embed = "jsonb_set(settings, '{appEmbeds,quantity-breaks/Offer}', '{\"enabled\":false}'::jsonb, true)" if a.breaks_off else "settings"
        whole.sql(
            f"""
update theme set role = 'unpublished' where store_id = '{whole.STORE}' and role = 'main';
update theme set role = 'main', settings = {embed} where id = '{BLOCKS_THEME if a.blocks else whole.THEME}';
update store set preferences = {whole.lit(p)} where id = '{whole.STORE}';
"""
        )
        for name, path, cookie, opener, must_draw in blocks_cases() if a.blocks else cases():
            if a.only and a.only not in name:
                continue
            nh = {"Cookie": cookie} if cookie else {}
            ns, nhd, nb = whole.fetch(whole.NEXT, path, nh)
            rh = {"Host": whole.HOST, **nh}
            if not whole.personal(cookie):
                rh["x-consent-pending"] = "1"
            rs, rhd, rb = whole.fetch(whole.RUST, path, rh)
            skip = rhd.get("x-plain-skip-reason", "")
            if a.blocks and rs == 200:
                skip = "ignored:" + str(len(rhd.get("x-rs-ignored", "").split(","))) if rhd.get("x-rs-ignored") else ""
                row_ignored = rhd.get("x-rs-ignored", "")
            row = {"case": name, "path": path, "next": ns, "rust": rs, "rust_skip": skip}
            safe = re.sub(r"[^\w.-]", "_", name)
            if must_draw:
                if rs != 200:
                    row["verdict"] = f"RUST DID NOT DRAW ({rs} {skip})"
                else:
                    x, y = (blocks_section(rb), blocks_section(nb)) if a.blocks else (section(rb, opener), section(nb, opener))
                    if x is None or y is None:
                        row["verdict"] = f"SECTION MISSING (rust {x is not None}, next {y is not None})"
                    else:
                        cx, cy = canon(x), canon(y)
                        d = first_diff(cx, cy)
                        row["verdict"] = "EQUAL" if d is None else "DIFF"
                        if d is not None:
                            sx, sy = show(cx), show(cy)
                            row["at"] = {"rust": sx[max(0, d - 3) : d + 4], "next": sy[max(0, d - 3) : d + 4]}
                        row["head"] = {"rust": head_bits(rb), "next": head_bits(nb)}
                        # React writes MainSearch's graph inside the section; Rust in the page's graph slot.
                        lx, ly = graph(rb), graph(nb)
                        if lx != ly:
                            row["verdict"] = "DIFF"
                            row["at"] = {"rust": lx, "next": ly}
                    if row["verdict"] != "EQUAL" or True:
                        for side, body in (("rust", rb), ("next", nb)):
                            with open(os.path.join(a.out, f"{safe}.{side}.html"), "w", encoding="utf-8") as f:
                                f.write(body)
            else:
                row["verdict"] = "handed back" if rs == 404 and skip else f"RUST DREW IT ({rs})"
            if a.blocks and rs == 200:
                row["ignored"] = row_ignored
            results.append(row)
            print(f"{name:34} next {ns} rust {rs} {skip:24} {row['verdict']}", flush=True)
            if row.get("at"):
                print("   rust:", row["at"]["rust"])
                print("   next:", row["at"]["next"])
            if row.get("head") and row["head"]["rust"] != row["head"]["next"]:
                print("   head rust:", row["head"]["rust"])
                print("   head next:", row["head"]["next"])
    finally:
        if a.blocks and blocks_before:
            b = json.loads(blocks_before)
            whole.sql(
                f"update theme set role = '{b['role']}', updated_at = '{b['updated_at']}', published_at = {('null' if b['published_at'] is None else repr(b['published_at']))} where id = '{BLOCKS_THEME}';"
            )
        for m in markets:
            whole.sql(f"update market set is_primary = {str(m['p']).lower()}, enabled = {str(m['e']).lower()} where id = '{m['id']}';")
        back = whole.sql(f"select json_agg(json_build_object('id', id, 'p', is_primary, 'e', enabled) order by id) from market where store_id = '{whole.STORE}'")[0]
        print("markets", "restored" if (json.loads(back) if back else []) == markets else "DIFFERENT", flush=True)
        whole.restore(before)
        after = whole.snapshot()
        same = json.dumps(after, sort_keys=True) == json.dumps(before, sort_keys=True)
        print("restored", "exactly" if same else "DIFFERENT", flush=True)
    if a.blocks:
        seen = sorted({x for r in results for x in (r.get("ignored") or "").split(",") if x})
        print("rust parity-mode reasons (header/footer and embeds still Next's):", ", ".join(seen))
    with open(os.path.join(a.out, "own_pages.json"), "w", encoding="utf-8") as f:
        json.dump(results, f, indent=1)
    drawn = [r for r in results if r["verdict"] in ("EQUAL", "DIFF") or r["verdict"].startswith(("RUST DID", "SECTION"))]
    print(f"\nsections equal {sum(1 for r in drawn if r['verdict'] == 'EQUAL')}/{len(drawn)}; hand-backs as expected {sum(1 for r in results if r['verdict'] == 'handed back')}/{len(results) - len(drawn)}")


if __name__ == "__main__":
    sys.exit(main())
