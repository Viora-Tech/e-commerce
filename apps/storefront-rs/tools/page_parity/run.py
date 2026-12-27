"""Page parity: the Rust storefront's Liquid pages against Next's, section by section.

Run (both servers up, the local store on an imported theme with Storefront speed on):

    python apps/storefront-rs/tools/page_parity/run.py --out <dir>

Rust (port 4620, `RS_ALLOW_UNSIGNED=1`, `RS_PAGES_FORCE=1` so a page Next would hand back is
still drawn) is asked with `Host: localhost:3100`, the Next dev server on that port directly.

Next only sends a whole plain HTML page for `/` and `/pages/<h>`, and only when nothing sends it
back (`x-plain-skip-reason`). Otherwise its React page still holds each theme section as the
same HTML (`LiquidSlot` writes it verbatim inside Shopify's wrapper), so the comparison is per
section: every `<tag id="shopify-section-...">` in either page, inner HTML normalised (nonces,
Next build ids, timestamps). When Next's page is plain, the whole documents are compared too.

Pages: home, 10 products, every collection with two sorts and page 2, /collections, /pages/home,
three searches, the empty cart, a 404. Prints a table and writes `report.json` and each pair of
differing sections to `<out>/diffs/`.

The whole documents (head, scripts, body wrapper, island apps) are compared by `whole.py`, which
puts the local database into states where Next sends plain pages.
"""

import argparse
import difflib
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

RUST = "http://127.0.0.1:4620"
NEXT = "http://localhost:3100"
HOST = "localhost:3100"
STORE = "01a291d0-7db4-7741-8351-91fff6736828"
PSQL = ["docker", "exec", "main-postgres-1", "psql", "-U", "postgres", "-d", "commerce", "-At", "-c"]


def sql(q):
    return [l for l in subprocess.run(PSQL + [q], capture_output=True, text=True, check=True).stdout.splitlines() if l]


def pages():
    out = ["/"]
    for h in sql(f"select handle from product where store_id='{STORE}' and status='active' order by handle limit 10"):
        out.append(f"/products/{h}")
    for h in sql(f"select handle from collection where store_id='{STORE}' and status='active' order by handle"):
        out += [f"/collections/{h}?sort_by=price-ascending", f"/collections/{h}?sort_by=created-descending", f"/collections/{h}?page=2"]
    out += ["/collections", "/pages/home", "/search?q=mouse", "/search?q=keyboard", "/search?q=pad", "/cart", "/pages/no-such-page-parity"]
    return out


def fetch(base, path, host=None, unbundled=False):
    headers = {"Host": host} if host else {}
    if unbundled:
        # Sections compared as written: Next's React page does not bundle their stylesheet links.
        headers["x-rs-unbundled"] = "1"
    req = urllib.request.Request(base + path, headers=headers)
    t = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            body, status, headers = r.read(), r.status, dict(r.headers)
    except urllib.error.HTTPError as e:
        body, status, headers = e.read(), e.code, dict(e.headers)
    return status, headers, body.decode("utf-8", "replace"), (time.perf_counter() - t) * 1000


SECTION_OPEN = re.compile(r'<(div|section|article|aside|header|footer|nav)\s+id="(shopify-section-[^"]+)"\s+class="[^"]*"[^>]*>')
TAG = re.compile(r"<(/?)([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*?(/?)>")
RAW = {"script", "style", "textarea", "title", "template"}
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}


def inner(html, start, tag):
    """The inner HTML of the element whose start tag ends at `start` (balanced scan)."""
    depth, i = 1, start
    while True:
        m = TAG.search(html, i)
        if not m:
            return html[start:]
        name = m.group(2).lower()
        i = m.end()
        if m.group(1) == "" and name in RAW:
            close = html.lower().find(f"</{name}", i)
            i = len(html) if close < 0 else close
            continue
        if name != tag or name in VOID or m.group(3):
            continue
        depth += -1 if m.group(1) else 1
        if depth == 0:
            return html[start : m.start()]


def sections(html):
    out = {}
    for m in SECTION_OPEN.finditer(html):
        sid = m.group(2)
        if sid not in out:
            out[sid] = inner(html, m.end(), m.group(1))
    return out


def norm(s):
    s = re.sub(r'nonce="[^"]*"', 'nonce="N"', s)
    s = re.sub(r"'nonce-[^']*'", "'nonce-N'", s)
    s = re.sub(r"/_next/static/[^\"'\s]+", "/_next/static/X", s)
    s = re.sub(r"\b1[0-9]{12}\b", "TS", s)
    return s


def first_diff(a, b, width=160):
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    for op, i1, i2, j1, j2 in sm.get_opcodes():
        if op != "equal":
            return {"rust": a[max(0, i1 - 60) : i1 + width], "next": b[max(0, j1 - 60) : j1 + width], "at": i1}
    return None


def mem_mb(pids):
    total = 0
    for pid in pids:
        out = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"], capture_output=True, text=True).stdout
        m = re.search(r'"([\d,]+) K"', out)
        if m:
            total += int(m.group(1).replace(",", ""))
    return round(total / 1024, 1)


def tree(root):
    """`root` and every process under it (Windows)."""
    ps = "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId | ConvertTo-Json -Compress"
    rows = json.loads(subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True).stdout)
    kids, seen, todo = {}, [], [root]
    for r in rows:
        kids.setdefault(r["ParentProcessId"], []).append(r["ProcessId"])
    while todo:
        p = todo.pop()
        seen.append(p)
        todo += kids.get(p, [])
    return seen


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--rust-pid", type=int)
    ap.add_argument("--next-pid", type=int, help="the Next dev server's root process (its tree is measured)")
    ap.add_argument("--repeat", type=int, default=3, help="timed fetches per page after the first")
    a = ap.parse_args()
    os.makedirs(os.path.join(a.out, "diffs"), exist_ok=True)
    rows, report = [], []
    for path in pages():
        ns, nh, nb, _ = fetch(NEXT, path)
        plain = nh.get("x-storefront-render") == "plain"
        rs, rh, rb, _ = fetch(RUST, path, HOST, unbundled=not plain)
        rt = min((fetch(RUST, path, HOST)[3] for _ in range(a.repeat)), default=0.0)
        nt = min((fetch(NEXT, path)[3] for _ in range(a.repeat)), default=0.0)
        r_sec, n_sec = sections(norm(rb)), sections(norm(nb))
        ids = list(dict.fromkeys(list(r_sec) + list(n_sec)))
        same, diff, only_r, only_n = [], [], [], []
        for sid in ids:
            if sid not in n_sec:
                only_r.append(sid)
            elif sid not in r_sec:
                only_n.append(sid)
            elif r_sec[sid] == n_sec[sid]:
                same.append(sid)
            else:
                d = first_diff(r_sec[sid], n_sec[sid])
                diff.append({"id": sid, **(d or {})})
                safe = re.sub(r"[^\w.-]", "_", f"{path}__{sid}")[:150]
                for side, body in (("rust", r_sec[sid]), ("next", n_sec[sid])):
                    with open(os.path.join(a.out, "diffs", f"{safe}.{side}.html"), "w", encoding="utf-8") as f:
                        f.write(body)
        whole = None
        if plain:
            whole = norm(rb) == norm(nb)
        entry = {
            "path": path,
            "rust_status": rs,
            "next_status": ns,
            "rust_ms": round(rt, 1),
            "next_ms": round(nt, 1),
            "rust_render_ms": rh.get("x-rs-render-ms"),
            "rust_ignored": rh.get("x-rs-ignored") or "",
            "rust_skip": rh.get("x-plain-skip-reason") or "",
            "next_skip": nh.get("x-plain-skip-reason") or "",
            "next_plain": plain,
            "whole_equal": whole,
            "sections_equal": len(same),
            "sections_diff": diff,
            "only_rust": only_r,
            "only_next": only_n,
        }
        report.append(entry)
        rows.append(entry)
        print(
            f"{path[:52]:52} rs {rs} {rt:7.1f}ms  next {ns} {nt:8.1f}ms  same {len(same):2}  diff {len(diff):2}  onlyRs {len(only_r):2}  onlyNext {len(only_n):2}  {entry['rust_skip'] or entry['rust_ignored']}",
            flush=True,
        )
    mem = {}
    if a.rust_pid:
        mem["rust_mb"] = mem_mb([a.rust_pid])
    if a.next_pid:
        mem["next_mb"] = mem_mb(tree(a.next_pid))
    with open(os.path.join(a.out, "report.json"), "w", encoding="utf-8") as f:
        json.dump({"pages": report, "memory": mem}, f, indent=1)
    tot_same = sum(r["sections_equal"] for r in rows)
    tot_diff = sum(len(r["sections_diff"]) for r in rows)
    print(f"\nsections equal {tot_same}, different {tot_diff}; memory {mem}")


if __name__ == "__main__":
    sys.exit(main())
