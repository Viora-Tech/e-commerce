# Contracts and signing for companies (20 Dec 2026)

Customers › Companies can hold contracts: write one from a template, send a private link, the
company reads and signs it on its phone, and the signed copy is kept. **Off for every store** until
`store.preferences.contracts` is `{"enabled": true}`. With it off, the company page shows nothing
new, the API answers null or "not found", and the public address is a 404. There is no switch in the
admin yet.

## What it does

- **Company page**: Contracts card, Payment terms card (latest signed contract in force), a
  Contracts tile with small notes, which contacts sign, and when unpaid orders are due.
- **New contract** (`/customers/companies/<id>/contracts/new`): template or an earlier text, price
  list (a catalog), payment terms, dates, an optional draft order, who signs, how long the link
  works (14 days). Preview, Save draft, Send to sign. The two templates are short examples and say so.
- **Contract page**: Sent / Viewed / Signed with times, the frozen copy, the signature, change
  requests, a new link, cancel the link, delete (not once signed), signed PDF.
- **Signing page** (`/contract/<token>` on the shop's domain): full name, drawn signature, a tick;
  Ask for a change; a PDF to read later. Signing never places an order.
- **New draft orders** for a contact of the company start with the signed payment terms and prices;
  staff can change both. Saved drafts and checkout are not touched.

## How it is kept safe

- Migration `0313_company_contracts`: `company_contract`, `company_contract_event`,
  `company_contract_signer`, all under RLS. A trigger refuses any change to a signed contract except
  clearing links to deleted records and the personal fields an erasure may need.
- Sending freezes everything the company sees (text, prices, terms, draft order) in `snapshot` with
  its SHA-256. Signing must send that hash back, so a page left open cannot sign another version;
  the row is locked, so a double press signs once.
- The link holds 32 random bytes; only their SHA-256 is stored. Sending again or cancelling stops the
  old link. Unknown, expired, cancelled and replaced links all give the same 404.
- The page lives under `/-k`, outside the theme: no theme script, pixel or analytics sees the link.
  `noindex`, `no-store`, `no-referrer`, not frameable, rate limited, and the token is taken out of
  error logs (`lib/contract-routing.ts`).
- "Viewed" is noted after a touch, scroll or key press, so link previews and mail scanners do not count.
- The signature is stored as points and drawn from numbers; merchant text is always plain text.
- A company with a signed contract cannot be deleted. Merging companies' contacts keeps contracts.

## Good to know

- Price lists use a catalog's rupee price: a fixed INR price if it has one, else the shop price with
  the catalog's percentage. They only fill draft orders; checkout pricing is unchanged.
- Email goes through the `customer_message` template. WhatsApp is shown as not available: it needs a
  template approved by Meta.
- Customer erasure does not touch contracts. Name, email, signature, IP address and device stay on a
  signed contract; the trigger allows clearing the email, IP address and device. The owner decides.
- Nobody is notified yet when a contract is signed or a change is asked for; it shows on the contract.

- Pressing Sign with no signature or no tick moves to what is missing, with its message above the
  bottom bar (it was hidden behind the bar on a phone).

## Where

Core `packages/core/src/contracts/` · API `packages/api/src/routers/company-contracts.ts` · PDF
`packages/invoices/src/contract/` · admin `apps/admin/src/components/contracts/` · signing page
`apps/storefront/src/app/-k/`, `components/contract/`, `lib/contract-*.ts`.
