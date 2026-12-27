# Rust's skip reason in x-rust-fallback (27 Dec)

When Rust hands a page back (404 with `x-plain-skip-reason`), Next's answer now carries
`x-rust-fallback: skip:<reason>` (own-section, app-embed, app-block, theme-ab-test...) instead of a
bare `not-found`, so a live check shows what keeps each page on Next. Cleaned to `[\w:.-]`, 80 chars.
