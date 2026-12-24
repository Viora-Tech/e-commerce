import sys, urllib.request, json
paths = ['/robots.txt','/sitemap.xml','/sitemap_products_1.xml','/sitemap_collections_1.xml','/sitemap_pages_1.xml','/sitemap_blogs_1.xml',
 '/products.json','/products.json?limit=5','/products.json?limit=250','/products.json?limit=250&page=2','/products.json?limit=10&page=3',
 '/products.json?limit=abc&page=-1','/products.json?limit=7x&page=2']
host = sys.argv[1] if len(sys.argv) > 1 else 'localhost:3100'
def get(base, p):
    req = urllib.request.Request(base+p, headers={'Host': host, 'User-Agent': 'parity-check'})
    try:
        r = urllib.request.urlopen(req, timeout=120); return r.status, r.read(), r.headers
    except urllib.error.HTTPError as e:
        return e.code, e.read(), e.headers
keys = ('content-type','cache-control','x-robots-tag')
for p in paths:
    a = get('http://127.0.0.1:3100', p); b = get('http://127.0.0.1:4600', p)
    ha = {k: a[2].get(k) for k in keys}; hb = {k: b[2].get(k) for k in keys}
    same = a[1] == b[1]
    print(f"{p:40} next={a[0]} {len(a[1]):7}  rust={b[0]} {len(b[1]):7}  body={'EQUAL' if same else 'DIFF'}  headers={'EQUAL' if ha==hb else ('DIFF', ha, hb)}")
    if not same:
        x, y = a[1], b[1]
        i = next((i for i in range(min(len(x),len(y))) if x[i]!=y[i]), min(len(x),len(y)))
        print('   first diff at', i); print('   next:', x[max(0,i-150):i+150]); print('   rust:', y[max(0,i-150):i+150])
