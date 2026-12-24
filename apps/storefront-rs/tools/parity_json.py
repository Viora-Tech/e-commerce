"""Parity of the Shopify JSON routes (shopify_json.rs) against Next on localhost:3100.
Usage: python tools/parity_json.py [host] [rust_port] [--all]
--all checks every product's .json/.js/.md and recommendations, not just a sample."""
import sys, json, time, urllib.request
from concurrent.futures import ThreadPoolExecutor

args = [a for a in sys.argv[1:] if not a.startswith('--')]
host = args[0] if args else 'localhost:3100'
port = args[1] if len(args) > 1 else '4611'
ALL = '--all' in sys.argv
KEYS = ('content-type', 'cache-control', 'x-robots-tag')


def get(base, p, method='GET'):
    while True:
        r = get1(base, p, method)
        if r[0] != 429:
            return r
        time.sleep(int(r[2].get('retry-after') or 5) + 1)


def get1(base, p, method='GET'):
    req = urllib.request.Request(base + p, method=method, headers={'Host': host, 'User-Agent': 'parity-check'})
    try:
        r = urllib.request.urlopen(req, timeout=300)
        return r.status, r.read(), r.headers
    except urllib.error.HTTPError as e:
        return e.code, e.read(), e.headers


prods = json.loads(get('http://127.0.0.1:3100', '/products.json?limit=250')[1])['products']
cols = json.loads(get('http://127.0.0.1:3100', '/collections.json')[1])['collections']
handles = [p['handle'] for p in prods]
sample = handles if ALL else handles[:3] + handles[-3:] + [h for h in handles if 'ravenfall' in h]

paths = ['/collections.json', '/collections/nope.json', '/collections/nope/products.json',
         '/collections/all/products.json', '/collections/all/products.json?limit=5&page=2',
         '/collections/all.json', '/collections/%zz.json', '/collections/%E0%A4.json',
         '/products/' + 'a' * 256 + '.json', '/products/' + 'a' * 255 + '.js', '/products/a%20b.json',
         '/collections/' + 'b' * 256 + '/products.json', '/products/x.json.js', '/products/.json',
         '/products/nope.json', '/products/nope.js', '/products/nope.md', '/products/%zz.json',
         '/recommendations/products.json', '/recommendations/products.json?product_id=',
         '/recommendations/products.json?product_id=abc', '/recommendations/products.json?product_id=12',
         '/recommendations/products?product_id=', '/recommendations/products',
         '/recommendations/products.json?product_id=0x10',
         '/recommendations/products.json?product_id=01a291d0-7db4-7741-8351-91fff6736828']
for c in cols:
    h = c['handle']
    paths += [f'/collections/{h}.json', f'/collections/{h}/products.json',
              f'/collections/{h}/products.json?limit=2&page=2', f'/collections/{h}/products.json?limit=abc&page=-1',
              f'/collections/{h.upper()}.json']
for i, h in enumerate(sample):
    p = next(x for x in prods if x['handle'] == h)
    paths += [f'/products/{h}.json', f'/products/{h}.js', f'/products/{h}.md']
    paths += [f'/recommendations/products.json?product_id={p["id"]}',
              f'/recommendations/products?product_id={p["id"]}&limit=3&intent=complementary']
    if i == 0:
        enc = ''.join('%%%02X' % b for b in h.encode())
        paths += [f'/products/{enc}.json', f'/products/{h}.json?x=1', f'/products/{h.upper()}.js',
                  f'/recommendations/products.json?product_id=%20{p["id"]}%20&limit=0',
                  f'/recommendations/products.json?product_id={p["id"]}&limit=99&intent=other']


def check(p):
    out = []
    for method in (('GET', 'HEAD') if not ALL or p.startswith('/collections') else ('GET',)):
        a = get('http://127.0.0.1:3100', p, method)
        b = get('http://127.0.0.1:' + port, p, method)
        ha = {k: a[2].get(k) for k in KEYS}
        hb = {k: b[2].get(k) for k in KEYS}
        same = a[1] == b[1] and a[0] == b[0]
        line = f"{method:4} {p[:90]:90} next={a[0]} {len(a[1]):7} rust={b[0]} {len(b[1]):7} body={'EQUAL' if same else 'DIFF'} headers={'EQUAL' if ha == hb else ('DIFF', ha, hb)}"
        if not same:
            x, y = a[1], b[1]
            i = next((i for i in range(min(len(x), len(y))) if x[i] != y[i]), min(len(x), len(y)))
            line += f"\n   first diff at {i}\n   next: {x[max(0, i - 150):i + 150]!r}\n   rust: {y[max(0, i - 150):i + 150]!r}"
        out.append((same and ha == hb, line))
    return out


with ThreadPoolExecutor(2) as ex:
    results = [r for rs in ex.map(check, paths) for r in rs]
bad = 0
for ok, line in results:
    if not ok or '-v' in sys.argv:
        print(line)
    bad += not ok
print(f'{len(results)} checks, {len(results) - bad} equal, {bad} different')
