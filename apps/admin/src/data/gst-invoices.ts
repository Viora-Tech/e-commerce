/** Every word in the GST invoices app screens. No em or en dashes. */

const kinds = {
  tax_invoice: 'Tax invoice',
  credit_note: 'Credit note',
  packing_slip: 'Packing slip',
  order_confirmation: 'Order confirmation',
  receipt_voucher: 'Receipt voucher',
  refund_voucher: 'Refund voucher',
} as const

const statuses = { draft: 'In queue', issued: 'Issued', cancelled: 'Cancelled' } as const

export const gstInvoicesContent = {
  kinds,
  statuses,
  settings: {
    title: 'Settings',
    intro:
      'Your GST details, numbering series, documents and how the PDF looks. The preview updates as you type.',
    save: 'Save',
    discard: 'Discard',
    unsaved: 'Unsaved invoice settings',
    saved: 'Invoice settings saved',
    failed: 'Could not save the invoice settings',
    previewOf: 'Preview',
    previewing: 'Rendering preview',
    previewFailed: 'The preview could not be drawn. Check the fields on the left.',
    groups: {
      seller: {
        title: 'Business details',
        body: 'Printed as the supplier on every document (CGST rule 46).',
        legalName: 'Legal name',
        legalNameHelp: 'As registered for GST.',
        gstin: 'GSTIN',
        gstinHelp: 'Checked against its check digit as you type.',
        state: 'State',
        statePlaceholder: 'Choose a state',
        line1: 'Address line 1',
        line2: 'Address line 2',
        city: 'City',
        pincode: 'PIN code',
        email: 'Email',
        phone: 'Phone',
        logo: 'Logo',
        signature: 'Signature',
        signatory: 'Signatory name',
        choose: 'Choose from Files',
        remove: 'Remove',
        pickLogo: 'Choose a logo',
        pickSignature: 'Choose a signature image',
        pickEmpty: 'Upload images on Content, Files first.',
      },
      numbering: {
        title: 'Numbering series',
        body: 'Each series counts on its own and restarts at 1 on 1 April. At most 16 characters: letters, digits, / and -.',
        name: 'Name',
        kind: 'Document',
        rule: 'Used for',
        pattern: 'Prefix',
        patternHelp:
          '{FY} prints the financial year, e.g. 26-27. {GST} prints the GST number’s invoice prefix (or its state letters), so each GST number’s invoices look different.',
        pad: 'Digits',
        previous: 'Last number from your previous system',
        previousHelp:
          'This financial year only, e.g. VI/EXP/26-27/001. Printed in the sales register so your CA sees where the numbers switched.',
        next: (n: string) => `Next: ${n}`,
        add: 'Add series',
        remove: 'Remove',
        rules: { domestic: 'Domestic', export: 'Export', b2b: 'B2B (buyer GSTIN)' },
        hsnDigits: 'HSN digits',
        hsnHelp: '4 digits up to Rs 5 crore turnover last year, 6 above (Notification 78/2020).',
        defaultHsn: 'Default HSN',
        defaultHsnHelp: 'Used for products without an HSN code.',
      },
      exports: {
        title: 'Exports',
        body: 'Orders shipped outside India are zero-rated (IGST Act section 16).',
        mode: 'Export under',
        modes: {
          lut: 'Letter of Undertaking, without IGST',
          igst: 'Payment of IGST, refund claimed later',
        },
        lutNumber: 'LUT reference number',
        lutFy: 'LUT valid for financial year',
        lutFyHelp: 'For example 2026-27. Renew it every April.',
      },
      look: {
        title: 'Template and style',
        body: 'Pick a layout, then make it yours.',
        template: 'Template',
        color: 'Accent colour',
        font: 'Font',
        paper: 'Paper',
        fonts: { inter: 'Inter', noto: 'Noto Sans', geist: 'Geist' },
        templates: {
          classic: { label: 'Classic', description: 'Accent header, tinted cards.' },
          minimal: { label: 'Minimal', description: 'Ruled grid, no fills.' },
          compact: { label: 'GST compact', description: 'One column, A5 and thermal friendly.' },
          polish: { label: 'Logo left', description: 'Colour header band, logo on the left.' },
          'polish-centre': {
            label: 'Logo centre',
            description: 'Colour header band, logo and number centred.',
          },
          'polish-right': {
            label: 'Logo right',
            description: 'Colour header band, logo on the right, signature on the left.',
          },
          'polish-minimal': {
            label: 'White header',
            description: 'White header under a colour rule, colour accents.',
          },
        },
      },
      issuing: {
        title: 'Queue and delivery',
        body: 'When orders join the invoice queue and where shoppers find their invoices.',
        issueOn: 'Queue orders',
        issueOptions: {
          payment: 'When payment is received',
          fulfilment: 'When the order ships',
          manual: 'Only when I add them',
        },
        autoIssue: 'Issue queued invoices straight away',
        preorderTag: 'Pre-order tag',
        preorderTagHelp:
          'Orders with this tag are invoiced at dispatch; payment before that gets a receipt voucher.',
        preorderAtPayment: 'Invoice pre-orders at payment instead',
        preorderAtPaymentWarn:
          'This brings the tax forward to the payment month, and cancelling a pre-order then needs a credit note.',
        gstr9: 'Annual return (GSTR-9) filed on',
        gstr9Help:
          'Credit notes for that year stop on this date or 30 November, whichever is earlier.',
        emailLink: 'Link the invoice in order emails',
        storefrontLink: 'Show a download link on the order page',
        barcode: 'Barcode shows',
        barcodeOptions: { order: 'Order number', document: 'Invoice number' },
      },
      documents: {
        title: 'Documents',
        body: 'Each document has its own switch, template and email attachment.',
        kinds,
        enabled: 'On',
        attach: 'Attach to email',
        template: 'Template',
        sameAsStore: 'Store template',
        templateNames: {
          classic: 'Classic',
          minimal: 'Minimal',
          compact: 'GST compact',
          polish: 'Logo left',
          'polish-centre': 'Logo centre',
          'polish-right': 'Logo right',
          'polish-minimal': 'White header',
        },
        packingPrices: 'Show prices on packing slips',
        fields: 'Show on this document',
        labels: 'Rename labels',
        fieldNames: {
          sku: 'SKU',
          hsn: 'HSN',
          discount: 'Discount column',
          unit: 'Unit',
          taxBreakup: 'Tax breakup',
          signature: 'Signature',
          terms: 'Terms',
          notes: 'Notes',
          customerGstin: 'Customer GSTIN',
          paymentMethod: 'Payment method',
          barcode: 'Barcode',
        },
        labelNames: {
          title: 'Title',
          billTo: 'Bill to',
          shipTo: 'Ship to',
          item: 'Item',
          quantity: 'Qty',
          price: 'Price',
          amount: 'Amount',
          total: 'Total',
          terms: 'Terms',
          notes: 'Notes',
          signature: 'Authorised signatory',
        },
      },
      text: {
        title: 'Terms and notes',
        body: 'Printed at the foot of the document.',
        terms: 'Terms',
        notes: 'Notes',
        footer: 'Footer',
      },
    },
  },
  queue: {
    title: 'Invoices waiting to be issued',
    subtitle:
      'Orders waiting for a tax invoice. Numbers are given only when you issue, in invoice date order.',
    setup: {
      heading: 'Finish setting up GST invoices',
      body: 'Add your business GSTIN so invoices are correct before you issue the first one.',
      gstin: 'Add your GSTIN',
      gstinAction: 'Go to settings',
    },
    from: 'From',
    to: 'To',
    addPlaceholder: 'Order numbers to add, e.g. 1042, 1043',
    add: 'Add orders',
    added: (n: number) => (n === 1 ? '1 order added' : `${n} orders added`),
    notFound: (list: string) => `Not found: ${list}`,
    remove: 'Remove from queue',
    review: 'Review and issue',
    selected: (n: number) => `${n} selected`,
    columns: {
      order: 'Order',
      buyer: 'Buyer',
      eligible: 'Due since',
      dispatched: 'Dispatched',
      total: 'Total',
    },
    export: (country: string) => `Export to ${country}`,
    reviewBody:
      'Set each invoice date (default: dispatch date, else today). Numbers follow the dates; move rows with the same date to change their order. Once issued, a number never changes.',
    invoiceDate: 'Invoice date',
    number: 'Number',
    preview: 'Preview numbers',
    confirm: (n: number) => `Issue ${n} ${n === 1 ? 'invoice' : 'invoices'}`,
    issued: (n: number) => `${n} issued`,
    back: 'Back',
    failed: 'Could not complete that',
  },
  detail: {
    back: 'All invoices',
    /** The line under the title: the invoice date and its order (the number is in the title). */
    summary: (order: string, date: string | null) =>
      date ? `${date} · Order ${order}` : `Order ${order}`,
    download: 'Download PDF',
    print: 'Print',
    cancel: 'Cancel invoice',
    cancelReason: 'Reason for cancelling',
    cancelled: 'Invoice cancelled; its number stays used.',
    reported: (period: string) =>
      `Reported in GSTR-1 for ${period}. It can no longer be cancelled; issue a credit note from the order instead.`,
    b2bCreditNotice:
      'For a registered buyer, the tax reduction on a credit note depends on the buyer accepting it in IMS and reversing the input tax credit.',
    shipping: 'Export details',
    port: 'Port code',
    billNo: 'Shipping bill number',
    billDate: 'Shipping bill date',
    currency: 'Currency',
    rate: 'Rate to INR',
    saveShipping: 'Save export details',
    saved: 'Saved',
    fields: {
      number: 'Number',
      date: 'Invoice date',
      order: 'Order',
      status: 'Status',
      total: 'Total',
      series: 'Series',
    },
  },
  orderCard: {
    title: 'Invoices',
    all: 'All invoices',
    empty: 'No invoice for this order yet. Add it to the queue below to generate one.',
    queue: 'Add to invoice queue',
    openQueue: 'Open queue',
    /** The card's one line (Figma "Order page · Right column review", change 7). */
    noInvoice: 'No invoice yet',
    addToQueue: 'Add to queue',
    inQueue: 'In the invoice queue',
    downloadInvoice: 'Download invoice',
    editGstin: 'Buyer GSTIN',
    issueSlip: 'Packing slip',
    issueConfirmation: 'Order confirmation',
    view: 'View',
    download: 'Download',
    regenerate: 'Regenerate',
    /** Why an issued invoice is not edited, and the lawful ways to change it (issue 1009). */
    changes: {
      toggle: 'Need to change this invoice?',
      body: 'This invoice can no longer be edited (its month is filed or the GSTR-1 due date has passed). Changes go through a new document.',
      open: [
        'Items or shipping changed: edit the order. When the edit adds to the bill, this invoice is cancelled and re-issued for you; when it lowers it, refund the difference and issue a credit note.',
        'Anything else: open the invoice, cancel it (its number stays used), then add the order to the queue again.',
        'Missing the buyer GSTIN: save it below and the invoice is redrawn.',
      ],
      reported: [
        'This invoice is already in a filed GSTR-1, so it can no longer be cancelled.',
        'To reduce it: refund the amount on the order, then issue a credit note here.',
        'To add to it: issue a new invoice for the extra amount.',
      ],
      openInvoice: 'Open invoice',
    },
    creditNote: 'Issue credit note',
    refundLabel: (amount: string) => `Refund of ${amount}`,
    buyerGstin: 'Buyer GSTIN',
    buyerGstinHelp: 'For a business buyer. Saved on the queued invoice, or on an unreported one.',
    saveGstin: 'Save GSTIN',
    queued: 'Added to the invoice queue',
    failed: 'Could not complete that',
    pdfFailed: 'PDF failed',
    b2bNotice:
      'Credit notes to a registered buyer reduce your tax only once the buyer accepts them in IMS.',
    kinds,
    statuses,
    settings: 'Invoice settings',
  },
  list: {
    title: 'Invoices',
    subtitle: 'Issued and cancelled documents. Drafts wait in the queue.',
    search: 'Search number, buyer or GSTIN',
    from: 'From',
    to: 'To',
    all: 'All documents',
    kindFilter: 'Document type',
    tabs: {
      tax_invoice: 'Tax invoices',
      credit_note: 'Credit notes',
      vouchers: 'Vouchers',
      exports: 'Exports',
      all: 'All documents',
    },
    month: 'Month',
    previousMonth: 'Previous month',
    nextMonth: 'Next month',
    columns: {
      number: 'Number',
      kind: 'Type',
      order: 'Order',
      buyer: 'Buyer',
      date: 'Date',
      status: 'Status',
      tax: 'Tax',
      total: 'Total',
    },
    empty: 'Nothing issued in this range.',
    selected: (n: number) => `${n} selected`,
    selectAll: 'Select everything matching',
    allSelected: 'Everything matching is selected',
    download: 'Download zip',
    print: 'Print',
    email: 'Email to buyers',
    emailQueued: (n: number) => `Emailing ${n} documents`,
    emailProgress: (sent: number, failed: number, total: number) =>
      `${sent} of ${total} sent${failed ? `, ${failed} failed` : ''}`,
    working: 'Preparing files',
    failed: 'Could not prepare the files',
    previous: 'Previous',
    next: 'Next',
  },
} as const

/**
 * The invoice queue with nothing in it: what the queue is and how orders get there. `when`
 * follows the store's "Queue orders" setting.
 */
export const gstQueueEmptyContent = {
  heading: 'No orders waiting for an invoice',
  body: 'This queue holds orders that are ready for a tax invoice but not yet issued. Check the dates, then issue them together; numbers are given only then.',
  when: {
    payment: 'Orders join here when their payment is received.',
    fulfilment: 'Orders join here when they ship.',
    manual: 'Orders join here only when you add them by number from the More menu.',
  },
  next: 'To invoice an order now, open the More menu and choose Add orders by number.',
  settings: 'Change when orders join',
  orders: 'View orders',
  filtered: 'Nothing waiting between these dates. Clear the dates to see the whole queue.',
} as const

/**
 * The "GST number" picker at the top of the GST invoices pages. Each GST number (one per
 * state) numbers its own invoices and files its own GSTR-1.
 */
export const gstNumberPickerContent = {
  label: 'GST number',
  all: 'All GST numbers',
  option: (state: string, gstin: string) => `${state} · ${gstin}`,
  main: '(main)',
  cancelled: '(cancelled)',
} as const

/** Numbering settings: move one saved series' next number (e.g. exports carrying on from an old system). */
export const gstSeriesNextContent = {
  label: 'Next number',
  help: 'Carry on from your previous billing system. Numbers already used this financial year cannot be picked again.',
  placeholder: 'e.g. 2',
  set: 'Set',
  setting: 'Setting',
  saved: (n: string) => `Next invoice in this series: ${n}`,
  unsaved: 'Save the series first, then set its next number.',
  failed: 'Could not set the next number',
} as const

/** The Returns tab: one GST number's GSTR-1 and GSTR-3B for a month, and the filing switches. */
export const gstReturnsContent = {
  title: 'Returns',
  subtitle:
    'GSTR-1 and GSTR-3B for one GST number and month. Download the GSTR-1 file for the portal, copy the GSTR-3B figures, then mark the month filed.',
  monthLabel: 'Month',
  loading: 'Working out the return',
  failed: 'Could not complete that',
  filedOn: (date: string) => `Marked filed on ${date}`,
  notFiled: 'Not marked filed yet',
  downloads: {
    title: 'Downloads',
    json: 'GSTR-1 JSON',
    jsonHelp: 'Upload on the GST portal: Returns › GSTR-1 › Prepare offline › Upload.',
    summaryCsv: 'GSTR-1 summary (CSV)',
    tableCsvs: 'GSTR-1 tables (CSV zip)',
    gstr3bCsv: 'GSTR-3B (CSV)',
    gstr3bPdf: 'GSTR-3B (PDF)',
    salesRegister: 'Sales register (Excel)',
    salesRegisterHelp:
      'For your CA: goods, service, export and credit note tabs with a summary, one row per invoice line.',
  },
  warnings: {
    title: 'Check before you upload',
    none: 'Nothing to fix. Every invoice has an HSN code and every B2B buyer a valid GSTIN.',
    more: (n: number) => `and ${n} more`,
    codes: {
      missing_hsn: 'Invoices with a missing or short HSN code (the portal needs at least 4 digits)',
      invalid_buyer_gstin:
        'B2B invoices whose buyer GSTIN is not valid: the portal will reject them',
      business_without_gstin:
        'Billed to a business name with no GSTIN: reported as sales to consumers. Add the GSTIN on the order before the invoice is reported if the buyer is registered',
      bad_document_number:
        'Document numbers the portal will not take (16 characters at most: letters, digits, / and -)',
      bad_rate: 'Invoices with a GST rate the portal has no row for',
      cancelled:
        'Cancelled this month: counted as cancelled in the document summary, left out of every other table. Delete them on the portal if you uploaded them earlier',
      cancelled_after_filing:
        'Cancelled after the month was marked filed: amend or delete them on the portal',
      orphan_credit_note:
        'Credit notes whose invoice could not be found: they are left out of the return, add them on the portal',
      negative_b2cs:
        'B2C small rows below zero after credit notes (place of supply and rate): check them on the portal',
      negative_hsn_quantity:
        'HSN codes with more units returned than sold this month: reported with quantity 0',
      composition:
        'Bills of supply under the composition scheme: composition dealers file CMP-08 and GSTR-4, not GSTR-1',
    },
  },
  gstr1: {
    title: 'GSTR-1',
    table: 'Table',
    documents: 'Documents',
    taxable: 'Taxable value',
    igst: 'IGST',
    cgst: 'CGST',
    sgst: 'SGST',
    empty: 'No invoices or credit notes this month.',
    tables: {
      b2b: '4A B2B invoices',
      b2cl: '5 B2C large (inter-state over ₹1 lakh)',
      b2cs: '7 B2C small (net of credit notes)',
      exp: '6A Exports',
      cdnr: '9B Credit notes, registered',
      cdnur: '9B Credit notes, unregistered',
      nil: '8 Nil rated',
      hsn: '12 HSN summary (rows)',
    } as Record<string, string>,
    docsTitle: '13 Documents issued',
    docTypes: {
      1: 'Invoices for outward supply',
      5: 'Credit notes',
      6: 'Receipt vouchers',
      8: 'Refund vouchers',
    } as Record<number, string>,
    from: 'From',
    to: 'To',
    total: 'Total',
    cancelled: 'Cancelled',
    net: 'Net issued',
  },
  gstr3b: {
    title: 'GSTR-3B',
    subtitle: 'Type these into the portal. Worked out from this month’s GSTR-1, so the two agree.',
    nature: 'Nature of supplies',
    cess: 'Cess',
    rows: {
      outwardTaxable:
        '3.1(a) Outward taxable supplies (other than zero rated, nil rated and exempted)',
      zeroRated: '3.1(b) Outward taxable supplies (zero rated)',
      nilExempt: '3.1(c) Other outward supplies (nil rated, exempted)',
    },
    interStateTitle: '3.2 Inter-state supplies to unregistered persons',
    interStateNote:
      'The portal fills 3.2 from your GSTR-1 and does not let you edit it; check it matches.',
    placeOfSupply: 'Place of supply',
    noneInterState: 'No inter-state sales to unregistered buyers this month.',
    noItc:
      'Input tax credit (Table 4) is not included: the store does not record the GST on your purchases. Take it from your GSTR-2B.',
  },
  periods: {
    title: 'Filing status',
    month: 'Month',
    status: 'Status',
    filed: 'GSTR-1 filed',
    closed: 'Closed',
    open: 'Open',
    view: 'View',
    markFiled: 'Mark filed',
    unmarkFiled: 'Mark not filed',
    close: 'Close period',
    reopen: 'Reopen',
    note: 'Mark a month filed once you file it: its invoices can then only be corrected by credit notes or amendments in a later return. Same-month fixes before GSTR-3B can go in GSTR-1A. Close a month to stop issuing or backdating into it.',
  },
} as const

/**
 * The invoice page's line for an order paid in another currency (owner, 11 Dec 2026): what the
 * customer paid, and whether the rupee figures are the gateway's credited amount yet.
 */
export const gstCustomerPaidContent = {
  label: 'Customer paid',
  rupeeValue: 'Value in rupees',
  madeIn:
    'Made in the currency the customer paid in. Your GST returns and reports use the value in rupees.',
  settled: 'Rupee figures are what the payment gateway credited, before its fee.',
  pending:
    'Rupee figures are the order total until the payment gateway reports the amount it credited. Rebuild the invoice after that to use it.',
} as const
