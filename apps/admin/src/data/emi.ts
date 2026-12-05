/** Copy for the EMI & pay later app's admin page. Plain words: merchants are not technical. */
export const emiContent = {
  title: 'EMI & pay later',
  subtitle: 'Show shoppers they can pay in parts, right under the product price.',
  save: 'Save',
  discard: 'Discard',
  unsaved: 'Unsaved changes',
  saved: 'Saved',
  failed: 'Could not save. Try again.',
  status: {
    ready: 'Live. Shoppers see this on product pages.',
    off: 'Turned off. Shoppers do not see EMI offers.',
    noProvider: 'Tick at least one provider below so shoppers see an EMI offer.',
    notReady: 'None of the ticked providers is ready yet. Each one below says what it needs.',
  },
  show: {
    title: 'Product pages',
    label: 'Show EMI offers',
    help: 'Adds “or ₹X/month” under the price, with View plans for every plan.',
  },
  providers: {
    title: 'Who gives the EMI',
    help: 'Tick each one to show. The line under the price names the one with the lowest monthly amount.',
    options: {
      razorpay: {
        label: 'Razorpay EMI',
        help: 'Card EMI and pay later inside Razorpay checkout. Its plans list shows Razorpay’s own offers box with your banks and offers.',
      },
      snapmint: {
        label: 'Snapmint',
        help: 'EMI on UPI and debit cards, no credit card needed. Shows the plans Snapmint set for your account, with the part paid now.',
      },
      cashfree: {
        label: 'Cashfree EMI',
        help: 'Card EMI and pay later inside Cashfree checkout. Shows a simple monthly estimate.',
      },
    },
    ready: 'Ready',
    notConnected: (name: string) => `Not connected. It shows once ${name} is taking payments.`,
    connectLink: (name: string) => `Connect ${name}`,
    emiOff: 'Turn on EMI at checkout first, so shoppers can actually pay in parts.',
    emiOffLink: 'Open payment settings',
    officialWidget: 'Using Razorpay’s offers box with your Razorpay key.',
  },
  minPrice: {
    title: 'Lowest price',
    label: 'Only show on products from (₹)',
    help: 'Cheaper products show nothing. Most lenders start at ₹1,000.',
  },
  preview: {
    title: 'Preview',
    example: (price: string) => `On a ${price} product:`,
    line: (monthly: string) => `or from ${monthly}/month with EMI · View plans`,
    note: 'Simple estimate over 12 months. Snapmint shows its own plans, and the bank or lender sets the final plan at checkout.',
  },
} as const
