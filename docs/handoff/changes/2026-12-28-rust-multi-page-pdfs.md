# Rust API: PDFs that run past one page (28 Dec 2026, branch rust-move)

`apps/api-rs/src/procs/pdf_draw.rs` now breaks content onto more pages the way react-pdf 4 does
(`@react-pdf/layout` 5.2 `resolvePagination`, read from `node_modules`), instead of refusing
anything taller than 94% of the page.

What is copied:

- The page laid out at its natural height, then `splitNodes` against the bottom padding
  (`wrapArea`), recursively into boxes that split (`splitView`), `SAFETY_THRESHOLD` 0.001.
- `fixed` nodes on every page (the invoice/PO table headers, the classic footer, the contract
  footer), `wrap={false}` nodes moved whole (and wrappable once moved), `break`,
  `minPresenceAhead` and the "breaking improves presence" rule, the "all children moved"
  rule, `allFixed` ending the document.
- A split box keeps its height to the break and loses bottom padding/border/margin; the rest
  loses its top ones (`splitNode`). Texts split at a line with 2 orphans / 2 widows
  (`getLineBreak`).
- `render` texts: `S::dynamic()` with `{{page}}` / `{{pages}}`; `undefined` for the count while
  breaking, the real count when drawn (`resolvePageIndices`).
- Absolute children: `fixed` ones on every page a `<Page>` broke into, the others on its first.

Safety: a break decided within 0.05 pt of its edge (a row bottom, a line bottom, a presence end)
returns `Err`, so the caller hands the document back to TS. More than 400 pages from one
`<Page>` also refuses.

Not copied: textkit's Knuth-Plass line breaking (we break lines greedily; the two agree up to 2
lines a paragraph, not always past that). A document with a paragraph of 3+ lines keeps the old
rule: one page per `<Page>` with 6% to spare, else hand back. In practice that is most signed
contracts (their clauses), long terms/notes on invoices, and long label addresses.

Also fixed on the way (both seen against react-pdf): a unitless `lineHeight` becomes points with
the font size of the node that sets it and children inherit the points (`transformLineHeight`;
the contract's headings were 3 pt too tall), the baseline sits one ascent below the line's top
(no half-leading), and the contract prints amounts with `formatMoney` ("₹1,500", not "₹1,500.00").

Checked against react-pdf: a bun script rendered 22 documents with the TS templates (classic,
minimal, compact at 8-61 lines, a 45-line Hindi delivery challan with its 3 copies = 9 pages, 6
contracts with 0-40 price rows and 0-20 draft lines) and compared each page's text the way
`parity_writes.ts` does (unpdf, whitespace folded): 21 identical, page counts included; the
contract with long clauses hands back.

Templates marked like their `.tsx` (`.fixed()`, `.nowrap()`, `.brk()`, `.wrap_if()`):
classic / minimal / compact invoices, credit notes, slips, vouchers and delivery challans
(`pdf_invoice.rs`), the purchase order (`pdf_po.rs`), the GSTR-3B rows (`pdf_docs.rs`) and the
company contract (`files4.rs`: price list `break` past 12 rows, draft order `wrap` past 15
lines, signature block `wrap={false}`, "Page x of y" footer). The contract no longer hands
back for a price list over 12 rows. The India Post label goes on to a second page like TS.

Tests: `cargo test -j 1 -- pdf_ contract_tests` (page breaking, fixed header, page numbers,
text split, wrap=false, 40-line classic/minimal, 60-line compact, 45-line Hindi challan,
30-row price list, short draft order). `write_cases_for_ts_compare` (ignored) writes PDFs for
cases a TS script rendered (`PDF_CMP_DIR`), used to compare page texts with react-pdf.

Parity: `tools/parity_writes.ts` compares PDFs by page count and each page's text (unpdf).
Sections that draw these PDFs: files3 (GSTR-3B, purchase order, delivery challan), files4
(`companyContracts.pdf`), files5 (`gstInvoices.makeRecordedPdf`, India Post label).
