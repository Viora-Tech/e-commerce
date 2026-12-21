import type { ReplacementMissing } from '@commerce/core'

/** Copy for "Mark as replacement": the dialog, the Replacement card and removing the link. */
export const orderReplacementContent = {
  dialog: {
    title: 'Mark as replacement',
    titleEdit: 'Edit replacement',
    body: 'Link this order to the faulty one it replaces. The two then count as one sale with one profit. GST and stock do not change.',
    bodyEdit: (number: number, old: number) => `#${number} replaces #${old}.`,
    oldOrder: 'Old order (the faulty one)',
    search: 'Type its order number',
    sameCustomer: 'Orders from this customer come first. Imported orders work too.',
    searching: 'Looking for orders…',
    none: 'No order found. It must be older than this one and not linked already.',
    searchFailed: 'Could not load orders. Try again.',
    imported: 'Imported',
    noName: 'No name',
    reason: 'Reason (optional)',
    reasonPlaceholder: 'What was wrong with the old item?',
    credit: "Company's credit (optional)",
    creditHint:
      'What the company gave you for the faulty item, before GST. You can add or change it later.',
    creditInvalid: 'Type an amount in rupees, like 6608.54.',
    itemBack: 'Is the faulty item back with you?',
    receivedOn: 'Day it came back',
    cancel: 'Cancel',
    confirm: 'Mark as replacement',
    save: 'Save',
    marked: (number: number, old: number) => `#${number} now replaces #${old}`,
    saved: 'Replacement saved',
    failed: 'Could not save the replacement. Try again.',
  },
  itemState: {
    waiting: 'Not yet',
    received: 'Yes',
    not_returning: 'It is not coming back',
  },
  remove: {
    title: 'Remove replacement link?',
    body: (number: number, old: number) =>
      `#${number} and #${old} will count as two separate orders again, as before. The company's credit and the reason saved here are deleted. GST and stock do not change.`,
    confirm: 'Remove link',
    cancel: 'Keep link',
    done: 'Replacement link removed',
    failed: 'Could not remove the link. Try again.',
  },
  card: {
    title: 'Replacement',
    replaces: 'This order replaces',
    replacedBy: 'This order was replaced by',
    edit: 'Edit replacement',
    remove: 'Remove link',
    fromReturn: "This link comes from the return's exchange. Use Edit to add the company's credit.",
    item: 'Faulty item',
    itemBack: {
      waiting: 'Not back yet',
      received: (day: string) => `Back on ${day}`,
      not_returning: 'Not coming back',
    },
    reason: 'Reason',
    oldSale: (number: number) => `Sale #${number}, without GST`,
    newMoney: (number: number) => `New money on #${number}, without GST`,
    goods: (number: number) => `Item cost #${number}`,
    shipping: (number: number) => `Delivery, packing, insurance and messages #${number}`,
    fees: (number: number) => `Payment fees #${number}`,
    credit: "Company's credit",
    creditMissing: 'Not recorded yet',
    profit: 'Profit on both orders',
    profitMany: (count: number) => `Profit on all ${count} orders`,
    missing: {
      item_cost: (number: number, items: string) =>
        items
          ? `No cost is saved for ${items}, so it counts as free.`
          : `No item cost is saved on #${number}, so its item counts as free.`,
      imported_costs: (number: number) =>
        `#${number} was imported. Its delivery, packing and payment fees are not recorded here, so they are left out.`,
      packing: (number: number) => `The box on #${number} has no cost set, so packing is left out.`,
      fees: (number: number) => `The payment fee on #${number} is not known, so it is left out.`,
    } satisfies Record<ReplacementMissing, (number: number, items: string) => string>,
    gstEstimated: (number: number) =>
      `GST was not saved on #${number}, so it is worked out from the GST rate.`,
    estimated: (number: number) =>
      `Some costs on #${number} are estimates until the real charge arrives.`,
    stillNew: (amount: string, number: number) =>
      `${amount} of #${number} was not paid with the old order's store credit, so it still counts as a new sale.`,
  },
  gst: {
    title: 'GST',
    oldInvoice: (number: number) => `Invoice for #${number}`,
    issued: (invoice: string) => `${invoice} issued`,
    issuedNoNumber: 'Issued',
    noInvoice: 'None issued here',
    creditNote: 'Credit note',
    noCreditNote: 'None made',
    lastDate: 'Last date for a credit note',
    passed: (day: string) => `${day} (passed)`,
    fromSaleDate: (number: number) =>
      `#${number} has no invoice here, so the last date is worked out from its sale date.`,
    newInvoice: (number: number) => `Invoice for #${number}`,
    made: { queued: 'Waiting in the GST queue', out: 'Not in the GST queue' },
    advice:
      'Same item, replaced free: usually no new GST. Different item, or store credit: usually a credit note for the old sale and a full invoice for the new one. Ask your accountant.',
  },
}
