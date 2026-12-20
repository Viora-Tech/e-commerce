/** Copy for serial numbers outside their own pages: receiving, packing, returns, the product switch. */
import type { api } from '@/lib/api-client'

type ClaimResult = Awaited<ReturnType<typeof api.serials.checkClaim>>['result']

/** The switch on the product page's Inventory card. */
export const trackSerialsContent = {
  label: 'Track serial numbers',
  help: 'Scan the serial of every unit when it arrives and when you pack it. Find them in Stock, Serial numbers.',
}

/** Receive items on a purchase order. */
export const receiveSerialsContent = {
  body: 'Enter what arrived. Scan the serials, or print our own stickers when every box has the same barcode.',
  progress: (added: number, accepted: number) => `${added} of ${accepted} serials added`,
  stillMissing: (n: number) => `${n} still missing`,
  sameBarcode: 'Same barcode on every box',
  ownNumber: 'Give each unit its own number',
  made: (made: number, accepted: number) => `${made} of ${accepted} numbers made`,
  waiting: (n: number) => `${n} ${n === 1 ? 'number' : 'numbers'} made`,
  numbersFailed: 'Could not check the numbers already made for this order. Open this again.',
  acceptFirst: 'Enter how many you accept, then add their serials',
  notNeeded: 'No serials needed for this product',
  add: 'Add serials',
  edit: 'Edit serials',
  tooMany: (serials: number, accepted: number) =>
    `${serials} serials for ${accepted} accepted ${accepted === 1 ? 'unit' : 'units'}. Remove ${serials - accepted} or accept more units.`,
  tooManyFor: (name: string) => `${name} has more serials than accepted units`,
  dialog: {
    title: (name: string) => `Serials for ${name}`,
    body: (accepted: number) =>
      `Scan or paste the serials of the ${accepted} accepted ${accepted === 1 ? 'unit' : 'units'}, one per line. You can add the rest later.`,
    list: 'Serial numbers',
    save: 'Save',
    cancel: 'Cancel',
  },
  after: {
    title: (units: number) => `Received ${units} ${units === 1 ? 'unit' : 'units'}`,
    body: 'The stock is in. These serials were not added. Check them and add the right ones in Stock, Serial numbers.',
    close: 'Done',
  },
}

/** Scanning while packing: Fulfil items and Create shipment. */
export const packSerialsContent = {
  title: 'Serial numbers',
  field: 'Scan a serial number',
  placeholder: 'Scan or type, then press Enter',
  add: 'Add',
  progress: (scanned: number, units: number) => `${scanned} of ${units} scanned`,
  partOf: (title: string) => `In ${title}`,
  remove: (serial: string) => `Remove serial ${serial}`,
  missing: (n: number) =>
    `${n} ${n === 1 ? 'unit has' : 'units have'} no serial yet. You can still ship, and it will show as missing.`,
  over: (extra: number) =>
    `Remove ${extra} ${extra === 1 ? 'serial' : 'serials'}: you are packing fewer units.`,
  enough: (name: string) => `Every ${name} you are packing already has a serial.`,
  checkFailed: 'Could not check this serial. Scan it again.',
  addAndPack: 'Add it and pack',
  addAs: (name: string) => `Add it as ${name} and pack`,
}

/** A warranty claim or return: is this the unit we sent? */
export const claimSerialContent = {
  title: {
    match: 'The serial matches the unit we sent',
    other_order: 'This serial belongs to another order',
    not_ours: 'This serial is not one of ours',
    none_recorded: 'No serial was recorded when this was packed',
    no_serial: 'No serial number on this request',
  } satisfies Partial<Record<ClaimResult, string>>,
  /** Ours, but on the shelf, removed or returned: no order to name. */
  noOrder: 'This serial is not with a customer',
  match: (serial: string, order: number) => `${serial} went out with order #${order}.`,
  otherOrder: (serial: string, order: number) => `We sent ${serial} with order #${order}.`,
  otherInStock: (serial: string) =>
    `${serial} is one of your units, but it was not sent with an order. Check the number again.`,
  notOurs: (serial: string) => `${serial} is not in your serial numbers.`,
  noneRecorded: (serial: string) =>
    `${serial} cannot be compared, because it was packed without one.`,
  /** Nobody typed a serial, but the unit was named when it arrived. */
  cameBack: (serials: string) => `${serials} came back`,
  sent: (serials: string) => `We sent: ${serials}.`,
  inform: 'This is only for you to know. You decide what happens next.',
  open: 'Open this serial',
}

/** Receiving a return when more than one unit could have come back. */
export const returnSerialsContent = {
  question: 'Which serial came back?',
  hint: 'Check the number on the item. Not sure? Leave it empty and carry on.',
}
