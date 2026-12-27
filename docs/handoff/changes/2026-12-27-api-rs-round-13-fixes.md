# api-rs: round 13 fixes and shared courier quotes (27 Dec)

Branch `rust-move` only.

## Rust
- Knowledge overview (`salesChannels.knowledge*`) reads the policies list from its object; it always
  handed back before.
- `platform_account` rows (Meta social, WhatsApp) get time-ordered ids like TS `newId`.
- Invoice PDFs: a Devanagari sign drawn with a GSUB variant after a conjunct (ं in प्रिंटर) keeps its
  own text, as fontkit does, so copied text matches.
- Ask AI: a tool call with wrong-typed fields gets zod 4's issue list in the error the model sees;
  other invalid inputs keep the short text.
- Ask AI page context lists ticked rows in the order they were ticked (TS changed the same way).

## TS
- Courier quotes abroad are shared through Redis (`courierquote:<key>`, 15 min, 30 s for a failure)
  with `shareCourierQuotes`, registered by the admin (`apiHost`) and the storefront
  (`storeCourierQuoter`). Falls back to process memory when Redis is down. Tests in
  `courier-calculated.test.ts`. Next: api-rs reads the same keys for draft quotes abroad.

## Harness
- billing3: fee sales orders matched by number on each side (the 5,900 paise gap was test setup,
  not a money bug).
- Social routine id aligned before its update; caption preview on a one-collection product.
- Product times copied from TS by id (minute rounding made ties); short links lined up for
  `campaignPerformance`; catalog "exclude from all" compared unordered; cashfree hang fake drops
  after 1 s for every caller.

Round 13: ai2 66/0, billing3 24/0, outside-meta 118/0 clean.
