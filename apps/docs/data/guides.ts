/**
 * Every guide a "Related guides" block can point at, keyed by a short id. Pages list ids
 * (`<RelatedGuides ids={['orders', 'payments']} />`) so titles and one-liners are written
 * once, here.
 */
export const guides = {
  'getting-started': {
    href: '/merchant-guide/start-here/welcome',
    icon: 'rocket',
    title: 'Getting started',
    description: 'Log in with a one-time code, pick a store, read the dashboard.',
  },
  'set-up': {
    href: '/merchant-guide/start-here/set-up-your-store',
    icon: 'checklist',
    title: 'Set up your store',
    description: 'The day-one checklist: details, GSTIN, products, payments, shipping.',
  },
  'going-live': {
    href: '/merchant-guide/start-here/going-live',
    icon: 'flag',
    title: 'Going live',
    description: 'Everything to check before you share your store link.',
  },
  products: {
    href: '/merchant-guide/products/products-collections',
    icon: 'package',
    title: 'Products and collections',
    description: 'Variants, prices, HSN codes, stock, pre-orders and collections.',
  },
  orders: {
    href: '/merchant-guide/orders/orders',
    icon: 'receipt',
    title: 'Orders',
    description: 'Order, payment and fulfilment statuses, and what to do next.',
  },
  customers: {
    href: '/merchant-guide/customers/customers',
    icon: 'book',
    title: 'Customers',
    description: 'Edit a customer and keep their saved addresses up to date.',
  },
  settings: {
    href: '/merchant-guide/settings',
    icon: 'checklist',
    title: 'Settings',
    description: 'The setup checklist, the six settings groups, search, and your store details.',
  },
  notifications: {
    href: '/merchant-guide/settings/notifications',
    icon: 'sparkle',
    title: 'Notifications',
    description: 'The messages customers get, previews, tests, and email or WhatsApp.',
  },
  'sender-email': {
    href: '/merchant-guide/settings/sender-email',
    icon: 'sparkle',
    title: 'Send emails from your own address',
    description: 'support@yourshop.in on every email: the DNS records and where to add them.',
  },
  shipping: {
    href: '/merchant-guide/settings/shipping',
    icon: 'truck',
    title: 'Shipping & delivery',
    description: 'Delivery prices, your boxes, when orders go out, which courier ships.',
  },
  shipments: {
    href: '/merchant-guide/orders/shipments',
    icon: 'truck',
    title: 'Shipments',
    description: 'Connect a courier, book, print labels, pickups and delivery problems.',
  },
  returns: {
    href: '/merchant-guide/orders/returns-and-rto',
    icon: 'receipt',
    title: 'Returns and RTO',
    description:
      'Return rules, handling a return from request to refund, and parcels that come back.',
  },
  'online-store': {
    href: '/merchant-guide/online-store/website-builder',
    icon: 'paintbrush',
    title: 'Online store',
    description: 'Themes, the editor, sections, app blocks, saving and publishing.',
  },
  apps: {
    href: '/merchant-guide/apps/app-store',
    icon: 'puzzle',
    title: 'Apps',
    description: 'Built-in apps and connections: install, set up, uninstall.',
  },
  growth: {
    href: '/merchant-guide/growth/overview',
    icon: 'sparkle',
    title: 'Growth',
    description: 'Sales by source, tagged links, campaigns and automations.',
  },
  reports: {
    href: '/merchant-guide/analytics/reports',
    icon: 'sparkle',
    title: 'Reports',
    description:
      'Ask a question in plain words, save the reports you check often, start from templates.',
  },
  payments: {
    href: '/merchant-guide/money-and-gst/payments',
    icon: 'card',
    title: 'Payments',
    description: 'Get paid online, ways to pay, the ₹1 test order, fees and unpaid-order rules.',
  },
  cashfree: {
    href: '/merchant-guide/money-and-gst/cashfree',
    icon: 'card',
    title: 'Cashfree',
    description: 'Connect Cashfree with two keys; no webhook to set up.',
  },
  'emi-pay-later': {
    href: '/merchant-guide/apps/emi-and-pay-later',
    icon: 'card',
    title: 'EMI & pay later',
    description: 'Show "or ₹X/month" under product prices, with Razorpay or Cashfree.',
  },
  gst: {
    href: '/merchant-guide/money-and-gst/gst-invoices',
    icon: 'invoice',
    title: 'GST invoices',
    description: 'Tax invoices, credit notes, numbering and GSTR-1 export.',
  },
  security: {
    href: '/merchant-guide/money-and-gst/security',
    icon: 'shield',
    title: 'Security and data protection',
    description: 'Logins, store isolation, encrypted secrets and backups.',
  },
  stock: {
    href: '/merchant-guide/stock/overview',
    icon: 'package',
    title: 'Stock overview',
    description: 'Inventory, purchase orders, inbound shipments, suppliers and transfers.',
  },
  inventory: {
    href: '/merchant-guide/stock/inventory',
    icon: 'package',
    title: 'Inventory',
    description: 'Counts per place, fix a count, adjust many at once, stock history.',
  },
  'purchase-orders': {
    href: '/merchant-guide/stock/purchase-orders',
    icon: 'receipt',
    title: 'Purchase orders and landed cost',
    description: 'Order from suppliers, upload bills, and see what each product really costs.',
  },
  'add-supplier': {
    href: '/merchant-guide/stock/add-a-supplier',
    icon: 'book',
    title: 'Add a supplier',
    description: 'Save a supplier once, with the currency they bill in.',
  },
  'create-purchase-order': {
    href: '/merchant-guide/stock/create-a-purchase-order',
    icon: 'receipt',
    title: 'Create a purchase order',
    description: 'Products, prices in the supplier currency, exchange rate, mark as ordered.',
  },
  'create-inbound-shipment': {
    href: '/merchant-guide/stock/create-an-inbound-shipment',
    icon: 'truck',
    title: 'Create an inbound shipment',
    description: 'Bill of Entry, port and tracking, with the purchase orders it carries.',
  },
  'add-import-charges': {
    href: '/merchant-guide/stock/add-import-charges',
    icon: 'invoice',
    title: 'Add import charges',
    description: 'BCD, SWS, IGST, freight, CHA and bank bills, typed or read from uploads.',
  },
  'split-a-charge': {
    href: '/merchant-guide/stock/split-a-charge',
    icon: 'flow',
    title: 'Split a charge yourself',
    description: 'By weight, value or quantity, only some products, or amount per product.',
  },
  'free-samples': {
    href: '/merchant-guide/stock/free-samples',
    icon: 'package',
    title: 'Free samples',
    description: 'Set the line to Free sample: price 0 and no charges, so it lands at ₹0.',
  },
  'supplier-replacements': {
    href: '/merchant-guide/stock/supplier-replacements',
    icon: 'package',
    title: 'Replacements from the supplier',
    description: 'The Replacement line type, which price it takes, and rejecting damaged units.',
  },
  'receive-stock': {
    href: '/merchant-guide/stock/receive-stock',
    icon: 'truck',
    title: 'Receive stock',
    description: 'Accept and reject, part deliveries, and how the cost is averaged.',
  },
  'check-landed-cost': {
    href: '/merchant-guide/stock/check-landed-cost',
    icon: 'card',
    title: 'Check the landed cost',
    description: 'Read the table, fix charges and rates, and what happens to stock.',
  },
  'import-checklist': {
    href: '/merchant-guide/stock/import-checklist',
    icon: 'checklist',
    title: 'Import checklist',
    description: 'Every step of an import in order, and the mistakes that happen most.',
  },
  transfers: {
    href: '/merchant-guide/stock/transfers',
    icon: 'truck',
    title: 'Transfers',
    description: 'Move stock between your own places.',
  },
  locations: {
    href: '/merchant-guide/settings/locations',
    icon: 'package',
    title: 'Locations & warehouses',
    description:
      'Which GST number each place bills under, which ships online orders, courier pickup.',
  },
  'multi-warehouse': {
    href: '/merchant-guide/money-and-gst/several-warehouses-and-gst',
    icon: 'invoice',
    title: 'Several warehouses and GST',
    description:
      'How orders split into parcels, and what that means for invoices and credit notes.',
  },
  profit: {
    href: '/merchant-guide/analytics/profit',
    icon: 'card',
    title: 'Profit',
    description: 'What each order, product and month really earned.',
  },
  analytics: {
    href: '/merchant-guide/analytics/overview',
    icon: 'flow',
    title: 'Analytics',
    description: 'Overview, reports, the live view and visitors.',
  },
  discounts: {
    href: '/merchant-guide/discounts',
    icon: 'card',
    title: 'Discounts',
    description: 'Codes and automatic discounts, pause, resume and duplicate.',
  },
  glossary: {
    href: '/merchant-guide/help/glossary',
    icon: 'book',
    title: 'Glossary',
    description: 'AWB, NDR, RTO, GSTIN, HSN and other words you will see.',
  },
  'whats-new': {
    href: '/merchant-guide/start-here/whats-new',
    icon: 'sparkle',
    title: "What's new",
    description: 'Everything we shipped, grouped by area.',
  },
  architecture: {
    href: '/developer-docs/getting-started/architecture',
    icon: 'stack',
    title: 'Architecture',
    description: 'The three apps, tenancy, workflows and the scale roadmap.',
  },
  'request-flow': {
    href: '/developer-docs/core-concepts/request-flow',
    icon: 'flow',
    title: 'Request flow',
    description: 'One request, end to end: host, store, RLS, workflow, worker.',
  },
  'first-app': {
    href: '/developer-docs/building/first-app',
    icon: 'code',
    title: 'Build your first app',
    description: 'Manifest, admin page, app block and settings in 15 minutes.',
  },
  plugins: {
    href: '/developer-docs/building/plugins',
    icon: 'plugs',
    title: 'Plugins SDK and app blocks',
    description: 'The full SDK reference: providers, hooks, jobs, pages, blocks.',
  },
  'data-model': {
    href: '/developer-docs/core-concepts/data-model',
    icon: 'database',
    title: 'Data model',
    description: 'Main tables, relationships, roles and RLS.',
  },
  'dev-security': {
    href: '/developer-docs/core-concepts/security',
    icon: 'shield',
    title: 'Security',
    description: 'Encryption, key rotation, backups and access control.',
  },
  'running-locally': {
    href: '/developer-docs/getting-started/running-locally',
    icon: 'terminal',
    title: 'Running locally',
    description: 'Env, Docker, migrate, seed and run the three apps.',
  },
} as const

export type GuideId = keyof typeof guides
export type GuideIcon = (typeof guides)[GuideId]['icon']

export const videoTipCopy = {
  label: 'Video tip',
  placeholder: 'Coming soon: a 30-second video',
}

export const screenshotCopy = {
  label: 'Screenshot',
  placeholder: 'Placeholder, not a real screenshot yet',
}

export const diagramCopy = {
  editBefore: 'To edit, open ',
  editAfter: ' in excalidraw.com, then save it back over the same file.',
}

export const readingTimeCopy = {
  suffix: 'min read',
}
