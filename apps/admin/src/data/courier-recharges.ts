import { siteConfig } from '@commerce/config/site'

/** Copy for courier re-charges: the parcel note, Shipments › Weight disputes, the courier bill import and the product page warning. */

const kg = (grams: number) => `${(grams / 1000).toFixed(2)} kg`

export const courierRechargesContent = {
  kg,
  /** Shipment details (order page, Shipments drawer). */
  note: {
    title: 'Courier charged more',
    weight: (charged: number, sent: number) =>
      `Courier charged ${kg(charged)}, you sent ${kg(sent)}`,
    chargedOnly: (charged: number) => `Courier charged ${kg(charged)}`,
    extra: (amount: string) => `+${amount}`,
    billed: (booked: string, billed: string) => `Booked at ${booked}, billed ${billed}`,
    when: (at: string) => `Charged ${at}`,
    zoneMode: (zone: string | null, mode: string | null) =>
      [zone ? `Zone ${zone}` : null, mode ? `Mode ${mode}` : null].filter(Boolean).join(' · '),
    source: { api: 'From the courier', import: 'From the imported bill' } as Record<string, string>,
    dispute:
      'Raise a weight dispute with the courier with this AWB and a photo of the packed box on a scale.',
    disputes: 'Weight disputes',
  },
  /** Shipments › Weight disputes. */
  disputes: {
    title: 'Weight disputes',
    subtitle:
      'Parcels the courier charged more than you booked, or at a higher weight than you sent. Raise a dispute with the courier for each AWB.',
    button: 'Weight disputes',
    resource: { singular: 'parcel', plural: 'parcels' },
    summary: (count: number, extra: string) =>
      count === 1
        ? `1 parcel re-charged · ${extra} extra`
        : `${count} parcels re-charged · ${extra} extra`,
    columns: {
      order: 'Order',
      awb: 'AWB',
      courier: 'Courier',
      weight: 'Sent → charged',
      extra: 'Extra',
      charged: 'Charged on',
    },
    weightLine: (sent: string, charged: string) => `${sent} → ${charged}`,
    unknown: '—',
    copyWaybills: 'Copy AWBs',
    copied: (n: number) => (n === 1 ? '1 AWB copied' : `${n} AWBs copied`),
    copyFailed: 'Could not copy. Select the AWBs and copy them by hand.',
    allCouriers: 'All couriers',
    empty: 'No re-charged parcels',
    emptyBody:
      'When a courier charges a parcel more than you booked, it shows here. Shiprocket bills are read on their own; import Delhivery’s wallet export or any courier’s bill to check the rest.',
  },
  /** Import a courier bill (Weight disputes page, the Delhivery app). */
  import: {
    button: 'Import courier bill',
    title: 'Import a courier bill',
    body: `Upload the courier’s wallet or billing export. ${siteConfig.brand.name} matches each AWB to your shipments, updates what the parcel cost and shows any re-charge.`,
    courier: 'Courier',
    file: 'Bill file',
    fileHelp:
      'Delhivery: One panel › Billing › Wallet transactions › Download (.xlsx). Any other courier: an .xlsx or .csv with AWB, Amount and Charged weight (kg) columns.',
    fileChosen: (name: string, kb: string) => `${name} · ${kb} KB`,
    choose: 'Choose a file',
    submit: 'Import',
    cancel: 'Cancel',
    busy: 'Reading the bill…',
    tooLarge: 'The file is too large. Export a shorter date range.',
    done: (matched: number, updated: number) => `${matched} parcels matched · ${updated} updated`,
    unmatched: (n: number) =>
      n === 1
        ? '1 AWB in the file is not one of your shipments.'
        : `${n} AWBs in the file are not your shipments.`,
    failed: 'Could not import this file.',
    cardTitle: 'Courier bill',
    cardBody:
      'Delhivery re-weighs parcels after pickup and charges the wallet again. Import its wallet export to bring those charges into profit and Weight disputes.',
  },
  /** Product page. */
  product: {
    title: 'Couriers keep re-weighing this product',
    body: (count: number, days: number, extra: string) =>
      `${count} parcels with this product were charged at a higher weight in the last ${days} days (${extra} extra). Check its weight and box size.`,
    parcel: (order: number, sent: string, charged: string) => `#${order} · ${sent} → ${charged}`,
    view: 'View weight disputes',
  },
}
