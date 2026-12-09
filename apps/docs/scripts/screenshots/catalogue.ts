/** The fictional Asha Handlooms catalogue the docs screenshots are taken from. */
export type Item = {
  handle: string
  title: string
  type: string
  price: number
  mrp?: number
  hsn: string
  gst: number
  colours: [string, string][]
  sizes?: string[]
  tags: string[]
}

/** [name, hex] pairs: the first colour of each item also paints its photo. */
export const ITEMS: Item[] = [
  {
    handle: 'indigo-handloom-kurta',
    title: 'Indigo handloom cotton kurta',
    type: 'Kurta',
    price: 1499,
    mrp: 1999,
    hsn: '6211',
    gst: 5,
    colours: [
      ['Indigo', '#2b3a67'],
      ['Rust', '#b4532a'],
    ],
    sizes: ['S', 'M', 'L'],
    tags: ['cotton', 'bestseller'],
  },
  {
    handle: 'kantha-stitch-throw',
    title: 'Kantha stitch throw',
    type: 'Home',
    price: 2499,
    hsn: '6304',
    gst: 18,
    colours: [['Marigold', '#d99a2b']],
    tags: ['home'],
  },
  {
    handle: 'banarasi-silk-saree',
    title: 'Banarasi silk saree',
    type: 'Saree',
    price: 6800,
    mrp: 7900,
    hsn: '5007',
    gst: 5,
    colours: [
      ['Wine', '#7a1f3d'],
      ['Emerald', '#1f6b52'],
    ],
    tags: ['silk', 'festive'],
  },
  {
    handle: 'chanderi-cotton-dupatta',
    title: 'Chanderi cotton dupatta',
    type: 'Dupatta',
    price: 1150,
    hsn: '6214',
    gst: 5,
    colours: [
      ['Ivory', '#e9dfc8'],
      ['Peach', '#e8a586'],
    ],
    tags: ['cotton'],
  },
  {
    handle: 'ikat-cotton-shirt',
    title: 'Ikat cotton shirt',
    type: 'Shirt',
    price: 2199,
    mrp: 2499,
    hsn: '6205',
    gst: 5,
    colours: [['Teal', '#22616b']],
    sizes: ['M', 'L', 'XL'],
    tags: ['cotton', 'men'],
  },
  {
    handle: 'block-print-bedsheet-set',
    title: 'Block-print cotton bedsheet set',
    type: 'Home',
    price: 1899,
    hsn: '6302',
    gst: 5,
    colours: [['Sky', '#5b8db8']],
    tags: ['home', 'bestseller'],
  },
  {
    handle: 'khadi-cotton-tote',
    title: 'Khadi cotton tote',
    type: 'Bag',
    price: 650,
    hsn: '4202',
    gst: 12,
    colours: [['Natural', '#cbb994']],
    tags: ['cotton'],
  },
  {
    handle: 'pashmina-blend-shawl',
    title: 'Pashmina-blend shawl',
    type: 'Shawl',
    price: 4500,
    mrp: 5200,
    hsn: '6214',
    gst: 5,
    colours: [
      ['Charcoal', '#3c3c40'],
      ['Camel', '#a87b4f'],
    ],
    tags: ['wool', 'winter'],
  },
  {
    handle: 'kalamkari-table-runner',
    title: 'Kalamkari table runner',
    type: 'Home',
    price: 899,
    hsn: '6304',
    gst: 5,
    colours: [['Madder', '#9c3b2f']],
    tags: ['home'],
  },
  {
    handle: 'mulmul-cotton-stole',
    title: 'Mulmul cotton stole',
    type: 'Stole',
    price: 799,
    hsn: '6214',
    gst: 5,
    colours: [
      ['Sage', '#8fa98b'],
      ['Blush', '#e3b7b0'],
    ],
    tags: ['cotton'],
  },
  {
    handle: 'handwoven-jute-rug',
    title: 'Handwoven jute rug',
    type: 'Home',
    price: 3200,
    hsn: '5702',
    gst: 5,
    colours: [['Jute', '#b08d57']],
    tags: ['home'],
  },
  {
    handle: 'handloom-towel-set',
    title: 'Handloom cotton towel set',
    type: 'Home',
    price: 1250,
    hsn: '6302',
    gst: 5,
    colours: [['Sand', '#d9c6a5']],
    tags: ['home', 'cotton'],
  },
]

export const COLLECTIONS = [
  { handle: 'sarees-and-dupattas', title: 'Sarees and dupattas', types: ['Saree', 'Dupatta'] },
  { handle: 'home-linen', title: 'Home linen', types: ['Home'] },
  { handle: 'everyday-cotton', title: 'Everyday cotton', types: ['Kurta', 'Shirt', 'Stole'] },
]

/**
 * The demo import the Stock guides describe (seed.ts `seedImport`): one supplier abroad, one
 * purchase order in USD with a free sample line at price 0, and one inbound shipment carrying
 * it with the Bill of Entry charges and a by-weight freight charge. Fixed ids so capture.ts can
 * open the pages directly. Every name and number here is made up.
 */
export const IMPORT_DEMO = {
  supplierId: '5d0c1a52-6e8b-4f3a-9c1e-2a7b9d4e0101',
  purchaseOrderId: '5d0c1a52-6e8b-4f3a-9c1e-2a7b9d4e0201',
  shipmentId: '5d0c1a52-6e8b-4f3a-9c1e-2a7b9d4e0301',
  supplier: {
    name: 'Himal Weaves Pvt Ltd',
    country: 'NP',
    currency: 'USD',
    email: 'orders@himalweaves.example',
    phone: '+977 1 555 0142',
    address: 'Lalitpur Industrial Estate, Lalitpur, Nepal',
    paymentTerms: '30% advance, the rest before dispatch',
  },
  /** Rupees for 1 USD on the (made-up) Bill of Entry. */
  fxRate: '85',
  /**
   * handle → units, USD cents per unit, grams per unit and line type. The runner is the free
   * sample (line type Free sample: price 0, no share of any charge).
   */
  lines: [
    { handle: 'pashmina-blend-shawl', quantity: 20, priceCents: 2000, grams: 350, kind: 'normal' },
    { handle: 'handwoven-jute-rug', quantity: 5, priceCents: 3000, grams: 2000, kind: 'normal' },
    { handle: 'mulmul-cotton-stole', quantity: 40, priceCents: 500, grams: 100, kind: 'normal' },
    { handle: 'kalamkari-table-runner', quantity: 2, priceCents: 0, grams: 250, kind: 'sample' },
  ],
  shipment: {
    reference: 'HW-AIR-0417',
    billOfEntryNo: '7314826',
    port: 'Delhi Air Cargo',
    carrier: 'dhl',
    trackingNumber: '4829163057',
  },
  /** Shared charges on the shipment, in paise, oldest first (freight first, so it is the first row). */
  charges: [
    { kind: 'freight_insurance', paise: 430_000, gst: 0, split: 'by_weight', payee: 'DHL Express' },
    { kind: 'customs_bcd', paise: 637_500, gst: 0, split: 'by_value', payee: 'Customs' },
    { kind: 'customs_sws', paise: 63_800, gst: 0, split: 'by_value', payee: 'Customs' },
    { kind: 'customs_igst', paise: 375_300, gst: 0, split: 'by_value', payee: 'Customs' },
    {
      kind: 'cha_fee',
      paise: 250_000,
      gst: 45_000,
      split: 'by_value',
      payee: 'Sharma Clearing Agency',
    },
  ],
} as const
