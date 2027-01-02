# api-rs: OAuth consent lengths like zod; fonts 404 content type

**What changed.** `apps/api-rs/src/ba/oauth_consent.rs` checked the consent input's `max`/`min`
lengths in UTF-16 units; zod 4.6 counts code points (`util.codePointLength`), so an emoji counted
2 in Rust and 1 in TS. Now `zod_len` (`chars().count()`) for `authorizeInput`, the slug and
`AuthorizeSchema`. `apps/api-rs/src/procs/pdf_font.rs`: the invoice preview font route's 404 now
sends Node's `text/plain;charset=UTF-8` as the Next route did.

**Checks.** `cargo test -- oauth_consent pdf_font`: 5 passed (new `lengths_in_code_points_like_zod`).
