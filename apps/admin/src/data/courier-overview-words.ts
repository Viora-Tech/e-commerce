/**
 * SOURCE OF TRUTH KEYWORDS: courierOverviewWords, CourierOverviewWords
 * WHAT:  the English words of a courier app's Overview (Delhivery's layout, Figma 928:11256) for
 *        a courier that only differs by name and links: Shiprocket, Xpressbees, Ekart, Shadowfax,
 *        Blue Dart, DTDC. Delhivery, RapidShyp and Shipway keep their own words in their files.
 * WHY:   six couriers still used the older generic Overview (owner, 26 Dec 2026: every delivery
 *        app should look the same).
 * WHERE: components/apps/shared/simple-courier-overview.tsx.
 */
import type { CourierOverviewCopy } from '@/components/apps/shared/courier-overview-copy'

export type CourierOverviewWords = CourierOverviewCopy & {
  connection: CourierOverviewCopy['connection'] & {
    account: string
    credentials: string
    works: string
    saved: string
    pickup: string
    origin: string
    tracking: string
    webhookOn: string
    polled: string
    unknown: string
  }
}

export function courierOverviewWords(
  name: string,
  { rechargeUrl }: { rechargeUrl: string },
): CourierOverviewWords {
  return {
    title: 'Overview',
    subtitle: `Your ${name} account: wallet, today's parcels and how tracking reaches you.`,
    notConnected: 'Not connected yet. Add your account details to start booking shipments.',
    connectCta: 'Connect your account',
    rechargeUrl,
    tiles: {
      wallet: 'Wallet',
      recharge: 'Recharge',
      lowAlert: (amount: string) => `Low-balance alert below ${amount}`,
      low: (amount: string) => `Below your ${amount} alert. Recharge before booking.`,
      notRecorded: 'Not recorded',
      notRecordedNote: `Copy it from the ${name} panel to get low-balance alerts.`,
      update: 'Update',
      bookedToday: 'Booked today',
      charged: (amount: string) => `${amount} charged`,
      noneToday: 'Nothing booked yet today',
      inTransit: 'In transit',
      delayed: (n: number) => `${n} delayed`,
      noneDelayed: 'None past the promised date',
      rto: 'RTO this month',
      rtoOf: (percent: string, n: number) => `${percent} of ${n}`,
      noneThisMonth: 'Nothing booked this month',
    },
    recent: {
      title: 'Recent shipments',
      viewAll: 'View all',
      columns: { awb: 'AWB', order: 'Order', status: 'Status', updated: 'Updated' },
      empty: `No ${name} shipments yet. Book one from Orders → Shipments.`,
    },
    connection: {
      title: 'Connection',
      edit: 'Edit',
      account: 'Account',
      credentials: 'API access',
      works: 'works',
      saved: 'saved',
      pickup: 'Pickup',
      origin: 'Ships from PIN',
      tracking: 'Tracking updates',
      webhookOn: 'Receiving · webhook on',
      polled: 'Checked a few times a day',
      unknown: 'Not set',
    },
    walletDialog: {
      title: `${name} wallet balance`,
      body: `Copy your balance from the ${name} panel so the low-balance alert works.`,
      label: 'Balance',
      save: 'Save balance',
      saved: 'Balance saved',
    },
    billBody: `${name} may re-weigh parcels after pickup and charge again. Import its bill (.xlsx or .csv with AWB, Amount and Charged weight) to bring those charges into profit and Weight disputes.`,
  }
}
