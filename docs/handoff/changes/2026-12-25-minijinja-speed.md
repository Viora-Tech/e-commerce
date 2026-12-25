# MiniJinja speed: why it fell behind Liquid, and the first fixes (25 Dec 2026, rust-move)

## What changed the ratio

A/B of the editor-bench page (`bench_against_liquid`, release, test binaries built per commit in
a throwaway worktree, run interleaved 3 times; the machine was busy, so medians swing a lot):

| Commit | Liquid warm page | MiniJinja warm page | MiniJinja vs Liquid |
|---|---|---|---|
| d7f418ae2 (MiniJinja part 2) | 361 µs | 231 µs | 1.56× faster |
| 53c828e4f (prints like Liquid) | 404 | 261 | 1.55× faster |
| 4cc9a4387 (convert job, before the Liquid perf work) | 422–438 | 278–330 | 1.33–1.58× faster |
| ad26d79eb (after Liquid perf 99c90fef4..ad26d79eb) | 189–197 | 242–286 | 0.68–0.78× |
| 5e6aadba8 | 195–206 | 255–288 | 0.71–0.76× |

MiniJinja did not get slower. The Liquid engine got about 2.2× faster in the four perf commits
99c90fef4, b9ccda3ce, 42abed8a0 and ad26d79eb, and passed it.

## Where MiniJinja spends its time

New `jinja::sample_tests::bench_parts` (release, `--ignored --nocapture`) times each section
and single operations over the 12 products in both engines. Before the fixes (µs per section):

| Operation ×12 | Liquid | MiniJinja |
|---|---|---|
| loop only | 5.6 | 5.2 |
| `product.title` | 6.8 | 8.2 |
| `product.handle` ×5 | 10.8 | 17.3 |
| `money` | 13.8 | 22.5 |
| `t("…")` | 5.1 | 16.2 |
| `image.size(600)` | 16.4 | 11.9 |
| include a part | 7.2 | 4.6 |

Through the bridge, a filter costs about 0.3 µs more than the filter itself: a Liquid context is
built and values are converted both ways on each call.

## Fixes (same bytes: the 91 jinja / theme_convert / liquid tests, editor-bench byte-equal)

- Property reads (`product.handle`) no longer copy the key (`read_property_str`).
- `money` runs the Liquid money code directly, with no bridge.
- `t("key")` hands back the locale's string when it has no `{{ }}` (Liquid's `t` does the same).
- Section variables use a foldhash map; the page's globals are shared once per page
  (`PageRender::shared_globals`), not copied for every section.
- A section with no `srcset` skips the lowercase copy and the extra copy of its HTML.

After (same interleaved runs, 3 rounds):

| | 5e6aadba8 | now |
|---|---|---|
| warm page, MiniJinja | 255–288 µs | 239–240 µs (about −10%) |
| product grid, MiniJinja | 130–141 µs | 116–120 µs (about −15%) |
| own theme page, MiniJinja | 206–220 µs | 186–205 µs |
| warm page vs Liquid | 0.71–0.76× | 0.74–0.82× |

MiniJinja is still slower than Liquid on this page. What is left: about 0.2 µs per property read
plus print, against Liquid's 0.09 µs (MiniJinja's own interpreter and the Liquid → MiniJinja value
wrapping), and the bridge for every other Liquid filter (`url_encode`, `image_url`, …). A thread
reused Liquid context would save about 0.1 µs per call. It was not done: filters can change
private context state (memory count, spare scopes) that would carry over from one call to the next.
