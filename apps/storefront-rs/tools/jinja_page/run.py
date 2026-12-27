"""The one-file sample theme (`themes/sample`) drawn through the real Rust page path, on LOCAL data.

Adds the sample theme to the local Waimers store as an extra UNPUBLISHED theme (theme row,
`theme_file` rows, home/header/footer templates; every id starts with RS_ID), fetches `/` from a
Rust server running with `RS_PAGES_FORCE=1 RS_ALLOW_UNSIGNED=1` with `x-rs-theme: <id>` (that
header only works in this forced local mode), checks the page, and deletes exactly the rows it
added (also on errors). With `--mixed` it also adds one `.section` file next to a `.liquid` of the
imported live theme for one request (and removes it again).

    python apps/storefront-rs/tools/jinja_page/run.py --rust http://127.0.0.1:4631 [--out dir]

Never point it at anything but the local Docker database.
"""

import argparse
import hashlib
import json
import os
import pathlib
import subprocess
import sys
import time
import urllib.request

STORE = "01a291d0-7db4-7741-8351-91fff6736828"
LIVE_THEME = "01a291d7-b94e-7090-826b-1c0dda70adfd"
THEME = "01a2eeee-0000-7000-8000-000000000001"
RS_ID = "01a2eeee-0000-7000-8000-"
PSQL = ["docker", "exec", "-i", "main-postgres-1", "psql", "-U", "postgres", "-d", "commerce", "-At", "-v", "ON_ERROR_STOP=1"]
ROOT = pathlib.Path(__file__).resolve().parents[2] / "themes" / "sample"


def sql(q):
    out = subprocess.run(PSQL, input=q, capture_output=True, text=True, encoding="utf-8")
    if out.returncode:
        raise RuntimeError(out.stderr)
    return [l for l in out.stdout.splitlines() if l]


def q(s):
    return "'" + s.replace("'", "''") + "'"


def lit(v):
    return q(json.dumps(v)) + "::jsonb"


def file_rows(theme, files, start):
    rows = []
    for n, (path, body) in enumerate(files):
        kind = "text/css" if path.endswith(".css") else "application/json" if path.endswith(".json") else "text/plain"
        rid = f"{RS_ID}{start + n:012d}"
        sum_ = hashlib.md5(body.encode()).hexdigest()
        rows.append(f"({q(rid)}, {q(STORE)}, {q(theme)}, {q(path)}, {q(body)}, 'utf8', {q(kind)}, {len(body.encode())}, {q(sum_)})")
    return "insert into theme_file (id, store_id, theme_id, path, body, encoding, content_type, size, checksum) values\n" + ",\n".join(rows) + ";"


def item(kind, n, **props):
    return {"type": "LiquidSection", "props": {"id": f"LiquidSection-{kind}-{n}", "sectionType": kind, "sectionKey": f"{kind}-{n}", **props}}


def templates():
    home = [
        item("hero-banner", 1, heading="Glass pads, tuned for aim", button={"url": "shopify://collections/all", "label": "Shop all"}),
        item("product-grid", 1, heading="Picked for you", collection="all", count=4),
        item("featured-products", 1, collection="all", limit=4),
        item("collection-list", 1, limit=3),
        item("faq", 1, blocks=[{"id": "q1", "type": "question", "settings": {"title": "How fast is delivery?", "answer": "<p>2 to 5 working days.</p>"}}]),
        item("rich-text", 1),
    ]
    header = [item("header", 1, blocks=[{"id": "l1", "type": "link", "settings": {"label": "All", "url": "/collections/all"}}])]
    footer = [item("footer", 1, blocks=[{"id": "c1", "type": "column", "settings": {"title": "Help", "menu": "footer"}}])]
    return {"home": home, "header": header, "footer": footer}


def add():
    files = []
    for p in sorted(ROOT.rglob("*")):
        if p.is_file():
            files.append((p.relative_to(ROOT).as_posix(), p.read_text(encoding="utf-8").replace("\r\n", "\n")))
    t = templates()
    tpl = ",\n".join(
        f"({q(f'{RS_ID}{900 + n:012d}')}, {q(STORE)}, {q(THEME)}, {q(name)}, '', {lit({'root': {'props': {}}, 'content': items})})"
        for n, (name, items) in enumerate(t.items())
    )
    sql(
        f"begin;\ninsert into theme (id, store_id, name, role, settings) values ({q(THEME)}, {q(STORE)}, 'Sample one-file theme (rs test)', 'unpublished', '{{}}'::jsonb);\n"
        + file_rows(THEME, files, 1)
        + f"\ninsert into theme_template (id, store_id, theme_id, template, suffix, sections) values\n{tpl};\ncommit;"
    )
    return len(files)


def remove():
    sql(
        f"begin; delete from theme_template where id::text like '{RS_ID}%'; delete from theme_file where id::text like '{RS_ID}%';"
        f" delete from theme where id = {q(THEME)}; commit;"
    )


def counts():
    return sql(
        f"select (select count(*) from theme where store_id = {q(STORE)}), (select count(*) from theme_file where store_id = {q(STORE)}),"
        f" (select count(*) from theme_template where store_id = {q(STORE)}), (select max(updated_at)::text from theme where store_id = {q(STORE)})"
    )[0]


def get(url, theme):
    req = urllib.request.Request(url, headers={"host": "localhost:3100", "x-rs-theme": theme, "accept": "text/html"})
    t = time.perf_counter()
    with urllib.request.urlopen(req, timeout=30) as r:
        body = r.read().decode("utf-8")
        return r.status, body, (time.perf_counter() - t) * 1000, dict(r.headers)


CHECKS = [
    ("scoped CSS in the head", lambda h: "<style" in h.split("</head>")[0] and ".s-hero-banner .hero{" in h.split("</head>")[0]),
    ("theme.css link", lambda h: "/theme.css?v=" in h.split("</head>")[0]),
    ("header section", lambda h: 'class="s-header"' in h and 'class="hdr-logo"' in h),
    ("hero heading", lambda h: "Glass pads, tuned for aim</h1>" in h),
    ("product cards from the real catalogue", lambda h: h.count('class="card"') >= 8),
    ("money printed", lambda h: "₹" in h or "Rs" in h),
    ("faq block", lambda h: 'data-block-id="q1"' in h and "2 to 5 working days." in h),
    ("footer", lambda h: 'class="s-footer"' in h),
    ("no failed section", lambda h: "could not render" not in h),
    ("one document", lambda h: h.count("<html") == 1 and h.rstrip().endswith("</html>")),
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rust", default="http://127.0.0.1:4631")
    ap.add_argument("--out")
    ap.add_argument("--runs", type=int, default=30)
    a = ap.parse_args()
    before = counts()
    print("before", before)
    remove()  # a crashed earlier run
    ok = True
    try:
        n = add()
        print(f"added theme {THEME} with {n} files")
        status, html, ms, headers = get(a.rust + "/", THEME)
        print("status", status, f"{ms:.1f} ms", "x-rs-page:", headers.get("x-rs-page") or headers.get("X-Rs-Page"))
        if a.out:
            os.makedirs(a.out, exist_ok=True)
            pathlib.Path(a.out, "sample-home.html").write_text(html, encoding="utf-8")
        for name, check in CHECKS:
            good = check(html)
            ok &= good
            print(("ok   " if good else "FAIL ") + name)
        times = sorted(get(a.rust + "/", THEME)[2] for _ in range(a.runs))
        print(f"warm whole page over HTTP: median {times[len(times) // 2]:.1f} ms, p90 {times[int(len(times) * 0.9)]:.1f} ms ({a.runs} runs)")
        live = sorted(get(a.rust + "/", LIVE_THEME)[2] for _ in range(a.runs))
        print(f"same page, imported Liquid theme: median {live[len(live) // 2]:.1f} ms ({a.runs} runs)")
    finally:
        remove()
        after = counts()
        print("after ", after)
        if after[:3] != before[:3]:
            print("RESTORE MISMATCH", before, after)
            ok = False
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
