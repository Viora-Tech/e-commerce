# Customers › Companies (simple B2B)

Committed straight to `dev`. Owner approved on 30 Nov 2026: a copy of Shopify's Customers ›
Companies, simple version, for Koomerce merchants who sell to businesses.

## Data (migration `0280_companies`)

- New table `company` (`packages/db/src/schema.ts`): `store_id`, `name`, `gstin`, `note`,
  `billing_address` and `shipping_address` (jsonb, the `CustomerAddress` shape of
  `customer.default_address`), timestamps. RLS via `apply_store_rls()`.
- `customer.company_id` (nullable FK, indexed): one company per customer. Additive only.
- Journal `when` 1796540000000 (after 0279).

## Core and API

- `packages/core/src/customers/companies.ts`: `listCompanies` (search on name or GSTIN, with
  contact count, order count, amount spent), `getCompany` (contacts, latest 10 orders, totals),
  `createCompany`, `updateCompany`, `deleteCompany` (unlinks contacts first), `addCompanyContact`
  (moves a customer from any other company), `removeCompanyContact`, `companyOfCustomer`.
- `companySpentSql` in `customers/spent.ts`: the customer "Amount spent" per-order amount (paid and
  kept), over all contacts' orders, leaving out cancelled, draft and test orders. Order count
  leaves out drafts and test orders only (like the customer page).
- Router `companies` (`packages/api/src/routers/companies.ts`): `list`, `get`, `create`, `update`,
  `delete`, `addContact`, `removeContact`. Customer permissions (read, write; delete uses
  `CUSTOMERS_DELETE`). GSTIN checked with `validateGstin`. MCP area: customers.
- `customers.get` now returns `company: { id, name, gstin } | null`.
- Tests: `packages/core/src/customers/companies.test.ts`.

## Admin

- Sidebar: Customers › Companies (after Segments); a Companies button on the Customers list.
- `/customers/companies`: list (Name, GSTIN, Contacts, Orders, Amount spent), search, Add company,
  empty state. `/customers/companies/[id]`: summary strip, Contacts (customer picker, remove),
  Orders, Company card (edit), Billing and Shipping address, Note, Delete in More actions.
- Customer page Business card: linked customers show "Company: X" (link) and the company's GSTIN,
  with Change and Unlink; others keep their fields plus "Link to a company".
- Components in `apps/admin/src/components/companies/`; copy in `data/companies.ts` with the Hindi
  overlay `data/hi/companies.ts`. New icon `Building2` in `packages/ui/src/icons.tsx`.

## Not done (out of scope)

Payment terms, catalogs and price lists, several locations per company, storefront changes.
Invoices still use the customer's own GSTIN.
