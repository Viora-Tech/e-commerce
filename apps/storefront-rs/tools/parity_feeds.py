"""Parity for /llms.txt and the product feeds: Next on 3100 vs this helper's Rust on 4612.
Usage: python tools/parity_feeds.py [host] [paths...]. The feed rate limit (20 a minute, shared by
Next and Rust in Dragonfly) counts every feed request, so keep runs short."""
import sys, urllib.request
host = sys.argv[1] if len(sys.argv) > 1 else 'localhost:3100'
paths = sys.argv[2:] or ['/llms.txt', '/llms.txt?x=%ZZ&y', '/feeds/products.xml', '/feeds/products.csv',
                         '/feeds/products.xml?a=1&b=%', '/feeds/products.csv?format=xml']
RUST = 'http://127.0.0.1:4612'
def get(base, p, method):
    req = urllib.request.Request(base+p, method=method, headers={'Host': host, 'User-Agent': 'parity-check'})
    try:
        r = urllib.request.urlopen(req, timeout=120); return r.status, r.read(), r.headers
    except urllib.error.HTTPError as e:
        return e.code, e.read(), e.headers
keys = ('content-type','cache-control','x-robots-tag','content-disposition','retry-after')
for method in ('GET', 'HEAD'):
    for p in paths:
        a = get('http://127.0.0.1:3100', p, method); b = get(RUST, p, method)
        ha = {k: a[2].get(k) for k in keys}; hb = {k: b[2].get(k) for k in keys}
        same = a[1] == b[1] and a[0] == b[0]
        print(f"{method:4} {p:34} next={a[0]} {len(a[1]):7}  rust={b[0]} {len(b[1]):7}  body={'EQUAL' if same else 'DIFF'}  headers={'EQUAL' if ha==hb else ('DIFF', ha, hb)}")
        if not same:
            x, y = a[1], b[1]
            i = next((i for i in range(min(len(x),len(y))) if x[i]!=y[i]), min(len(x),len(y)))
            print('   first diff at', i); print('   next:', x[max(0,i-200):i+200]); print('   rust:', y[max(0,i-200):i+200])
