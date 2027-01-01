import { siteConfig } from '@commerce/config/site'

/**
 * "Already invoiced" in the GST invoices app: recording a tax invoice the merchant issued
 * outside Koomerce (by hand or in a previous billing system), and how such a record shows on
 * the invoice page and the order card. Split from `gst-invoices.ts`, which is near its size cap.
 * No em or en dashes.
 */
export const gstAlreadyInvoicedContent = {
  /** The Queue row's button: an action, not a status (it records an invoice made outside Koomerce). */
  action: 'Mark invoiced',
  actionLabel: (order: string) => `Mark ${order} as already invoiced`,
  title: (order: string) => `${order} is already invoiced`,
  body: 'Record the invoice you issued earlier, by hand or in your previous billing system. With its number and date it counts in GSTR-1 and GSTR-3B like any invoice. No PDF is made or emailed.',
  /** Under the fields: the order can leave the queue without the old invoice's details. */
  blankHelp: `No longer have the number and date? Leave both blank. The order leaves the queue as invoiced outside ${siteConfig.brand.name}, details not recorded. Reported in your previous system's returns, not in ${siteConfig.brand.name}'s.`,
  /** Only one of number and date is filled in. */
  bothOrNeither: 'Add both the number and the date, or leave both blank.',
  /** Submit label when both are blank. */
  submitBlank: 'Mark as invoiced',
  recordedBlank: (order: string) => `${order} marked as already invoiced`,
  /** On the invoice page, the order card and the Invoices list: recorded without details. */
  noDetails: `Invoiced outside ${siteConfig.brand.name}, details not recorded`,
  noDetailsBody: `Reported in your previous system's returns, not in ${siteConfig.brand.name}'s.`,
  /** The Invoices list's date cell for one recorded without details. */
  noDate: 'Not recorded',
  /** The Queue's bulk action on ticked rows. */
  bulkAction: 'Mark as already invoiced',
  bulkTitle: (n: number) =>
    n === 1 ? 'Mark 1 order as already invoiced?' : `Mark ${n} orders as already invoiced?`,
  bulkBody: `For old orders invoiced in your previous system. They leave the queue for good, without an invoice number or date. Reported in your previous system's returns, not in ${siteConfig.brand.name}'s. You can undo one from its invoice page.`,
  bulkSubmit: 'Mark as invoiced',
  bulkDone: (n: number) =>
    n === 1 ? '1 order marked as already invoiced' : `${n} orders marked as already invoiced`,
  bulkSkipped: (n: number, reason: string) =>
    n === 1
      ? `1 order was left in the queue: ${reason}`
      : `${n} orders were left in the queue. First reason: ${reason}`,
  bulkFailed: 'Could not mark those orders as invoiced',
  number: 'Invoice number',
  numberHelp:
    'Exactly as printed on that invoice. Up to 16 letters, digits, / and -. A number already used this financial year is refused.',
  date: 'Invoice date',
  dateHelp: 'The date on that invoice. It decides the GST return month.',
  submit: 'Record invoice',
  recorded: (number: string) => `Recorded ${number}`,
  failed: 'Could not record that invoice',
  /** On the invoice page and the order card, in place of Print and Download. */
  outside: `Recorded, invoiced outside ${siteConfig.brand.name}`,
  /** Badge in the Invoices list: no PDF was made here, nothing to print or email. */
  notPrinted: 'Recorded · no PDF',
  /** Badge in the Invoices list: issued here, PDF never printed or downloaded yet. */
  notPrintedYet: 'Not printed',
  notPrintedHelp: `Invoiced outside ${siteConfig.brand.name}. ${siteConfig.brand.name} made no PDF, so it is not printed or emailed.`,
  outsideBody: `This invoice was issued outside ${siteConfig.brand.name}, so there is no PDF here. It is counted in your GST returns.`,
  /** Undo on the invoice page: a typo in the recorded number or date. */
  undoTitle: 'Undo Already invoiced',
  undoBody:
    'Recorded the wrong number or date? Undo it and the order goes back to the Queue, to issue here or record again. This is not possible once the month is marked filed. If the number was one of your own series, the series still skips it.',
  undo: 'Undo',
  undoConfirmTitle: (number: string) => `Undo ${number}?`,
  undoConfirmBody:
    'The order goes back to the Queue and this invoice leaves your GST returns until you issue or record it again.',
  undone: (number: string) => `${number} undone. The order is back in the Queue.`,
  undoFailed: 'Could not undo that invoice',
  /**
   * "Make PDF" on a recorded invoice (owner, 5 Dec 2026): its PDF with the store's template,
   * under the recorded number and date. No new number, no change to the GST returns.
   */
  makePdf: 'Make PDF',
  makePdfLabel: (number: string) => `Make a PDF for ${number}`,
  makePdfTitle: (number: string) => `Make a PDF for ${number}?`,
  makePdfBody: (number: string, date: string) =>
    `${siteConfig.brand.name} draws ${number} with your invoice template, under its own number and date (${date}), from the order's items, buyer and addresses. No new number is taken and your GST returns stay the same.`,
  makePdfChecking: 'Checking the order...',
  /** Shown before making it when the order now works out differently from the record. */
  makePdfDiffers:
    'The order now works out differently from what was recorded. The PDF keeps the recorded amounts, which your GST returns count.',
  makePdfRecorded: (taxable: string, tax: string) => `Recorded: taxable ${taxable}, GST ${tax}`,
  makePdfOrder: (taxable: string, tax: string) => `Order now: taxable ${taxable}, GST ${tax}`,
  makePdfUsesOrder:
    "This invoice was recorded without amounts, so the PDF and your GST returns take the order's.",
  makePdfConfirm: 'Make PDF',
  makePdfKeep: 'Keep recorded amounts and make PDF',
  madePdf: (number: string) => `PDF made for ${number}`,
  makePdfFailed: 'Could not make the PDF',
  /** Badge in the Invoices list and line on the invoice page once Make PDF ran. */
  pdfMade: `Recorded · PDF made in ${siteConfig.brand.name}`,
  pdfMadeHelp: `Invoiced outside ${siteConfig.brand.name} under this number and date. ${siteConfig.brand.name} made its PDF with Make PDF, so it prints and emails like any invoice.`,
  /** A cancelled recorded invoice: no Make PDF until it is issued again. */
  cancelledNoPdf: 'Cancelled. Restore it so it is issued again, then make its PDF.',
} as const
