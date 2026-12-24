"""Per-market parity of every Rust path against Next on localhost:3100.
Usage: python tools/parity_markets.py <rust_port> [--secret S] [-v]

Each market is reached the way Next's proxy picks it: a path prefix (/jp/products.json), a
market's own domain (Host), or the wc_market cookie. Without --secret the Rust server must run
with RS_ALLOW_UNSIGNED=1 and picks the market itself; with --secret (the Rust server's
SETTINGS_SECRET) each request is signed like Next's forward and carries Next's x-market-id,
which the script reads from the store's markets the way the proxy would (pass the ids with
--market prefix=id, e.g. --market /jp=<uuid>)."""
import sys, json, time, hmac, hashlib, base64, secrets, urllib.request
from concurrent.futures import ThreadPoolExecutor

args = sys.argv[1:]
port = args[0]
SECRET = args[args.index('--secret') + 1] if '--secret' in args else None
STORE = args[args.index('--store') + 1] if '--store' in args else None
IDS = dict(a.split('=', 1) for i, a in enumerate(args) if i and args[i - 1] == '--market')
KEYS = ('content-type', 'cache-control', 'x-robots-tag', 'content-disposition')
NEXT = 'http://127.0.0.1:3100'
RUST = f'http://127.0.0.1:{port}'


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


opener = urllib.request.build_opener(NoRedirect)


def get(base, path, host, cookie=None, extra=None, method='GET'):
    while True:
        h = {'Host': host, 'User-Agent': 'parity-check'}
        if cookie:
            h['Cookie'] = cookie
        h.update(extra or {})
        req = urllib.request.Request(base + path, method=method, headers=h)
        try:
            r = opener.open(req, timeout=300)
            res = (r.status, r.read(), r.headers)
        except urllib.error.HTTPError as e:
            res = (e.code, e.read(), e.headers)
        if res[0] != 429:
            return res
        time.sleep(int(res[2].get('retry-after') or 5) + 1)


def signed(host, market_id):
    nonce = secrets.token_urlsafe(12)
    mac = hmac.new(SECRET.encode(), f'hono-forward|{STORE}|{host}|{nonce}'.encode(), hashlib.sha256).digest()
    h = {'x-hono-forward': f"{nonce}.{base64.urlsafe_b64encode(mac).rstrip(b'=').decode()}",
         'x-hono-host': host, 'x-store-id': STORE}
    if market_id:
        h['x-market-id'] = market_id
    return h


# (label, host, prefix, cookie, market id Next's proxy would send)
MARKETS = [
    ('India (primary)', 'localhost:3100', '', None, IDS.get('/')),
    ('India /hi', 'localhost:3100', '/hi', None, IDS.get('/')),
    ('Japan /jp (chosen catalog)', 'localhost:3100', '/jp', None, IDS.get('/jp')),
    ('Korea /kr (chosen catalog)', 'localhost:3100', '/kr', None, IDS.get('/kr')),
    ('Korea /ko-kr (language)', 'localhost:3100', '/ko-kr', None, IDS.get('/kr')),
    ('Turkey /tr (no catalog)', 'localhost:3100', '/tr', None, IDS.get('/tr')),
    ('New Zealand /nz (all-products catalog)', 'localhost:3100', '/nz', None, IDS.get('/nz')),
    ('SEA /sg (draft catalog)', 'localhost:3100', '/sg', None, IDS.get('/sg')),
    ('East Asia (own domain, chosen catalog)', 'asia.localhost:3100', '', None, IDS.get('asia')),
    ('Cookie wc_market=JP', 'localhost:3100', '', 'wc_market=JP', IDS.get('/jp')),
    ('Cookie wc_market=MY (SEA)', 'localhost:3100', '', 'wc_market=MY', IDS.get('/sg')),
]

prods = json.loads(get(NEXT, '/products.json?limit=250', 'localhost:3100')[1])['products']
cols = json.loads(get(NEXT, '/collections.json', 'localhost:3100')[1])['collections']
handles = [p['handle'] for p in prods]
pick = handles[:3] + handles[-2:] + ['yuki-aim-x-demon1-large', 'yuki-aim-monokuro-glass']
pulsar = json.loads(get(NEXT, '/collections/pulsar/products.json?limit=3', 'localhost:3100')[1])['products']
pick += [p['handle'] for p in pulsar[:2]]
by_handle = {p['handle']: p for p in prods}

PATHS = ['/robots.txt', '/sitemap.xml', '/sitemap_products_1.xml', '/sitemap_collections_1.xml',
         '/sitemap_pages_1.xml', '/sitemap_blogs_1.xml', '/llms.txt', '/feeds/products.xml',
         '/feeds/products.csv', '/products.json', '/products.json?limit=250', '/products.json?limit=5&page=2',
         '/collections.json', '/collections/all/products.json', '/collections/nope/products.json']
PATHS += [f'/collections/{c["handle"]}/products.json' for c in cols]
for h in dict.fromkeys(pick):
    PATHS += [f'/products/{h}.json', f'/products/{h}.js', f'/products/{h}.md']
    if h in by_handle:
        PATHS.append(f'/recommendations/products.json?product_id={by_handle[h]["id"]}&limit=8')


def check(job):
    label, host, prefix, cookie, mid, path = job
    if SECRET:
        # Next strips the prefix and forwards the routed path with its market id.
        a = get(NEXT, prefix + path, host, cookie)
        b = get(RUST, path, '127.0.0.1', None, signed(host, mid))
    else:
        a = get(NEXT, prefix + path, host, cookie)
        b = get(RUST, prefix + path, host, cookie)
    ha = {k: a[2].get(k) for k in KEYS}
    hb = {k: b[2].get(k) for k in KEYS}
    same = a[0] == b[0] and a[1] == b[1] and ha == hb
    line = f'{label:40} {prefix + path[:70]:76} next={a[0]} {len(a[1]):7} rust={b[0]} {len(b[1]):7} {"EQUAL" if same else "DIFF"}'
    if not same:
        x, y = a[1], b[1]
        i = next((i for i in range(min(len(x), len(y))) if x[i] != y[i]), min(len(x), len(y)))
        line += f'\n   headers next={ha}\n   headers rust={hb}\n   first diff at {i}\n   next: {x[max(0, i - 120):i + 120]!r}\n   rust: {y[max(0, i - 120):i + 120]!r}'
    return label, same, line


jobs = [(*m, p) for m in MARKETS for p in PATHS]
with ThreadPoolExecutor(2) as ex:
    results = list(ex.map(check, jobs))
per = {}
for label, same, line in results:
    per.setdefault(label, [0, 0])[0 if same else 1] += 1
    if not same or '-v' in args:
        print(line)
print()
for label, (ok, bad) in per.items():
    print(f'{label:40} {ok:4} equal {bad:4} different')
total_bad = sum(b for _, b in per.values())
print(f'{len(results)} checks, {len(results) - total_bad} equal, {total_bad} different')
