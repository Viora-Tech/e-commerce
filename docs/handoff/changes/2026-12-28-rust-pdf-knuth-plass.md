# Rust API: PDF lines break like react-pdf (Knuth & Plass) (28 Dec 2026, branch rust-move)

`apps/api-rs/src/procs/pdf_linebreak.rs` ports @react-pdf/textkit 7.0.1's `linebreaker`:
`wrapWords` syllables (runs of one face and one script, split on spaces, no hyphenation as the
invoices register), `getNodes` (glue stretch 1/2, shrink 1/3; a hyphen penalty 5 / 600 between
two words of different runs, with a "-" drawn when chosen), Bram Stein's Knuth & Plass
`linebreak` at tolerance 4 raised by 5 below 50, then `applyBestFit`. `pdf_draw.rs` uses it for
every text instead of greedy breaking, and splits paragraphs like `splitParagraphs` (an empty
paragraph is an empty line; a text ending in a newline has no empty last one). A word wider than
its line now overflows it, as in textkit, instead of breaking between letters.

The long-paragraph hand-back from 5b381186b is gone: documents with paragraphs of 3+ lines
break pages in Rust too. What still hands back from pdf_draw is a break decided within 0.05 pt
of its edge and more than 400 pages from one `<Page>`.

Checked against react-pdf with the bun page-text compare (unpdf, whitespace folded, as
`parity_writes.ts`): 41 documents, all identical including page counts. On top of the earlier
21: classic / minimal / compact invoices with long terms (two paragraphs) and Hindi notes at
6-30 lines, an unbroken 130-character URL as terms, 33-line packing slips with no SKU, and 10
signed contracts with long clauses (6-50 clauses, 0-40 price rows, 0-20 draft lines, 1-5
pages).
