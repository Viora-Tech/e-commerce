/**
 * The GST invoices app's action rows (owner, 28 Nov 2026): the invoice page's "Email to buyer"
 * with Edit invoice, Print and Download PDF in its ⋯ menu, and the Invoices and Queue bulk
 * bars' ⋯ menus.
 */
export const gstInvoiceActionsContent = {
  detail: {
    email: 'Email to buyer',
    noEmail: 'This order has no email address',
    sending: 'Emailing the invoice',
    sent: (email: string) => `Invoice emailed to ${email}`,
    queued: 'Invoice is on its way to the buyer',
    failed: 'Could not email the invoice',
    more: 'More actions',
    edit: 'Edit invoice',
    editUntil: (due: string) => `Until this month's GSTR-1 is filed (due ${due})`,
    /** ⋯ menu: the same invoice email, only to the signed-in member (owner, 29 Nov 2026). */
    testCopy: 'Send a test copy to me',
    testCopyNote: 'Only to your email, never the buyer',
    testSending: 'Sending a test copy',
    testSent: (email: string) => `Test copy sent to ${email}`,
    testQueued: (email: string) => `Test copy is on its way to ${email}`,
    testFailed: 'Could not send the test copy',
  },
  bulk: {
    more: 'More actions',
    /** Print or Download zip when no ticked document has a PDF (#1842). */
    noPdf: 'None of the selected invoices has a PDF. Recorded invoices need Make PDF first.',
    /** Print or Download zip went ahead without the recorded invoices that have no PDF. */
    leftOut: (n: number) =>
      `${n} recorded ${n === 1 ? 'invoice' : 'invoices'} without a PDF ${n === 1 ? 'was' : 'were'} left out`,
  },
  /** The Queue's bulk bar: Issue N invoices, then ⋯ with these. */
  queueBulk: {
    remove: 'Remove from queue',
  },
} as const
