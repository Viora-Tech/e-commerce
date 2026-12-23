/**
 * SOURCE OF TRUTH KEYWORDS: CourierOverviewCopy, CourierPickupLocationsCopy
 * WHAT:  the shape of a courier app's Overview and Pickup locations copy. Each courier keeps its
 *        own words in `data/<courier>.ts` (Hindi in `data/hi/`), in this shape.
 * WHY:   the courier apps share one Overview (Delhivery's, Figma 928:11256); only the words and
 *        the Connection rows differ.
 * WHERE: shared/courier-overview-page.tsx and the cards it lays out.
 */

export type CourierTilesCopy = {
  wallet: string
  recharge: string
  lowAlert: (amount: string) => string
  low: (amount: string) => string
  notRecorded: string
  notRecordedNote: string
  update: string
  bookedToday: string
  charged: (amount: string) => string
  noneToday: string
  inTransit: string
  delayed: (n: number) => string
  noneDelayed: string
  rto: string
  rtoOf: (percent: string, n: number) => string
  noneThisMonth: string
}

export type CourierWalletDialogCopy = {
  title: string
  body: string
  label: string
  save: string
  saved: string
}

export type CourierRecentCopy = {
  title: string
  viewAll: string
  columns: { awb: string; order: string; status: string; updated: string }
  empty: string
}

export type CourierPickupCopy = {
  title: string
  add: string
  default: string
  registered: string
  next: (when: string, n: number) => string
  noNext: string
  empty: string
}

export type CourierOverviewCopy = {
  title: string
  subtitle: string
  notConnected: string
  connectCta: string
  /** The courier's panel, where its wallet is recharged. */
  rechargeUrl: string
  tiles: CourierTilesCopy
  recent: CourierRecentCopy
  /** Left out for a courier without pickup places of ours (Shipway picks a warehouse id). */
  pickup?: CourierPickupCopy
  connection: { title: string; edit: string }
  walletDialog: CourierWalletDialogCopy
  /** The Courier bill card's line; Delhivery's wallet-export line when left out. */
  billBody?: string
}

export type CourierPickupLocationsCopy = {
  title: string
  subtitle: string
  manage: string
  changeDefault: string
  columns: { place: string; registered: string; address: string; next: string }
  next: (when: string, n: number) => string
  none: string
  empty: string
}
