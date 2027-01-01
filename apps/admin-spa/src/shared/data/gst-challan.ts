/**
 * Delivery challans (GST invoices app): the dialog that makes one from the order page and its rows
 * on the Invoices card. It says what the paper is and leaves the tax question to the accountant.
 * No em or en dashes.
 */
export const gstChallanContent = {
  dialog: {
    title: 'Make delivery challan',
    body: 'The paper that travels with goods sent without a GST invoice, such as a free replacement. Stock, payment, order status and GST invoices stay as they are.',
    loading: 'Checking the order',
    reason: 'Reason for sending',
    reasonHelp: 'Printed on the challan.',
    value: 'Declared value',
    valueHelp: 'What the goods are worth, before GST. It starts at their usual price.',
    valueInvalid: 'Enter an amount above ₹0.',
    missingHsn: (items: string[]) =>
      `No HSN code: ${items.join(', ')}. Add it on the product first, or the challan prints without it.`,
    inQueue:
      'This order is also in the invoice queue and stays there. If it needs no GST invoice, remove it from the queue.',
    advice: 'Not sure this is the right paper for this parcel? Ask your accountant first.',
    submit: 'Make and print',
    failed: 'Could not make the delivery challan. Try again.',
  },
  made: (number: string) => `Delivery challan ${number} is ready`,
  /** A second click, or someone else made it first: the same paper, no new number. */
  alreadyMade: (number: string) => `This order already has delivery challan ${number}`,
  row: {
    kind: 'Delivery challan',
    cancelled: 'Cancelled',
    print: 'Print',
    download: 'Download',
    cancel: 'Cancel',
    failed: 'Could not open the delivery challan. Try again.',
  },
  cancel: {
    title: (number: string) => `Cancel delivery challan ${number}?`,
    body: 'Its number stays used. A new challan for this order gets the next number.',
    confirm: 'Cancel challan',
    keep: 'Keep it',
    done: (number: string) => `Delivery challan ${number} cancelled`,
    failed: 'Could not cancel the delivery challan. Try again.',
  },
}
