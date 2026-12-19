# Delivery challan for goods sent free (GST invoices app)

An order that brought no new money, such as a free warranty replacement, gets "Make delivery
challan" in More actions on the order page. A small dialog asks for the reason and the declared
value before GST (both filled in to start with), then the PDF opens. The challan is listed on the
order's Invoices card with Print, Download and Cancel.

Source: CGST Rules 2017, rule 55, read on 19 December 2026 at
https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/rules/cgst_rules/active/chapter6/rule55_v1.00.html

- Contents (rule 55(1)): date and number, consigner and consignee with GSTIN if registered, HSN,
  description, quantity, taxable value, place of supply when the goods leave the state, signature.
  Tax rate and amount are for transport "for supply to the consignee", so none is printed.
- One PDF of three marked copies (rule 55(2)): original, duplicate, triplicate.
- Own numbers: `DC/26-27/0001`, per GST number, from 1 again each April, at most 16 characters.
  One live challan per order: a second click or a retry answers with the same one. A cancel keeps
  the number, and the next challan takes the next one.
- Offered and accepted by the same check (`challan-rules.ts`): not a draft, cancelled or test order,
  no new money from the customer, no issued GST invoice, goods on it, delivery in India, one GST
  number for all its parcels.
- Stored in its own table, `delivery_challan`, so invoice lists, invoice numbers and GST returns
  never read it. Nothing else on the order changes. An order in the invoice queue stays there, and
  the dialog says so. An order with a challan, a cancelled one too, cannot be deleted.

Migration 0311 (new table, row level security). Applied to the local database only.

For the accountant: whether a challan is the right paper for a free replacement, and which value to
declare. The dialog tells the merchant to ask. Koomerce does not fill the challan rows of GSTR-1's
documents table and does not make e-way bills (rule 55(3)). The merchant guide is not updated yet.
