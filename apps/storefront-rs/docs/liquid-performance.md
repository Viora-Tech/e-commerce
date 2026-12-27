# Liquid engine: Performance

Speed work on `src/liquid/` (25 Dec 2026, branch `rust-move`). Rule: **no output change**. Every
step was checked with `cargo test` (174 tests), the Liquid parity corpora (generic 206/206, media
49/49, theme 198/202, same reports as before the work), the real Waimers theme sections
(`parity_real`, 115/118, same report as before: the 3 differences are local stock that changed
after the corpus was made), and `editor-bench check` (122/122 byte-equal with MiniJinja).

## How it was measured

`apps/editor-bench` (same page, same data as MiniJinja). Each build was run 8 times interleaved
with the others (`bench 600`), keeping the fastest median, because other jobs share the PC.
Times in µs per render, release build, one thread.

| Step | warm page | one section (grid) | cold | allocations | vs MiniJinja (warm) |
|---|---|---|---|---|---|
| Before | 243.8 | 146.1 | 520 | 3,645 | 3.23× slower |
| 1. Clock read every 32 nodes, not before every node | 224.5 | 134.4 | 499 | 3,645 | 2.98× |
| 2. Property keys borrowed, output written in place, loop vars set without new keys, integer fast path for numbers, no copy for `blank`/`empty` | 145.0 | 79.6 | 427 | 1,995 | 1.93× |
| 3. Filter function cached on each parsed call, one argument list per filter chain, `escape` returns clean strings as they are, shared `render` hash keys, reused scope lists, no stack for `x` / `not x` / `a op b`, output buffer pre-sized from the last render | 107.7 | 59.0 | 394 | 1,281 | 1.42× |
| 4. Objects hashed with foldhash (order unchanged: insertion order), lexer stops copying its delimiter on every character | 95.7 | 51.5 | 283 | 1,281 | 1.29× |
| 5. `t` hands back the locale's own string when it has no `{{ }}` | 97.3 | 52.6 | 287 | 1,249 | 1.31× |

MiniJinja on the same runs: warm 74–76, one section 47–48, cold 133–135, 783 allocations.

**Real theme** (Waimers' imported theme, 111 sections on the local DB, real drops, best of 30
renders each, `LIQUID_TIME_REPEAT=30 LIQUID_PARITY_DIR=<real corpus> cargo test --release
parity_real -- --nocapture`): sum 48.97 ms before → 29.33 ms after (1.67× faster).

## What did not help

- Pre-sizing the engine's filter and tag maps: no measurable change in setup; dropped.
- Setup (`Engine::theme`, ~50 µs vs MiniJinja 16 µs) is untouched: it runs once per theme.

## Still slower than MiniJinja, and why

- Values follow JavaScript rules (LiquidJS parity): filters return new `String`s that become
  `Arc<str>` (two allocations); MiniJinja keeps small strings inline.
- Tree walking with `Box<dyn TagNode>`; a flat instruction list would need a rewrite of every tag.
  Not worth it now that MiniJinja is the main engine and Liquid is the fallback.
- Parse (cold) is ~2× MiniJinja: the tokenizer works on `Vec<char>` like LiquidJS. Parsed
  templates are cached per theme, so this only costs on a theme change.

## Fragment cache hooks

`src/liquid/fragment.rs`: `FragmentCache` trait, `MemoryFragmentCache` (bounded, oldest out),
`cacheable(&Rendered)` (never stores renders that read the clock, customer or cart, or hit a
stub), `Engine::render_cached`. Not wired into page serving yet (pages/** decides the keys).
