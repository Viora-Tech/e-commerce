import sys, urllib.request
url, host = sys.argv[1], sys.argv[2]
req = urllib.request.Request(url, headers={'Host': host, 'User-Agent': 'parity-check'})
try:
    r = urllib.request.urlopen(req, timeout=60)
    body, status, hd = r.read(), r.status, r.headers
except urllib.error.HTTPError as e:
    body, status, hd = e.read(), e.code, e.headers
out = sys.argv[3] if len(sys.argv) > 3 else None
if out: open(out, 'wb').write(body)
print(status, len(body), {k: v for k, v in hd.items() if k.lower() in ('content-type','cache-control','x-robots-tag')})
if not out: sys.stdout.write(body[:600].decode('utf-8','replace'))
