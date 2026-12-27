"""Shadow mode report: reads the storefront's log and sums up the `rs-shadow` lines.

Shadow mode (`apps/storefront/src/lib/plain-html/shadow-run.ts`, off unless
`STOREFRONT_RS_SHADOW` is set) logs one JSON line per sampled plain page request:
`{"event":"rs-shadow","store":..,"path":..,"outcome":..,"difference":{..},"ms":..}`.

    python apps/storefront-rs/tools/page_parity/shadow_report.py storefront.log [more.log ...]
    docker logs <storefront> 2>&1 | python .../shadow_report.py -

Prints the count per outcome, the paths that differ most with their first difference, and the
skip reasons that disagree. Lines that are not shadow lines are ignored.
"""

import collections
import json
import sys


def lines(paths):
    for p in paths:
        f = sys.stdin if p == "-" else open(p, encoding="utf-8", errors="replace")
        for line in f:
            i = line.find('{"event":"rs-shadow"')
            if i < 0:
                continue
            try:
                yield json.loads(line[i:].strip())
            except json.JSONDecodeError:
                continue


def main(argv):
    if not argv:
        print(__doc__)
        return 2
    outcomes = collections.Counter()
    diffs = collections.defaultdict(list)
    skips = collections.Counter()
    ms = []
    for row in lines(argv):
        o = row.get("outcome", "?")
        outcomes[o] += 1
        if isinstance(row.get("ms"), (int, float)):
            ms.append(row["ms"])
        path = row.get("path", "?").split("?")[0]
        if o in ("diff", "rust-skipped", "rust-drew", "rust-status", "error"):
            diffs[(o, path)].append(row)
        if o == "skip-differs":
            skips[(row.get("nextSkip"), row.get("rustSkip"))] += 1
    total = sum(outcomes.values())
    if not total:
        print("no rs-shadow lines found")
        return 1
    print(f"shadowed requests: {total}")
    for o, n in outcomes.most_common():
        print(f"  {o:14} {n:6}  {100 * n / total:5.1f}%")
    drawn = outcomes["equal"] + outcomes["diff"]
    if drawn:
        print(f"both drew the page: {drawn}, equal {outcomes['equal']} ({100 * outcomes['equal'] / drawn:.1f}%)")
    if ms:
        ms.sort()
        print(f"rust answer time ms: p50 {ms[len(ms) // 2]}, p95 {ms[int(len(ms) * 0.95) - 1 if len(ms) > 1 else 0]}")
    if skips:
        print("\nskip reasons that disagree (next -> rust):")
        for (n, r), c in skips.most_common(20):
            print(f"  {c:5}  {n} -> {r}")
    if diffs:
        print("\nproblem paths (most first):")
        for (o, path), rows in sorted(diffs.items(), key=lambda kv: -len(kv[1]))[:25]:
            last = rows[-1]
            print(f"  {len(rows):5}  {o:12} {path}")
            d = last.get("difference")
            if d:
                print(f"         at {d.get('at')}:\n           next: {d.get('next', '')[:160]!r}\n           rust: {d.get('rust', '')[:160]!r}")
            elif last.get("rustSkip") or last.get("nextSkip"):
                print(f"         next skip {last.get('nextSkip')!r}, rust skip {last.get('rustSkip')!r}")
            elif last.get("rustStatus") or last.get("error"):
                print(f"         rust status {last.get('rustStatus')} error {last.get('error')}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
